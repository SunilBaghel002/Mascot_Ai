# Phase 2.1 — Cross-Agent Continuation & Add-on Removal Fix

**Readiness decision: PASS** (ready for isolated manual QA retest; do not deploy or start Phase 3 until approved).

## 1. Initial state inherited from Codex

Workspace: `C:\Users\Aryan\Documents\Projects\Mascot_Ai` (branch `main`, uncommitted working tree preserved intact — no reset, stash, clean, commit, push, or Phase 3 work performed).

At handover from the interrupted Codex session:
- `PHASE1.md` (BUG-001 checkout loop, BUG-002 chat history/memory) and `PHASE2.md` (BUG-003 multi-step ranked configuration, BUG-004 atomic replacement & billing sync) were present and uncommitted.
- Modified tracked files (23): `app/(store)/cart/page.tsx`, `app/(store)/checkout/page.tsx`, `app/api/mascot/chat/route.ts`, `app/api/orders/route.ts`, `components/mascot/{MascotCaptions,MascotMicControls,MascotOverlay,MascotSummaryCard,MascotWidget}.tsx`, `lib/mascot-bridge/{MascotActionBridge,useMascotSession,useMascotStore}.ts`, `lib/mascot/{geminiClient,guards,menuContext,schemas,stateMachine,systemPrompt,toolValidator}.ts`, `lib/services/customerService.ts`, `store/{cart,location}.ts`, `types/mascot.ts`.
- Untracked files already created by Codex: `PHASE1.md`, `PHASE2.md`, `lib/cartBill.ts`, `lib/mascot-bridge/chatTurn.ts`, `lib/mascot/{cartPlan,cartPlanSchema,cartPlanTurn,checkout,extraIntent,references,removeExtras}.ts`, `lib/services/createOrder.ts`, `scripts/mascot-eval/{phase1.browser.mjs,phase1.integration.ts,phase2.browser.mjs,phase2.fixtures.ts,phase2.integration.ts,phase2.provider.cjs}`.
- Codex had already implemented the primary `removeExtras` architecture (`extraIntent.ts`, `removeExtras.ts`, `cartPlanSchema.ts`, `stateMachine.ts` Rule 0A guard, `MascotActionBridge.ts` `applyCartEdit`, `chatTurn.ts`), and both `phase2.integration.ts` and `phase2.browser.mjs` existed, with the final `PHASE2.1.md` handoff report missing.
- Local QA tooling was already present in `node_modules/.mascot-qa` (`tsx`, `playwright-core`), while the disposable PostgreSQL cluster on `127.0.0.1:55489` was stopped.
- Also note: `npx prisma generate` was already run earlier in the session to resolve the missing `.prisma/client/default` module error.

## 2. Confirmed root cause and reproduction

### Original bug (whole pizza deleted when removing expensive add-ons)
- In the pre-Phase 2.1 fallback (`lib/mascot/stateMachine.ts` Rule 0A), when a customer asked to remove expensive add-ons without naming an exact add-on (e.g., *"यह मेरे को महंगा पड़ रहा है, एक काम कर इसमें से add-ons remove कर दे, जो बहुत ज्यादा महंगे हैं"*), add-on name matching failed (`handledAddonRemoval === false`).
- The Rule 0A fallback then treated `cartSnapshot.length === 1` as permission to emit `removeFromCart(sole.cartItemId)`, deleting the entire configured pizza instead of preserving it and asking/removing only the requested add-ons.
- Additionally, the chat turn lacked a dedicated, deterministic `removeExtras` plan path with canonical line IDs, effective override price comparison, atomic client validation, and checkout quote invalidation.

### Additional edge-case bugs found during the Antigravity audit
1. **Base-item preservation clauses rejected by negative guard (`lib/mascot/removeExtras.ts`)** — Phrases such as *"सब ऐड-ऑन हटा दो पर पिज्जा रहने दो"*, *"Remove the costly extras, keep the pizza"*, *"Remove expensive add-ons, leave the pizza"*, and *"Remove expensive add-ons, don't remove the pizza"* hit the broad negative regex (`रहने`, `keep`, `leave`, `don't`, `mat`) and refused to remove add-ons.
2. **Substring collision on add-on and item names (`lib/mascot/extraIntent.ts`, `lib/mascot/removeExtras.ts`)** — Plain `t.includes(name)` meant:
   - Requesting `"Remove Garlic Dip"` when only `"Dip"` was applied (and `"Garlic Dip"` exists on the menu) wrongly matched and removed `"Dip"`.
   - Having both `"Dip"` and `"Garlic Dip"` applied could match both when only `"Garlic Dip"` was requested.
   - An add-on name appearing inside a base item name (e.g., `"Cheese"` inside `"Four Cheese Extravaganza"`) could be misread as an absent add-on request.
3. **Unnecessary bail-out for `"costly ones from this pizza"` (`lib/mascot/extraIntent.ts`)** — Any utterance containing `pizza` was excluded from the `costly + ones/wale` extra-removal trigger, even when referring to add-ons *from* a pizza rather than removing the pizza itself.
4. **Object-key-order-sensitive revision hash (`lib/mascot/removeExtras.ts`)** — `JSON.stringify([sessionId, cartId, cart, lines])` produced different SHA-256 hashes before vs. after Zod schema parsing reordered keys (reproduced directly in `phase2.integration.ts` when calling `resolveCartPlan` against `post()` output).
5. **Line-disambiguation exit trap (`lib/mascot/removeExtras.ts`)** — When `prior.stage === "source"`, unrelated follow-ups like `"Pizza dikhao"` were trapped in the `"Which cart line should I edit?"` prompt instead of returning `null` to normal routing.
6. **Whole-item phrasing with add-ons (`lib/mascot/removeExtras.ts`)** — Phrases like `"Remove the whole pizza including its add-ons"` / `"पूरा पिज़्ज़ा"` weren't all caught by the clarify-whole-vs-addons guard.
7. **Processing indicator regex (`lib/mascot-bridge/chatTurn.ts`)** — Added `delete|drop|take off|take out|nikaal|nikal|डिलीट` alongside existing removal verbs so checkout-processing UI never triggers during add-on removal.

*(Note: `phase2.browser.mjs --removal-baseline` was not re-run because it requires the pre-fix Phase 1 compiled build artifact; it remains documented in `scripts/mascot-eval/phase2.browser.mjs`.)*

## 3. Existing work retained and further fixes implemented

### Retained from Codex (verified intact)
- Separate deterministic operations: whole-item removal (`removeFromCart` / `references.ts`), named add-on removal, expensive (`highest`) add-on removal, all-add-on removal (`all`), scope clarification (`ask`), and existing Phase 2 add/replace/quantity handling.
- Authoritative pricing via `priceCart` (live menu + variant-specific add-on price overrides) and shared `cartBill` (paise-rounded subtotal & 5% GST, whole-rupee grand total).
- Tie handling: removes all add-ons tied at the highest effective unit price on the target cart line (consistent with Phase 2's plural selection rule) while preserving lower-priced add-ons, base pizza, variant, quantity, and unrelated sibling lines.
- Canonical `cartItemId` targeting, multi-line disambiguation (`stage: "source"`), SHA-256 revision invalidation on cart/menu drift.
- `lib/mascot/stateMachine.ts` Rule 0A prevents any generic `removeFromCart` fallback when `isExtraRemoval(transcript, cartSnapshot)` is true.
- `lib/mascot-bridge/MascotActionBridge.ts` `applyCartEdit` verifies `removeExtras` keeps the exact same `menuItemId`, `variantId`, `quantity`, remaining add-on IDs/quantities, and sibling lines, and commits atomically via `useCartStore.commitEdit` with `lastEditId` replay protection.
- Checkout invalidation: `cartPlanTurn` emits `pending: "other"`, `needsConfirmation: false`, `toolCalls: []`, clears prior `confirmationToken`, `hasSeenSummary`, and `showSummaryCard`, and never places an order.
- Phase 1 checkout idempotency, session isolation, transcript persistence, retry recovery, and Phase 2 ranked selection / atomic replacement remain untouched.

### Additional fixes implemented by Antigravity
- **`lib/mascot/extraIntent.ts`**: Added `matchesToken()` with ASCII word-boundary matching; tightened `directPizzaRemoval` check so `"remove the costly ones from this pizza"` is treated as add-on removal while `"remove my expensive pizza"` stays whole-item removal.
- **`lib/mascot/removeExtras.ts`**:
  - Added `keepBaseClause` stripping before negative-guard checks so English/Hinglish/Hindi `"keep/not/leave/don't remove the pizza"` and `"pizza rehne do / पिज्जा रहने दो / mat hatao"` work while `"Don't remove expensive add-ons"`, `"Keep Olives..."`, and `"Remove all add-ons except Dip"` stay blocked.
  - Replaced substring `t.includes(...)` matching with `matchNamesLongestFirst()`, stripping matched base-item names before scanning add-on names, and distinguishing applied vs. absent menu add-ons so `"Garlic Dip"` never deletes `"Dip"` and `"Cheese"` inside `"Four Cheese Extravaganza"` never triggers a false absent-add-on refusal.
  - Replaced raw object `JSON.stringify` in `revision` with canonical positional `lineKey` tuples so Zod key ordering can never cause false revision mismatches.
  - Allowed exiting `prior.stage === "source"` when the user sends an unrelated command (no line index, no matching item/variant, no removal verb).
  - Expanded whole-item-plus-addons clarification regex to include `including|and its` and `पूरा पिज़्ज़ा`.
- **`lib/mascot-bridge/chatTurn.ts`**: Extended the `processing` exclusion regex with `delete|drop|take off|take out|nikaal|nikal|डिलीट`.
- **`scripts/mascot-eval/phase2.integration.ts`**: Added tests for all Section 5 English/Hindi/Hinglish commands, `"Sab add-ons hata do par pizza rehne do"` (Hinglish & Hindi), `"keep/not/don't remove the pizza"`, distinct-price override removal on Medium (`Mini Sauce ₹90` removed, `Herbs ₹56` & `Dip ₹20` kept), absent add-on refusal (`Mini Sauce` on Large), `"Garlic Dip"` vs. `"Dip"` substring collision, base item name containing an add-on name, blocked negative/except/whole-pizza commands, exiting `stage: "source"`, and explicit whole-item removal (`"Remove the previous one"`).

## 4. File-by-file changes (Phase 2.1 delta)

| File | Changes in this continuation |
| --- | --- |
| [lib/mascot/extraIntent.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/extraIntent.ts) | Exported `matchesToken` with ASCII word-boundary matching; refined `costly + ones/wale` check to allow `"from this pizza"` while excluding direct `"remove expensive pizza"`. |
| [lib/mascot/removeExtras.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/removeExtras.ts) | Added `keepBaseClause`, `matchNamesLongestFirst`, base-item masking before add-on scanning, absent-add-on refusal, canonical positional `lineKey` revision hashing, `stage: "source"` exit on unrelated input, and expanded whole-pizza-with-addons guard. |
| [lib/mascot-bridge/chatTurn.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot-bridge/chatTurn.ts) | Added `delete\|drop\|take off\|take out\|nikaal\|nikal\|डिलीट` to the `processing` exclusion pattern. |
| [scripts/mascot-eval/phase2.integration.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/scripts/mascot-eval/phase2.integration.ts) | Added comprehensive API/unit assertions covering Section 5 phrases, Hindi/Hinglish preservation clauses, Medium override pricing, absent/substring collisions, blocked phrases, `source` exit, and whole-item removal parity. |
| [PHASE2.1.md](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/PHASE2.1.md) | This handoff report. |

All earlier Phase 1 and Phase 2 files remain intact. No schema migrations, no package manifest/lockfile edits, and no `.env` changes were made during Phase 2.1.

## 5. Expected vs actual test results

Test environment: disposable PostgreSQL 18 cluster in scratch directory at `127.0.0.1:55489` (user `qa`, schema `public`, databases `postgres` and `phase2`), initialized from `prisma/schema.prisma` via `prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script`. `SMTP_HOST=127.0.0.1`, `SMTP_PORT=55999`, off-origin browser requests and TTS aborted. No production/Supabase DB, live POS, payment, Gemini, or Sarvam calls were used. The QA PostgreSQL daemon was stopped after tests finished.

| Check | Expected | Actual | Result |
| --- | --- | --- | --- |
| `scripts/mascot-eval/phase2.integration.ts` (`phase2` DB, `MASCOT_DRY_RUN=true`) | Ranked add, English/Hindi/Hinglish removal, Section 5 phrases, distinct overrides, ties, absent/substring guards, multi-line disambiguation, stale revision, `source` exit, whole-item removal, replacement, pending delivery, preview + concurrent local ₹572 checkout | Exit 0; all assertions passed (initial run caught the Zod key-order revision hash mismatch on `exitSource`, fixed with canonical `lineKey` tuples, re-run exited 0) | PASS |
| `scripts/mascot-eval/phase1.integration.ts` (`postgres` DB, `MASCOT_DRY_RUN=false`) | Idempotent checkout, 5 concurrent sends, multilingual confirms, changed-quote rejection, phone/GPS gates, read-only DB refusal (TC-008), reference resolution, isolation | Exit 0; all assertions passed | PASS |
| `node scripts/mascot-eval/phase2.browser.mjs` (built app, Chrome, `phase2` DB, `MASCOT_DRY_RUN=true`) | Premium pizza + double add-ons, remove expensive add-ons preserving pizza & cheaper `Dip`, reload persistence, confirmation token cleared, invalid edit rejection + retry, Hindi/Hinglish plan + lost response retry, atomic replacement, `/cart` & `/checkout` bill sync | Exit 0; all 7 browser checkpoints passed | PASS |
| `node scripts/mascot-eval/phase1.browser.mjs` (built app, Chrome, `postgres` DB, `MASCOT_DRY_RUN=false`) | History continuity, reopen, tab isolation, refresh, failed response cart preserved, interrupted response retry, reset, direct confirm, duplicate receipt, expiry | Exit 0; all 10 browser checkpoints passed | PASS |
| `fault-injection-tests.ts` | 9/9 faults pass | Exit 0; 9/9 PASSED | PASS |
| `contract-audit.ts` | All contract checks pass | Exit 0; 8/8 checks PASSED | PASS |
| `scripts/mascot-eval/__tests__/*.test.ts` | 21/21 pass | Exit 0; 21/21 passed | PASS |
| `npx tsc --noEmit --pretty false` | 0 diagnostics | Exit 0 (0 errors) | PASS |
| `npm run build` | Prisma generate + webpack production build + 17/17 static pages | Exit 0 (note: first sandboxed run hit Windows sandbox `EPERM` on `readlink 'C:\tmp\mascot-eval.jsonl'`; re-run outside sandbox passed in 6.7s compile, 11.1s TS, 17/17 static pages) | PASS |
| ESLint (10 Phase 2.1 files) | 0 errors, 0 warnings | Exit 0 (0 errors, 0 warnings) | PASS |
| ESLint (all 39 changed/new files) | Match Phase 2 baseline (9 errors, 9 warnings) | Exit 1 with 18 problems (9 errors, 9 warnings) — exact match to Phase 2 baseline | PASS (pre-existing baseline) |
| `npm run lint` (full repo) | Match Phase 2 baseline (56 errors, 22 warnings) | Exit 1 with 78 problems (56 errors, 22 warnings) — exact match to Phase 2 baseline | PASS (pre-existing baseline) |
| `git diff --check` | No whitespace/conflict errors | Exit 0 | PASS |

### Minor observed warning during tests
- Inside the Windows sandbox, `lib/mascot/telemetry.ts` logs `EPERM: operation not permitted, open 'C:\tmp\mascot-eval.jsonl'` when attempting to append telemetry; non-fatal and unrelated to Phase 2.1.

## 6. Remaining limitations and manual retest instructions

### Limitations
- Live Gemini, Sarvam STT/TTS, real device GPS, live POS, and payment gateways were not called during QA.
- Arbitrary free-form paraphrases outside the deterministic grammar fall back safely (never deleting the whole pizza for an add-on request, asking for clarification instead).
- Adding/modifying add-ons on an existing cart item (BUG-007), multi-item individual customization (BUG-005), and general add-on application (BUG-006) belong to **Phase 3** and were intentionally not started.
- Repository-wide ESLint still carries 56 pre-existing errors / 22 warnings (none added by Phase 2.1).
- Local `npm run dev` against Supabase in `.env` requires awareness of the separate finding noted earlier: `lib/prisma.ts` does not currently pass `schema: process.env.DATABASE_SCHEMA` to `new PrismaPg(pool)`. Manual QA must use an isolated staging/local DB — never live customer/POS data.

### Manual retest instructions (isolated storefront + `MASCOT_DRY_RUN=true`)
1. Start the app against the isolated `phase2` fixture database (with `MASCOT_DRY_RUN=true` and external integrations disconnected), open `http://localhost:3000/`, open **Pizzo Bot**, and choose **Type instead of speaking**.
2. Start a **New conversation**. Send:
   - `"Find the most expensive available pizza, choose its most expensive compatible add-ons, double their quantity, then add it to my cart."`
   - Expect `Four Cheese Extravaganza (Large)` × 1 with `2 × Herbs (₹56)` + `2 × Olives (₹56)`, Subtotal ₹544.50, GST ₹27.23, Total ₹572.
3. Send: `"This is too expensive. Remove the expensive add-ons from this pizza."`
   - Expect **Removed add-ons**, pizza/size/qty preserved (`Four Cheese Extravaganza`, `Large`, × 1, 0 add-ons), Subtotal ₹320.50, GST ₹16.03, Total ₹337, cart NOT cleared.
4. Refresh the page and reopen Pizzo Bot — confirm the pizza is still in the cart with 0 add-ons and ₹337 total.
5. Start a **New conversation**. Send `"Add the most expensive pizza with all add-ons doubled"`, then `"Order summary dikhao"` (confirm button appears).
6. Send `"Isme se mehange add-ons hata do."` (also test `"Iska price kam karo, premium add-ons hata do."` and `"Remove the costly extras, not the pizza."`).
   - Expect `Herbs` and `Olives` removed, **`Dip` (₹20 × 2) preserved**, pizza preserved, confirm button disappeared, Subtotal ₹360.50, GST ₹18.03, Total ₹379.
7. Test `"Sab add-ons hata do par pizza rehne do."` / `"सब ऐड-ऑन हटा दो पर पिज्जा रहने दो"` on a pizza with add-ons — expect all add-ons removed, pizza preserved.
8. Test `"Don't remove expensive add-ons"` and `"Remove Mini Sauce add-on"` (on Large) — expect cart unchanged with a clear clarification.
9. Test `"Remove the previous one"` (explicit whole-item removal) — expect the pizza line removed cleanly.

## 7. Readiness decision

**PASS** — Phase 2.1 add-on removal fix is complete, audited, and verified across API integration tests, headless Chrome storefront suites, fault-injection tests, contract audit, all 21 unit test files, TypeScript check, production build, and Phase 2.1 ESLint.

Stopping here pending user manual retest and explicit approval before committing or starting Phase 3 (BUG-005, BUG-006, BUG-007).
