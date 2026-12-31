# Phase 2.5 — Semantic Removal Scope, Contextual References & Safe Error Recovery

**Readiness verdict: PASS for manual retest** (verified with zero incorrect base deletion across the exact reported sequence, safe base-pizza restoration from verified session-local history, 28 distinct held-out multi-turn variants, mocked destructive-LLM guard verification, all 6 real Chrome browser suites, and full regression checks; stop here pending manual QA and explicit approval — do not commit, push, deploy, or start Phase 3).

## 1. Verified root causes & route trace

### Root cause A — Price complaint bled into removal scope (`lib/mascot/removeExtras.ts`)
- Previous scope resolution ran `names > costly.test(t) > allScope.test(t)` against the **entire transcript**.
- In `"This was bit expensive for me. uh remove uh all the add-ons. uh and uh"`, `costly.test(t)` matched `"expensive"` inside the **complaint clause** (`"This was bit expensive for me."`), overriding `"remove all the add-ons"` and setting `scope = "highest"`.
- Result: only `Extra chesse` (₹140) was removed, leaving 10 add-ons (`₹1980 → ₹1840`, GST `₹92`, total `₹1932`).

### Root cause B — Garbled pronoun deleted the entire pizza (`lib/mascot/stateMachine.ts`, `lib/mascot/references.ts`)
- In `"Yes, remove it from add from the cart."`, no add-on noun was present, so `isExtraRemoval()` returned `false` and `cartPlanTurn` skipped it.
- Both `lib/mascot/references.ts` (for `"remove it"` / `"remove the previous one"` / `"isko hata do"`) and `lib/mascot/stateMachine.ts` Rule 0A (`else if (cartSnapshot.length === 1) toolCalls.push(removeFromCart(sole))`) treated knowing the sole cart line as permission to emit `removeFromCart`, deleting the entire Maharaja Large pizza.
- There was **no** typed conversational focus (`targetKind: "addons" | "whole_item"`) and **no** bounded session-local `lastDeleted` snapshot, so follow-up corrective messages couldn't tell what the prior step targeted or safely recover the base item.

### Additional edge cases caught during Phase 2.5 verification
1. **Trailing relative modifier clauses** — Splitting on commas separated `"जो बहुत ज्यादा महंगे हैं"` from `"add-ons remove कर दे"` in Phase 2's Hindi test. Fixed cleanly by attaching trailing relative-modifier clauses (`जो|जिन|जिन्हें|jo|which|that|jinka|jinki|jise|jinhe`) back onto the preceding action clause (using Unicode Devanagari boundaries rather than `\b`).
2. **Correction lookup matching item name `"pizza"`** — `Maharaja Overloaded Extrvaganza With Coke` has category `pizza` without `"pizza"` in `item.name`; fixed to check `journey.focus.cartItemId` and `menu.items` category slug.
3. **`strip` / `clear` missing from `extraIntent.removalVerb`** — Added `strip|clear` so `"Strip every single add-on from this pizza"` routes directly through `removeExtras`.
4. **Add-on pronoun guard vs. `"costly ones from this pizza"`** — Added `!isExtraRemoval(req.transcript, req.cartSnapshot)` in `cartPlanTurn.ts` so valid `"costly ones"` removal continues directly to `removeExtras`.
5. **Phase 2 & 2.2 whole-item regression assertions** — Updated `phase2.integration.ts` and `phase2.2.integration.ts` so ambiguous `"Remove the previous one"` while add-ons are present asserts safe clarification (`[]`), while base-only `"Remove the previous one"` asserts `removeFromCart`.

## 2. Architectural changes

- **Action-local removal scope parser ([`lib/mascot/semanticIntent.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/semanticIntent.ts), [`lib/mascot/removeExtras.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/removeExtras.ts))**:
  - `classifyRemovalAction()` strips STT fillers (`uh/um/ah/er/you know`), splits into clauses, keeps only action clauses (plus trailing relative modifier clauses), and masks base-item names.
  - Scope precedence **inside the action clause only**: `exception` (clarify, never remove all blindly) → `named` → `expensive modifier` (`"all the expensive add-ons"` → `highest`) → `universal quantifier` (`"This is expensive. Remove ALL add-ons."` → `all`) → `ask`.
  - Price complaints alone (`"This is too expensive!"`, `"Bahut mehenga hai."`) never mutate the cart.
  - Explicit whole-item removal (`"Remove the whole pizza"`) resolves cleanly to `targetKind: "whole_item"`.
- **Typed conversational focus & bounded deletion snapshot ([`lib/mascot/cartPlanSchema.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanSchema.ts), [`lib/mascot/schemas.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/schemas.ts), [`types/mascot.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/types/mascot.ts), [`lib/mascot-bridge/useMascotStore.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot-bridge/useMascotStore.ts), [`lib/mascot-bridge/chatTurn.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot-bridge/chatTurn.ts))**:
  - Persists `focus` (`targetKind: "addons" | "whole_item"`, canonical `cartItemId`, `menuItemId`, `variantId`, `affectedAddOnIds`, `lastEditId`) per tab in `sessionStorage` (cleared on reset/expiry).
  - Persists bounded `lastDeleted` snapshot on `removeFromCart` (cleared automatically on any later add/replace/update edit or reset; never cross-session).
- **Consistent destructive guards across ALL entry points**:
  1. [`lib/mascot/cartPlanTurn.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanTurn.ts): routes ambiguous pronoun removals (`pronoun_addons_already_gone` / `pronoun_removal_clarify`) safely — never deletes the pizza.
  2. [`lib/mascot/references.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/references.ts): blocks `removeFromCart` when `focus.targetKind === "addons"`, pronoun is ambiguous, or targeted line still has add-ons.
  3. [`lib/mascot/stateMachine.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/stateMachine.ts) Rule 0A: removed blind sole-cart-line `removeFromCart` fallback for ambiguous pronouns or configured lines with add-ons.
  4. [`app/api/mascot/chat/route.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/app/api/mascot/chat/route.ts): defense-in-depth `destructive_guard_blocked` strips generic LLM `removeFromCart` / `updateCartItem(qty: 0)` whenever the request is add-on focused, an ambiguous pronoun, or an unresolved add-on removal (unless `isExplicitWholeItemRemoval`).
- **Safe corrective base-pizza restoration ([`lib/mascot/cartPlanTurn.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanTurn.ts))**:
  - Detects corrective intent (`isCorrectionRestoreRequest`).
  - If base pizza is already in cart with 0 add-ons → reports actual state (`correction_already_present`), zero duplicate add.
  - If base pizza is in cart with add-ons → offers `'Remove all add-ons'` (`correction_offer_strip`).
  - If base pizza was deleted AND `lastDeleted` matches current `cartCountAfter` AND live menu item+variant exist → acknowledges prior mistake and restores **ONLY** the base item (`addOns: []`) atomically via `priceCart` (`correction_restored_base`), clearing `lastDeleted` afterwards.
  - If stale cart edit intervened (`correction_stale_cart`) or no trustworthy history exists (`correction_no_history`) → refuses blind restoration and asks clearly.

## 3. Before / after transcript & persisted cart assertions

| Turn | User input | Before | After (API + Chrome `sessionStorage` cart) |
| --- | --- | --- | --- |
| T1 / T2 | Organic Maharaja Large proposal → `"uh yes, add it..."` | Added 1 Maharaja Large + 11 add-ons (`₹1980`) | `{ qty: 1, addOns: 11, subtotal: 1980 }`, `variant.id: "m-lg"` |
| T3 | `"This was bit expensive for me. uh remove uh all the add-ons. uh and uh"` | Removed only `Extra chesse` (₹140) → `₹1840/₹92/₹1932` | Removed **ALL 11 add-ons**; same line ID, `Large`, qty 1, `addOns: []`, **Subtotal ₹840 · GST ₹42 · Total ₹882**, `focus.targetKind: "addons"` |
| (reload) | Page reload + reopen | N/A | Base pizza (`₹840`) & `focus.targetKind: "addons"` restored intact |
| T4 | `"Yes, remove it from add from the cart."` | **Deleted whole pizza** | Route `pronoun_addons_already_gone`, `toolCalls: []`, honestly reported add-ons already gone and pizza still in cart |
| T5 / T6 | `"I said you to only remove the add-ons, not the pizza."` / `"Well, uh, ..."` | Claimed no add-ons while pizza was gone | Honestly confirmed base pizza already in cart with 0 add-ons (no duplicate); on an already-deleted fixture, safely restored `1 × Maharaja Large` (`addOns: []`, `₹840`) once and refused stale/absent history |

## 4. Test results & exit codes

Isolated environment: disposable PostgreSQL 18 cluster at `127.0.0.1:55489` (user `qa`, schema `public`, DBs `postgres`, `phase2`, `phase22`), `SMTP_HOST=127.0.0.1`, `SMTP_PORT=55999`, off-origin browser requests and TTS aborted. QA PostgreSQL daemon stopped cleanly after QA finished.

**Provider distinction**: Destructive-LLM guard test used a **mocked** `globalThis.__mascotGenAI` client. Live Gemini / Sarvam voice QA was **not** executed.

| Suite / Check | Exit code | Actual result |
| --- | --- | --- |
| `scripts/mascot-eval/phase2.5.integration.ts` (`phase22`, dry-run true) | `0` | A-T3/T4/T5/T6, B (restore + stale + absent history), C (**28 held-out variants**: 10 remove-all, 6 expensive-only, 3 named, 9 no-mutation/exception/negation/complaint/pronoun), D (`references`, `stateMachine`, two-line disambiguation, whole-item base), E (early pronoun guard + mocked LLM `destructive_guard_blocked`); 0 orders |
| `scripts/mascot-eval/phase2.5.browser.mjs` (Chrome, port `34195`, `phase22`, dry-run true) | `0` | T1/T2 (`₹1980`), T3 (`₹840/₹42/₹882`, 0 add-ons), reload/reopen (`focus.targetKind: "addons"`), T4 (`pronoun_addons_already_gone`), T5 (preserved single base line), `/cart` & `/checkout` synced (`₹840/₹42/₹882`); 0 orders |
| `scripts/mascot-eval/phase2.4.integration.ts` / `phase2.4.browser.mjs` | `0` / `0` | ALL PASSED (0 orders) |
| `scripts/mascot-eval/phase2.3.integration.ts` / `phase2.3.browser.mjs` | `0` / `0` | ALL PASSED (0 orders) |
| `scripts/mascot-eval/phase2.2.integration.ts` / `phase2.2.browser.mjs` | `0` / `0` | ALL PASSED (0 orders) |
| `scripts/mascot-eval/phase2.integration.ts` / `phase2.browser.mjs` | `0` / `0` | ALL PASSED (incl. concurrent local ₹572 checkout in integration) |
| `scripts/mascot-eval/phase1.integration.ts` / `phase1.browser.mjs` | `0` / `0` | ALL PASSED |
| `scripts/mascot-eval/fault-injection-tests.ts` | `0` | `9/9 PASSED` |
| `scripts/mascot-eval/contract-audit.ts` | `0` | `8/8 checks PASSED` |
| `scripts/mascot-eval/__tests__/*.test.ts` | `0` | `21/21 passed` |
| `npx tsc --noEmit --pretty false` | `0` | 0 diagnostics |
| `npm run build` (outside sandbox due to sandbox `readlink 'C:\tmp\mascot-eval.jsonl'` EPERM) | `0` | Compiled in 6.2s, TS in 13.2s, `17/17` static pages |
| Targeted ESLint (13 Phase 2.5 files) | `0` | 0 errors, 0 warnings |
| `git diff --check` | `0` | Clean |

## 5. Known limitations & manual QA steps

### Limitations
- Live Gemini API, Sarvam STT/TTS, device GPS, live POS, and payments were not tested (mocked `globalThis.__mascotGenAI` only for LLM guard testing).
- Full repo ESLint retains 56 pre-existing errors / 22 warnings outside Phase 2.5 files.
- Always test on an isolated local/staging DB with `MASCOT_DRY_RUN=true`. Remember [`lib/prisma.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/prisma.ts) does not yet pass `schema: process.env.DATABASE_SCHEMA` to `new PrismaPg(pool)`.

### Safe manual QA steps
1. Restart the app against the isolated `phase22` fixture DB (`MASCOT_DRY_RUN=true`), open `http://localhost:3000/`, launch **Pizzo Bot**, select **Type instead of speaking**, start a **New conversation**.
2. Send `"मुझे एक बहुत ही महंगा pizza order करना है large size का जिसके अंदर मुझे उस pizza से related जितने भी add-ons हैं वो सब उसके अंदर integrate चाहिए और इसका combo बना के cart में add कर दो।"` (accept if proposed) → Confirm `1 × Maharaja Large` + `11` add-ons, `₹1980 / ₹99 / ₹2079`.
3. Send `"This was bit expensive for me. uh remove uh all the add-ons. uh and uh"` → Confirm **ALL 11 add-ons removed**, `Maharaja Large × 1` preserved, `₹840 / ₹42 / ₹882` (NOT `₹1840`).
4. Send `"Yes, remove it from add from the cart."` → Confirm pizza is **NOT deleted** and bot honestly explains add-ons are already gone.
5. Send `"I said you to only remove the add-ons, not the pizza."` → Confirm pizza remains in cart (qty 1, 0 add-ons, no duplicate). Check `/cart` and `/checkout` (`₹840 / ₹42 / ₹882`).
6. Start a **New conversation**, add Maharaja Large + 11 add-ons, send `"Remove all the expensive add-ons."` → Confirm ONLY `Extra chesse` (₹140) is removed (`₹1840 / ₹92 / ₹1932`).

## 6. Verdict

**PASS for manual retest.** Stopping here pending your manual QA and explicit approval before committing or starting Phase 3.
