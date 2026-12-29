# Phase 2.3 — Semantic Intent Understanding & Clarification Loop Fix

**Readiness verdict: PASS for manual retest** (verified via real API handlers, 36 distinct held-out paraphrases checked against actual cart outcomes, Tier 2 mocked model-fallback safety tests, real Chrome storefront `sessionStorage` cart assertions across all 4 browser suites, and full regression checks; stop here pending manual QA and explicit user approval — do not commit, push, deploy, or start Phase 3).

## 1. Root causes of both manual failures

### BUG A — All-add-on intent missed (`lib/mascot/cartPlan.ts`)
- **`optionScope(t)`** previously only checked `/\b(all|saare|sabhi)\b|सभी|सारे/`.
  - Turn 1 (`"यार मुझे ना most expensive pizza order करना है large size का और उसके अंदर जितने भी possible add-ons हो सकते हैं वो सब चाहिए उसके अंदर।"`) uses **`जितने भी`**, **`possible add-ons`**, and **`सब`** (not `सभी` or `सारे`).
  - Turn 2 (`"I want every possible add-ons which is in that pizza, which are in that pizza."`) uses **`every`** (not `all`).
  - Both fell through to `extras: "ask"` (`"Which add-ons should I include?"`).
- **`add` regex** in `lib/mascot/cartPlan.ts` also did not recognize `"order करना है"` / `"वो सब चाहिए"` as add/order authorization, which would have forced an extra `"Add it to your cart?"` round-trip even after scope resolved.

### BUG B — Infinite stale clarification loop (`lib/mascot/cartPlan.ts`)
- **`selectExtras()`** at `stage === "scope"` only accepted four anchored strings: `/^(all|all add-ons|sabhi|सभी)$/`, `/^(highest|most expensive|sabse mehnga|सबसे महंगा)$/`, and `/^(no add-ons|no extras)$/`.
- **`resolveCartPlan()`** routed *every* follow-up turn straight back into `selectExtras()` while `stage === "scope"` — with **no** handling for:
  - Read-only contextual questions (`"First of all tell me which pizza are you including?"`),
  - Natural all-add-on paraphrases (`"I want every possible add-ons which is in that pizza..."`),
  - Size changes, cancellations, unrelated menu queries, or acknowledgments.
- Result: the bot repeated `"Which add-ons should I include?"` indefinitely.

### Additional real bugs caught during Phase 2.3 verification
1. **Devanagari substring false positive (`सब` inside `सबसे`)** — In JS RegExp, `\b` does not apply to Devanagari characters, so bare `सब` in `universalQuantifier` matched `सब` inside `सबसे महंगे ऐड-ऑन` ("most expensive add-ons") and misclassified Phase 2's Hindi test as `all_compatible` instead of `highest_priced`. Fixed with negative lookahead `सब(?!से)` and Devanagari Unicode boundaries `(?<![\u0900-\u097F])...(?![\u0900-\u097F])` in both `semanticIntent.ts` and `extraIntent.ts`.
2. **`stop` regex blocking `"with no add-ons"` and `"Cancel"` ordering** — Moved `stop.test(stopCheckText)` to run *only* on fresh plans (after the pending `cancel_plan` / `ask_pending_info` handlers) and stripped benign `no add-ons / without any toppings / plain` clauses before checking `stop`.

## 2. Implementation architecture (beyond phrase patches)

Implemented a clean **2-tier bounded semantic intent layer** in [`lib/mascot/semanticIntent.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/semanticIntent.ts), keeping all ID resolution, compatibility, pricing, and cart execution strictly deterministic in trusted code:

1. **Strict bounded schema (`SemanticIntentSchema`)**:
   - `requestType`: `"configure_item" | "replace_item" | "answer_addon_scope" | "ask_pending_info" | "change_size" | "cancel_plan" | "unrelated_or_exit" | "acknowledgment" | "ambiguous"`
   - `addonScope`: `"all_compatible" | "highest_priced" | "named_subset" | "top_n" | "none" | "unspecified"`
   - `hasExceptionOrNegation`, optional `topN`, `sizeHint`, `infoFields`, `confidence`, `source`
   - **Never** contains menu IDs, prices, quantities, tool calls, or free-form assistant replies.
2. **Tier 1 — Compositional deterministic semantic classifier (zero latency, offline-safe)**:
   - `classifyAddonScope()` combines universal quantifiers × compatibility/option cues independently of word order, language (English/Hindi/Hinglish), pluralization, or STT repetition — while strictly distinguishing `all_compatible`, `highest_priced` (incl. `"all the expensive add-ons"`), `top_n`, `named_subset`, `none`, and `hasExceptionOrNegation`.
   - `classifyPendingTurnDeterministic()` runs **before** `selectExtras()` on every pending turn, handling:
     - `ask_pending_info` → read-only report of resolved pizza/size/base price/eligible add-on count (or actual cart line if already in cart), preserving the pending plan with **no** mutation or checkout.
     - `cancel_plan` → clears pending plan safely (`"Okay, I cancelled that selection. Your cart is unchanged."`).
     - `unrelated_or_exit` → returns `null` so menu browse / checkout / normal routing exits the pending plan cleanly.
     - `change_size` → updates `plan.variantId` if available and keeps the plan open without losing context.
     - `acknowledgment` (`"Great."`, `"Yes"`, `"Okay"`) → never authorizes an unresolved add-on scope.
     - `answer_addon_scope` → resolves any paraphrase (`all_compatible`, `highest_priced`, `top_n`, `named_subset`, `none`) while holding exceptions/exclusions for clarification.
3. **Tier 2 — Bounded schema-validated model fallback (`classifySemanticIntentWithModel`)**:
   - Invoked in [`lib/mascot/cartPlanTurn.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanTurn.ts) **only** when a pending `scope` turn remains unresolved after Tier 1 *and* a model/test client is available.
   - Uses existing `GoogleGenAI` singleton (`globalThis.__mascotGenAI`), `responseMimeType: "application/json"`, `temperature: 0`, 5s timeout, Zod schema validation, and `confidence >= 0.6` gate.
   - Invalid JSON, invalid schema enums, low confidence, timeouts, or provider errors all return `null` and fall back safely to one clarification — **zero** cart mutation, **zero** unauthorized checkout.
4. **Canonical `lineKey` revision hashing** in `cartPlan.ts` (matching Phase 2.1's `removeExtras.ts`) so Zod key ordering never causes false stale-revision rejections during follow-up turns.
5. **Named-subset support** (`extras: "named"` added to `cartPlanSchema.ts`) validates compatibility against the exact chosen item + variant and refuses unavailable combinations (e.g., `Garlic Dip` on `Maharaja`).

## 3. Before / after transcript reproduction

| Turn | User input | Before (manual QA) | After (API + Chrome `sessionStorage` cart) |
| --- | --- | --- | --- |
| Fresh Turn 1 | `"यार मुझे ना most expensive pizza order करना है large size का और उसके अंदर जितने भी possible add-ons हो सकते हैं वो सब चाहिए उसके अंदर।"` | `"Which add-ons should I include?"` (empty cart) | **Immediate add**: `1 × Maharaja Overloaded Extrvaganza With Coke (Large)` + **11 add-ons** (qty 1 each), base ₹840, extras ₹1140, **Subtotal ₹1980 · GST ₹99 · Total ₹2079**, no confirmation button |
| Pending → Turn 3 | `"First of all tell me which pizza are you including?"` | `"Which add-ons should I include?"` (loop) | **Read-only answer**: `"Currently selected: Maharaja Overloaded Extrvaganza With Coke (Large) ₹840 (11 eligible add-ons). Which add-ons would you like (all, most expensive, or none)?"`, **cart unchanged**, plan preserved |
| Pending → Turn 2 | `"I want every possible add-ons which is in that pizza, which are in that pizza."` | `"Which add-ons should I include?"` (loop) | **Resolved & added**: `1 × Maharaja Large` + **11 add-ons**, **₹1980 / ₹99 / ₹2079**, no duplicate add |

## 4. Held-out paraphrase coverage (36 distinct cases, checked against actual cart outcomes)

All verified in [`scripts/mascot-eval/phase2.3.integration.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/scripts/mascot-eval/phase2.3.integration.ts):
- **20 `all_compatible` paraphrases** (8 English, 6 Hinglish, 4 Hindi, 2 STT-artifact/repetition) → **all** produced `1 × Maharaja Large`, `11` add-ons, `₹1980` subtotal (`₹2079` total).
- **5 `highest_priced` paraphrases** (incl. `"all the expensive add-ons"`) → **all** selected only `Extra chesse` (₹140), `₹980` subtotal.
- **3 `named_subset` paraphrases** (`Jalapeno + Paneer`, `Mushroom + Black olive`, `Extra Tomato + Pineapple`) → **all** selected exact 2 add-ons, `₹1040` subtotal.
- **3 `none` paraphrases** (`no add-ons`, `without any toppings`, `plain`) → **all** selected `0` add-ons, `₹840` subtotal.
- **5 safe clarify/reject cases** (`except Mushroom`, `without Pineapple`, incompatible `Garlic Dip`, unspecified `"with add-ons"`, unspecified `"with some toppings"`) → **zero** auto-adds.

## 5. Files changed in Phase 2.3

| File | Changes |
| --- | --- |
| [lib/mascot/semanticIntent.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/semanticIntent.ts) | **New.** Bounded `SemanticIntentSchema`, compositional `classifyAddonScope()`, `classifyPendingTurnDeterministic()`, `hasSemanticModelAvailable()`, and `classifySemanticIntentWithModel()`. |
| [lib/mascot/cartPlanSchema.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanSchema.ts) | Added `"named"` to `selectionSchema.extras`. |
| [lib/mascot/cartPlan.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlan.ts) | Wired `semanticIntent.ts` into `optionScope()`, `startPlan()`, `selectExtras()`, and `resolveCartPlan()`; added `describePendingPlan()`, pending-turn routing (`ask_pending_info`, `cancel_plan`, `unrelated_or_exit`, `acknowledgment`, `change_size`, `answer_addon_scope`), `named` subset compatibility check, canonical `lineKey` revision hashing, and expanded `add` regex for `"order करना है"` / `"वो सब चाहिए"`. Moved `stop` check to fresh plans with benign `no add-ons` stripping. |
| [lib/mascot/cartPlanTurn.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanTurn.ts) | Added Tier 2 bounded semantic model fallback when a pending `scope` turn remains unresolved and a model/test client is available. |
| [lib/mascot/extraIntent.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/extraIntent.ts) | Added Devanagari boundary guard `सब(?!से)` in `allScope` so `सबसे` never triggers `all` intent. |
| [scripts/mascot-eval/phase2.3.integration.ts](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/scripts/mascot-eval/phase2.3.integration.ts) | **New.** Exact 3-turn reproduction (fresh + pending), 36 held-out paraphrases, pending-stage routing, and Tier 2 mocked model/failure safety tests. |
| [scripts/mascot-eval/phase2.3.browser.mjs](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/scripts/mascot-eval/phase2.3.browser.mjs) | **New.** Real Chrome storefront verification of Turn 1 immediate add, pending `scope` → Turn 3 info → Turn 2 resolve, and `/cart` + `/checkout` bill sync. |

## 6. Actual automated test results & exit codes

Test environment: disposable PostgreSQL 18 cluster at `127.0.0.1:55489` (user `qa`, schema `public`, DBs `postgres`, `phase2`, `phase22`), `SMTP_HOST=127.0.0.1`, `SMTP_PORT=55999`, off-origin browser requests and TTS aborted. QA PostgreSQL daemon was stopped after tests finished.

*(Note: Tier 2 model fallback tests used a mocked `globalThis.__mascotGenAI` client; live Gemini/Sarvam voice/provider QA was NOT run.)*

| Check | Exit code | Result |
| --- | --- | --- |
| `scripts/mascot-eval/phase2.3.integration.ts` (`phase22`, dry-run true) | `0` | A1, A2, B (36 paraphrases), C (info/already-in-cart/size/ack/exit/cancel), E (Tier 2 valid + 4 failure modes) PASSED; 0 orders |
| `scripts/mascot-eval/phase2.3.browser.mjs` (Chrome, port `34193`, `phase22`, dry-run true) | `0` | Flow 1 (`1 Maharaja Large + 11 add-ons`, ₹1980/₹99/₹2079), Flow 2 (pending → info → resolve all 11), `/cart` + `/checkout` sync PASSED; 0 orders |
| `scripts/mascot-eval/phase2.2.integration.ts` (`phase22`, dry-run true) | `0` | ALL PASSED |
| `scripts/mascot-eval/phase2.2.browser.mjs` (Chrome, port `34192`, `phase22`, dry-run true) | `0` | ALL PASSED (0 orders) |
| `scripts/mascot-eval/phase2.integration.ts` (`phase2`, dry-run true) | `0` | ALL PASSED (incl. Hindi `सबसे महंगे ऐड-ऑन` check & concurrent local ₹572 checkout) |
| `scripts/mascot-eval/phase2.browser.mjs` (Chrome, port `34191`, `phase2`, dry-run true) | `0` | ALL PASSED |
| `scripts/mascot-eval/phase1.integration.ts` (`postgres`, dry-run false) | `0` | ALL PASSED |
| `scripts/mascot-eval/phase1.browser.mjs` (Chrome, port `34191`, `postgres`, dry-run false) | `0` | ALL PASSED |
| `scripts/mascot-eval/fault-injection-tests.ts` | `0` | `9/9 PASSED` |
| `scripts/mascot-eval/contract-audit.ts` | `0` | `8/8 checks PASSED` |
| `scripts/mascot-eval/__tests__/*.test.ts` | `0` | `21/21 passed` |
| `npx tsc --noEmit --pretty false` | `0` | 0 diagnostics |
| `npm run build` (run outside sandbox due to sandbox `readlink 'C:\tmp\mascot-eval.jsonl'` EPERM) | `0` | Compiled in 7.3s, TS in 13.0s, `17/17` static pages |
| Targeted ESLint (7 Phase 2.3 files) | `0` | 0 errors, 0 warnings |
| `git diff --check` | `0` | Clean |

*(Full repository `npm run lint` remains unchanged from the Phase 2.2 check: 56 pre-existing errors / 22 warnings; zero new lint issues introduced in Phase 2.3 files.)*

## 7. Remaining limitations & safe manual QA steps

### Limitations
- Live Gemini API, Sarvam STT/TTS, real device GPS, live POS, and payment gateways were not tested.
- Tier 2 model fallback currently runs on unresolved pending `scope` clarifications; arbitrary fresh multi-item commands and per-item customization remain outside Phase 2.3 (Phase 3 scope: BUG-005/006/007).
- Full repo ESLint still has 56 pre-existing errors / 22 warnings outside Phase 2.3 files.
- Always point manual QA at an isolated local/staging DB with `MASCOT_DRY_RUN=true`. Remember [`lib/prisma.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/prisma.ts) does not yet pass `schema: process.env.DATABASE_SCHEMA` to `new PrismaPg(pool)`.

### Safe manual QA steps
1. Start the app against the isolated `phase22` fixture DB (`MASCOT_DRY_RUN=true`), open `http://localhost:3000/`, launch **Pizzo Bot**, select **Type instead of speaking**, start a **New conversation**.
2. Send `"यार मुझे ना most expensive pizza order करना है large size का और उसके अंदर जितने भी possible add-ons हो सकते हैं वो सब चाहिए उसके अंदर।"` → Expect **immediate add** of `1 × Maharaja Overloaded Extrvaganza With Coke (Large)` + `11` add-ons (qty 1 each), Subtotal ₹1980, GST ₹99, Total ₹2079 (no clarification loop, no checkout button).
3. Start a **New conversation**. Send `"Add the most expensive large pizza with add-ons"` → Expect pending question (`"Which add-ons should I include?"`).
4. Send `"First of all tell me which pizza are you including?"` → Expect exact pizza name (`Maharaja Overloaded Extrvaganza With Coke`), `Large`, `₹840`, `11 eligible add-ons`, cart still empty.
5. Send `"I want every possible add-ons which is in that pizza, which are in that pizza."` → Expect `1 × Maharaja Large` + `11` add-ons added (`₹1980 / ₹99 / ₹2079`). Open `/cart` and `/checkout` to verify synced totals.
6. Test exiting a pending question with `"Show me burgers"` or `"Cancel"` and verify no clarification loop remains.

## 8. Verdict

**PASS for manual retest.** Stopping here pending your manual QA and explicit approval before committing or starting Phase 3.
