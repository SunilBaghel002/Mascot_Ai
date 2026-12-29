# Phase 2.2 — Existing Cart Add-on Quantity & Bulk Removal Regression Fix

**Readiness verdict: PASS for manual retest** (all automated API, state-machine, real Chrome browser cart, and regression checks passed with zero orders created on edit paths; stop here pending user manual retest and explicit approval — do not commit, push, deploy, or start Phase 3).

## 1. Actual root causes (with file references)

### BUG A — Turn 2 (`"एक काम करो। एक काम करो जितने भी add-ons हैं ना, उनकी quantity को double कर दो।"`) jumped to DINE IN checkout confirmation (₹2079)
- **`lib/mascot/cartPlan.ts` (`isCartPlanRequest`)**: There was **no** deterministic cart-plan operation for modifying add-on quantities on an *existing* cart line. `isExtraRemoval` returned `false` (no removal verb) and `classify(t).fresh` returned `false` (no `pizza`, `expensive`, `replace`, or `multiple` tokens).
- **`app/api/mascot/chat/route.ts` (lines 480–492)**: Because `cartPlanTurn` and `checkoutTurn` both returned `null`, the utterance fell through to the LLM / `stateMachine` path. When the fallback emitted `showOrderSummary` / `requestOrderConfirmation` on the populated cart, `route.ts` invoked `checkoutTurn(..., reviewOnly = true)`, returning a **DINE IN checkout confirmation for ₹2079** with zero add-on quantity changes.

### Turn 3 — Contradictory request (`"remove all add-ons OR set add-ons quantity to 1"`) asked to name add-ons individually
- **`lib/mascot/removeExtras.ts`**: Previously matched the `1` and `quantity` tokens from the second alternative and returned `"Which add-ons should I remove completely? Please name them."`, instead of detecting the two competing intents (`removeAll` vs. `setOne`) and asking ONE bounded clarification.

### BUG B — Turn 4 (`"Add-ons को complete हटा दो। सारे के सारे add-ons हट जाने चाहिए। बस मुझे large size pizza चाहिए और कुछ नहीं।"`) returned `"Please specify only the add-ons to remove."`
- **`lib/mascot/removeExtras.ts` (negative-guard regex)**: The phrase `"और कुछ नहीं"` ("and nothing else") contains `"नहीं"`. The broad negative guard matched `नहीं` and rejected the entire explicit remove-all command.

### Turn 5 (`"ना, I do not want to specify each add-ons. Just remove all the add-ons which I."`) repeated the same error
- **`lib/mascot/removeExtras.ts` (negative-guard regex)**: The guard matched `"do not"` inside `"I do not want to specify each add-ons"` (a meta-refusal to enumerate add-ons, NOT a refusal to remove them) and rejected the clear `"Just remove all the add-ons"` command even with the trailing STT fragment `"which I."`.

### Turn 6 (`"Great."`) claimed all add-ons had been removed without a verified mutation
- Because Turns 4 & 5 returned `plan: undefined`, `"Great."` bypassed `cartPlanTurn` and fell through to the LLM, which could hallucinate `"All add-ons have been removed!"` from conversation history even though no cart mutation occurred.
- **`app/api/mascot/chat/route.ts`**: Previously guarded only against hallucinated *order confirmation* claims, not hallucinated *add-on removal/doubling* claims.

### Additional gap caught by Phase 2.2 integration testing
- **`lib/mascot/cartPlan.ts` / `lib/mascot/cartPlanTurn.ts`**: `"Remove Garlic Dip"` (a menu add-on *absent* from the targeted Maharaja cart line) bypassed `cartPlanTurn` because `isExtraRemoval` only checked add-ons *currently applied* to the cart, causing HTTP 500 when `GEMINI_API_KEY` was unset. Fixed so any removal verb on a cart with add-ons routes into `resolveCartPlan` to check menu add-on names (returning the deterministic absent-add-on refusal while leaving whole-item removal such as `"Remove the previous one"` untouched).

## 2. Before / after reproduction on the exact 6-turn transcript

Fixture: `Maharaja Overloaded Extrvaganza With Coke` (`Large`, base ₹840) + 11 add-ons (`Extra chesse` ₹140; 10 others at ₹100 each: `Jalapeno`, `Extra Tomato`, `Paneer`, `Extra Onion`, `Pineapple`, `Black olive`, `Extra Sweet Corn`, `Red Paprika`, `Extra Capsicum`, `Mushroom`).

| Turn | User message | Before (manual report) | After (verified API + Chrome cart) |
| --- | --- | --- | --- |
| 1 | `"मुझे ना सबसे most expensive pizza order करना है, large size का। Also, उसके अंदर सारे add-ons add कर दो जो भी available हैं।"` | Added 1 Maharaja Large + 11 add-ons (qty 1), ₹1980 / ₹99 / ₹2079 | `edit.action = "add"`, 1 Maharaja Large + 11 add-ons (qty 1), Subtotal ₹1980 · GST ₹99 · Total ₹2079, no checkout |
| 2 | `"एक काम करो। एक काम करो जितने भी add-ons हैं ना, उनकी quantity को double कर दो।"` | Returned **DINE IN checkout confirmation** for ₹2079; quantities stayed 1 | `edit.action = "updateAddonQty"`, all 11 add-ons **qty 2**, pizza qty 1, **Subtotal ₹3120 · GST ₹156 · Total ₹3276**, no checkout, stale confirmation cleared |
| 3 | `"यार ये ना बहुत महंगा हो रहा है। एक काम करो जितने भी add-ons हैं वो remove कर दो। या एक काम करो add-ons की quantity को 1 कर दो। और या एक काम करो add-ons को remove कर दो and"` | Asked user to name individual add-ons | `plan.action = "extraConflict"`, **no mutation** (cart stayed ₹3120), asks `"Should I remove all add-ons, or reduce every add-on to quantity 1?"` with chips; `"Great."` leaves conflict unresolved and cart unchanged |
| 4 | `"Add-ons को complete हटा दो। सारे के सारे add-ons हट जाने चाहिए। बस मुझे large size pizza चाहिए और कुछ नहीं।"` | Rejected with `"Please specify only the add-ons to remove. Your cart is unchanged."` | `edit.action = "removeExtras"`, **all 11 add-ons removed**, same cart line ID/variant/qty 1 preserved, **Subtotal ₹840 · GST ₹42 · Total ₹882**, persisted across reload, `/cart`, `/checkout` |
| 5 | `"ना, I do not want to specify each add-ons. Just remove all the add-ons which I."` | Repeated same rejection | Tested independently against the 11×2 cart: `edit.action = "removeExtras"`, **all 11 add-ons removed**, **Subtotal ₹840 · GST ₹42 · Total ₹882** |
| 6 | `"Great."` | Bot hallucinated that all add-ons were removed | On conflict state: repeats choice with **no mutation**. On no-edit LLM path: hallucination guard blocks false removal/doubling claims and reports real cart status |

## 3. Files changed and exact behavior implemented

| File | Behavior implemented |
| --- | --- |
| [lib/mascot/cartPlanSchema.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanSchema.ts) | Added `addonQtySchema` (`action: "updateAddonQty"`, `operation: "double" \| "setOne"`) and `conflictSchema` (`action: "extraConflict"`, `choices: ["removeAll", "setOne"]`); added `"updateAddonQty"` to `cartEditSchema.action`. |
| [lib/mascot/extraIntent.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/extraIntent.ts) | Added `allScope`, `doubleVerb`, `setOneIntent`, `isPureAcknowledgment`, `isOnlyBaseWanted`, `isExtraQuantityEdit` (distinguishes pizza qty from add-on qty), and `isContradictoryExtraRequest`. Updated `isExtraRemoval` to handle `"hat jaane chahiye"` / `"हट जाने चाहिए"` and `"bas pizza chahiye"` / `"no toppings"`. |
| [lib/mascot/removeExtras.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/removeExtras.ts) | Exported shared `stripBenignRemovalClauses`, `matchNamesLongestFirst`, `computeCartRevision`, `filterTargetLines`. Added `nothingElseClause` (`"aur kuch nahi"`, `"और कुछ नहीं"`, `"nothing else"`, `"no toppings"`) and `metaRefusalClause` (`"I do not want to specify..."`, leading `"ना,"` / `"no,"`) before negative guards; kept genuine negations/exceptions strictly blocked. Resolved explicit `all` / `onlyBase` cleanly without requiring individual add-on names. |
| [lib/mascot/extraQty.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/extraQty.ts) | **New.** Implements `resolveExtraQuantityEdit` (`double` multiplies selected add-ons by 2 with max-20 refusal; `setOne` sets selected add-ons to 1 with polite already-1 no-op; multi-line disambiguation; canonical line/variant/base qty preservation; `priceCart` repricing) and `resolveExtraConflict` (holds on `"Great"`/`"Yes"`/`"Okay"`; exits immediately on explicit resolution). |
| [lib/mascot/cartPlan.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlan.ts) | Routes `extraConflict` → `removeExtras` → `updateAddonQty` before generic selection/replacement/LLM/checkout. Routes absent menu add-on names on removal requests into `resolveExtraRemoval`. Narrowed `CartPlanResult.change.action` to `CartEdit["action"]`. |
| [lib/mascot/cartPlanTurn.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanTurn.ts) | Allows removal verbs on configured carts to enter `resolveCartPlan` so absent menu add-ons return deterministic refusals instead of hitting LLM fallback. |
| [lib/mascot/stateMachine.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/stateMachine.ts) | Extended Rule 0A guard so `isContradictoryExtraRequest` and `isExtraQuantityEdit` also never fall back to whole-item `removeFromCart` on legacy non-`journey` paths. |
| [lib/mascot-bridge/MascotActionBridge.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot-bridge/MascotActionBridge.ts) | Added strict `updateAddonQty` validation in `applyCartEdit` (same `menuItemId`, `variantId`, base `quantity`, exact same add-on ID set, every add-on either doubled or set to 1 within `1..20`, siblings untouched, atomic `commitEdit` with `lastEditId` replay protection). |
| [lib/mascot-bridge/chatTurn.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot-bridge/chatTurn.ts) | Excluded quantity/double keywords (`double|qty|quantity|दोगुन|डबल|मात्रा|क्वांटिटी`) from the checkout `processing` spinner regex; added `updateAddonQty: "Updated add-on quantities."` prefix. |
| [app/api/mascot/chat/route.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/app/api/mascot/chat/route.ts) | Added hallucinated-add-on-edit guard when `!cartEdited` so a free-form model reply can never falsely claim add-ons were removed/doubled without a real cart mutation. |
| [scripts/mascot-eval/phase2.2.fixtures.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/scripts/mascot-eval/phase2.2.fixtures.ts) | **New.** Isolated `phase22` fixture with Maharaja Large (₹840), exact 11 add-ons (₹140 + 10 × ₹100), Capsicum Blend, Side Bowl, Herbal Tea, and absent `Garlic Dip`. |
| [scripts/mascot-eval/phase2.2.integration.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/scripts/mascot-eval/phase2.2.integration.ts) | **New.** Full API & state-machine tests A–G (exact 6 turns, replay idempotency, English/Hindi/Hinglish double & set-to-1, max-20 cap, 2→4, pizza-qty separation, bulk removal variants, conflict resolution, negation guards, expensive-only, absent add-on, multi-line disambiguation, stale revision, whole-pizza removal, 0 orders). |
| [scripts/mascot-eval/phase2.2.browser.mjs](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/scripts/mascot-eval/phase2.2.browser.mjs) | **New.** Real headless Chrome storefront test verifying `sessionStorage` cart state, lost-response retry on Turn 2, stale confirmation clearing, Turn 3 conflict + `"Great."` no-op, Turn 4 persistence across reload + `/cart` + `/checkout`, Turn 5, and set-to-1, with 0 orders created. |

No schema migrations, no `.env` changes, no package manifest/lockfile edits, and no parallel cart store or duplicate pricing implementation were added.

## 4. Actual automated test results & exit codes

Isolated environment: disposable PostgreSQL 18 cluster at `127.0.0.1:55489` (user `qa`, schema `public`, databases `postgres`, `phase2`, `phase22`), `SMTP_HOST=127.0.0.1`, `SMTP_PORT=55999`, off-origin browser requests and TTS aborted. Stopped cleanly after tests finished.

| Suite / Command | Exit code | Actual result / evidence |
| --- | --- | --- |
| `scripts/mascot-eval/phase2.2.integration.ts` (`phase22`, dry-run true) | `0` | Turn 1 ₹1980/₹99/₹2079; Turn 2 (11×2, replay safe) ₹3120/₹156/₹3276; Turn 3 conflict + `"Great."` unchanged; Turn 4 ₹840/₹42/₹882; Turn 5 ₹840/₹42/₹882; B/C/D/E/F/G all passed; 0 orders |
| `scripts/mascot-eval/phase2.2.browser.mjs` (Chrome, port `34192`, `phase22`, dry-run true) | `0` | See actual browser cart evidence below; 0 orders |
| `scripts/mascot-eval/phase2.integration.ts` (`phase2`, dry-run true) | `0` | All Phase 2 & 2.1 checks passed (including concurrent local ₹572 checkout test) |
| `scripts/mascot-eval/phase2.browser.mjs` (Chrome, port `34191`, `phase2`, dry-run true) | `0` | All 7 checkpoints passed |
| `scripts/mascot-eval/phase1.integration.ts` (`postgres`, dry-run false) | `0` | All Phase 1 checks passed (incl. TC-008 read-only DB refusal) |
| `scripts/mascot-eval/phase1.browser.mjs` (Chrome, port `34191`, `postgres`, dry-run false) | `0` | All 10 checkpoints passed |
| `scripts/mascot-eval/fault-injection-tests.ts` | `0` | `9/9 PASSED` |
| `scripts/mascot-eval/contract-audit.ts` | `0` | `8/8 checks PASSED` |
| `scripts/mascot-eval/__tests__/*.test.ts` | `0` | `21/21 passed` |
| `npx tsc --noEmit --pretty false` | `0` | 0 diagnostics |
| `npm run build` (run outside sandbox due to sandbox `readlink 'C:\tmp\mascot-eval.jsonl'` EPERM) | `0` | Compiled in 8.0s, TS in 15.0s, `17/17` static pages |
| Targeted ESLint (12 Phase 2.2 files) | `0` | 0 errors, 0 warnings |
| `npm run lint` (full repository) | `1` | `78 problems (56 errors, 22 warnings)` — exact match to pre-existing Phase 1/2/2.1 baseline (0 new issues) |
| `git diff --check` | `0` | Clean |

## 5. Actual browser cart evidence (`sessionStorage` in Chrome)

Logged directly from `JSON.parse(sessionStorage.getItem("hello-pizza-cart")).state.items` (not assistant text):
- **Turn 1**: `{ qty: 1, addOns: 11, total: 1980 }`, every add-on `quantity === 1`, `variant.id === "m-lg"`, no confirmation button.
- **Pending confirmation → Turn 2 (with injected dropped response + Retry)**:
  - Before Retry: cart stayed `totalPrice: 1980`.
  - After Retry: `{ qty: 1, addOnQty: 2, subtotal: 3120 }`, all 11 add-ons `quantity === 2` (NOT doubled twice to 4!), same cart line ID, `confirmationToken === null`, `Confirm & Send to Kitchen` disappeared, log showed `Subtotal ₹3120 · GST ₹156 · Delivery ₹0 · Total ₹3276`.
- **Turn 3 + `"Great."`**: `plan.action === "extraConflict"`, cart deep-equal to Turn 2 (`₹3120`, 11 × qty 2) after both Turn 3 and `"Great."`.
- **Turn 4**: `addOns.length === 0`, `totalPrice === 840`, same cart line ID, `variant.id === "m-lg"`, `qty === 1`; persisted identically across `page.reload()` + reopen; `/cart` `#order-summary-section` contained `₹840`, `₹42`, `₹882`; `/checkout` displayed `₹882`.
- **Turn 5 (fresh session after Turn 1)**: `addOns.length === 0`, `totalPrice === 840`.
- **Set-to-1 (fresh session after Turn 1 → Turn 2 → `"make each add-on quantity 1"`)**: `totalPrice === 1980`, all 11 add-ons `quantity === 1`.
- **Orders table count**: unchanged (`0` orders created).

## 6. Remaining limitations & safe manual QA instructions

### Limitations
- Live Gemini, Sarvam STT/TTS, device GPS, live POS, and payments were not exercised.
- Arbitrary free-form phrases combining unrelated multi-item mutations or partial add-on subsets (`"double only Jalapeno and Paneer"`) are not implemented in Phase 2.2 (per-item/per-add-on customization belongs to Phase 3: BUG-005/006/007).
- Full repository ESLint still has 56 pre-existing errors and 22 warnings outside Phase 2.2 files.
- Remember: in [`.env`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/.env), [`lib/prisma.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/prisma.ts) currently does not pass `schema: process.env.DATABASE_SCHEMA` to `new PrismaPg(pool)`. Always run manual QA against an isolated local/staging database with `MASCOT_DRY_RUN=true`.

### Safe manual QA steps
1. Start the app against an isolated test DB containing the 11-add-on Maharaja Large configuration (`MASCOT_DRY_RUN=true`), open `http://localhost:3000/`, launch **Pizzo Bot**, select **Type instead of speaking**, and start a **New conversation**.
2. Send Turn 1: `"मुझे ना सबसे most expensive pizza order करना है, large size का। Also, उसके अंदर सारे add-ons add कर दो जो भी available हैं।"` → Verify 1 Maharaja Large, 11 add-ons (qty 1), Subtotal ₹1980, GST ₹99, Total ₹2079.
3. Send Turn 2: `"एक काम करो। एक काम करो जितने भी add-ons हैं ना, उनकी quantity को double कर दो।"` → Verify NO checkout prompt, all 11 add-ons qty 2, Subtotal ₹3120, GST ₹156, Total ₹3276.
4. Send Turn 3 (contradiction): `"यार ये ना बहुत महंगा हो रहा है। एक काम करो जितने भी add-ons हैं वो remove कर दो। या एक काम करो add-ons की quantity को 1 कर दो। और या एक काम करो add-ons को remove कर दो and"` → Verify single clarification (`remove all add-ons` vs. `quantity 1`), cart unchanged (₹3120). Send `"Great."` → Verify cart STILL unchanged.
5. Send Turn 4: `"Add-ons को complete हटा दो। सारे के सारे add-ons हट जाने चाहिए। बस मुझे large size pizza चाहिए और कुछ नहीं।"` → Verify 0 add-ons, pizza/Large/qty 1 preserved, Subtotal ₹840, GST ₹42, Total ₹882. Reload and inspect `/cart` and `/checkout`.
6. Start a **New conversation**, repeat Turn 1 → Turn 2 → `"make each add-on quantity 1"` → Verify ₹1980 / ₹99 / ₹2079 with all 11 add-ons still present. Repeat Turn 1 → Turn 5 (`"ना, I do not want to specify each add-ons. Just remove all the add-ons which I."`) → Verify all 11 add-ons removed (₹840 / ₹42 / ₹882).

## 7. Verdict

**PASS for manual retest.** Both original manual failures (BUG A and BUG B) plus Turn 3 contradiction handling, Turn 5 meta-refusal/STT fragment, and Turn 6 acknowledgment/hallucination safety are fixed and verified end-to-end against real API handlers, PostgreSQL, and Chrome cart state.

Stopping here pending your manual retest and explicit approval. No commit, push, deploy, live order, or Phase 3 work was performed.
