# Phase 2.4 — Unified Semantic Routing, Multi-Turn Proposal Memory & Configuration Integrity

**Readiness verdict: PASS FOR MANUAL RETEST** (organic fresh recommendation flow, structured proposal persistence across reload/retry, size & all-add-on preservation, route-path tracing, Configuration Integrity Gate, LLM safety nets, and all Phase 1/2/2.1/2.2/2.3/2.4 integration and Chrome browser suites passed with zero orders created on edit paths; stop here pending manual QA and explicit approval — do not commit, push, deploy, or start Phase 3).

## 1. Verified root causes & routing trace

### Exact routing trace before Phase 2.4
1. **Turn 1** (`"यार मुझे ना कोई महंगा सा pizza order करना है और मैं चाहिए मुझे चाहिए कि उसके अंदर जितने भी possible add-ons Hello Pizza Cafe offer करता है वो सारे add-ons उसके अंदर available हों।"`):
   - [`lib/mascot/cartPlan.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlan.ts) `classify()` only matched superlative `most expensive` / `sabse mehnga` / `सबसे महंग` (not non-superlative `महंगा सा` / `expensive` / `premium`) and `multiple|many|several` (not `जितने भी possible add-ons ... offer करता है`).
   - [`lib/mascot/cartPlanTurn.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanTurn.ts) exited immediately when `isCartPlanRequest(req)` was `false` — Tier 2 semantic routing was only invoked when *both* incoming and outgoing plans were already in `stage === "scope"`.
   - Request fell through to generic LLM (`runMascotChatTurn`), which replied in plain Hindi text proposing Maharaja Large ₹840 **with `plan: undefined`** (no structured proposal persisted).
2. **Turn 2** (`"हाँ, add तो कर दो और साथ में जितने भी add-ons हैं ना, उन सबको add-on कर लेना।"`):
   - `journey.plan` was `undefined`, so `cartPlanTurn` skipped it again. Generic LLM lost both the proposed `Large` variant and the `ALL add-ons` requirement, re-asking for Small/Medium/Large.
3. **Turn 3** (`"मैंने बोला ना कि मुझे large size का चाहिए और क्या कहते हैं सारे add-ons चाहिए।"`):
   - Generic LLM emitted a **base-only `addToCart`** (0 add-ons, ₹840), silently dropping all 11 add-ons, and `route.ts` appended `"Would you like to check out?"`.

### Additional edge cases caught during Phase 2.4 verification
1. **Follow-up to pending `scope` creating a fresh un-authorized proposal** (`phase2.3.integration.ts` A2) — Fixed with `continuesPending` in `cartPlan.ts` so answers like `"every possible add-ons in that pizza"` merge into the existing plan rather than replacing it with an un-authorized recommendation.
2. **Tier 2 `semanticHint.addonScope` ignored on fresh `startPlan()`** — Fixed by passing `semanticHint` into `startPlan()` when deterministic `scope.extras === "none"` and confidence `>= 0.6`.
3. **Medium variant with 0 compatible add-ons during size change** — Fixed to explicitly tell the user `"Medium has no compatible add-ons available for Maharaja..."` while preserving the existing Large proposal.
4. **Past-participle `"offered"` matching `availabilityInquiry`** — Narrowed `availabilityInquiry` to present-tense recommendation/availability inquiries so `"Order the most expensive large pizza with every topping offered."` still executes immediately.
5. **Fresh broken-JSON semantic model response** — Returns a safe HTTP 200 clarification (`X-Mascot-Route-Path: cart_plan_semantic_fallback_safe`) with zero mutation and zero checkout instead of crashing through to an unconfigured generic LLM.
6. **Cross-session proposal isolation** — Verified directly when reusing a proposal from session `S1` inside session `S2` was rejected by the `sessionId`-bound SHA-256 revision hash.

## 2. Architectural changes

- **Structured proposal memory ([`lib/mascot/cartPlanSchema.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanSchema.ts))**: Extended `selectionSchema` (backward-compatible optional fields) with `ranking` (`none | most_expensive | premium | most_addons`), `status` (`proposed | needs_info | ready`), `unresolvedFields`, `resolvedAddOnIds`, and `addOnQtyPolicy`. Single source of truth in existing `useMascotStore` (`sessionStorage`).
- **Unified semantic router ([`lib/mascot/semanticIntent.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/semanticIntent.ts))**:
  - Added `recommend_item`, `accept_proposal`, `ranking`, `explicitAcceptance`, `detectRankingPreference()` (separating `most_expensive` from `premium`!), `isExplicitAcceptance()` (incl. `चाहिए` / `chahiye` / `add तो कर दो`), and `shouldUseSemanticRouter()`.
  - Model remains strictly restricted to bounded JSON enum fields — zero menu IDs, zero prices, zero tool calls, zero free-form replies.
- **Unified fresh/pending/proposal routing ([`lib/mascot/cartPlan.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlan.ts))**:
  - Non-superlative `premium` / `महंगा सा` recommendations pick the highest-priced configuration with rich compatible add-on support and persist a full structured proposal (`status: "proposed"`, canonical `candidates`, `variantId`, `extras`, `resolvedAddOnIds`, `revision`).
  - Proposal acceptance merges newly provided add-on scope and/or size correction **without dropping known fields** (`variantId: "m-lg"`, `extras: "all"`, `quantity`, `units`).
  - **Configuration Integrity Gate** before emitting `change`: asserts `extras === "all"` matches the **exact set of all eligible add-on IDs** for `(item, variant)` in live `menu`, reprices via `priceCart`, and builds confirmation text strictly from the applied authoritative line.
  - Exported `buildProposalFromMenuItem()` so even generic LLM recommendations persist a structured proposal.
- **Reachable Tier 2 fallback & route tracing ([`lib/mascot/cartPlanTurn.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/cartPlanTurn.ts))**:
  - Calls `classifySemanticIntentWithModel()` **before** generic LLM tool handling for **both** fresh recommendation/configuration utterances (`shouldUseSemanticRouter`) and unresolved pending `scope` turns.
  - Emits `X-Mascot-Route-Path` (`cart_plan_deterministic`, `cart_plan_semantic_model`, `cart_plan_semantic_fallback_safe`).
- **Generic LLM safety nets ([`app/api/mascot/chat/route.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/app/api/mascot/chat/route.ts), [`lib/mascot/checkout.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/mascot/checkout.ts))**:
  - Added `X-Mascot-Route-Path` headers on `checkout`, `reference`, `fast_path`, `split_swap_blocked`, `llm_blocked_incomplete_addon`, `llm_with_proposal`, and `llm_generic`.
  - Blocks any generic LLM bare `addToCart` (0 add-ons) when the user requested add-ons for an item that supports add-ons.
  - Persists a structured proposal whenever a generic LLM recommendation asks `"Add it to your cart?"` / `"क्या मैं इसे कार्ट में ऐड कर दूँ?"` for a single uniquely matched menu pizza.

## 3. Before / after full conversational transcript (organic, NO injected plan)

| Turn | User message | Before | After (API + Chrome `sessionStorage`) |
| --- | --- | --- | --- |
| 1 | `"यार मुझे ना कोई महंगा सा pizza order करना है और मैं चाहिए मुझे चाहिए कि उसके अंदर जितने भी possible add-ons Hello Pizza Cafe offer करता है वो सारे add-ons उसके अंदर available हों।"` | Plain LLM text, `plan: undefined` | `X-Mascot-Route-Path: cart_plan_deterministic`; persisted `{ status: "proposed", ranking: "premium", candidates: ["maharaja"], variantId: "m-lg", extras: "all", resolvedAddOnIds: [11 IDs], authorized: false }`; cart empty |
| (reload) | Page reload + reopen Pizzo Bot | N/A (proposal lost) | Exact proposal restored from `sessionStorage` intact |
| 2 | `"हाँ, add तो कर दो और साथ में जितने भी add-ons हैं ना, उन सबको add-on कर लेना।"` (with dropped-response retry in Chrome) | Re-asked Small/Medium/Large | `X-Mascot-Route-Path: cart_plan_deterministic`; kept `m-lg` (no size re-ask), committed `1 × Maharaja Large + 11 add-ons (qty 1)`, **Subtotal ₹1980 · GST ₹99 · Total ₹2079**, no checkout button |
| 3 (alt wording) | `"मैंने बोला ना कि मुझे large size का चाहिए और क्या कहते हैं सारे add-ons चाहिए।"` | Base-only pizza (₹840), premature checkout prompt | Merged into proposal cleanly, committed `1 × Maharaja Large + 11 add-ons`, **₹1980 / ₹99 / ₹2079**, no checkout |

## 4. Automated test results & exit codes

Isolated environment: disposable PostgreSQL 18 cluster at `127.0.0.1:55489` (user `qa`, schema `public`, DBs `postgres`, `phase2`, `phase22`), `SMTP_HOST=127.0.0.1`, `SMTP_PORT=55999`, off-origin browser requests and TTS aborted. QA PostgreSQL daemon stopped cleanly after QA finished.

**Provider distinction**: Tier 2 semantic-router tests and LLM safety-net tests used a **mocked** `globalThis.__mascotGenAI` client. Live Gemini/Sarvam voice & live provider paraphrase QA was **not** executed.

| Suite / Check | Exit code | Actual result |
| --- | --- | --- |
| `scripts/mascot-eval/phase2.4.integration.ts` (`phase22`, dry-run true) | `0` | Organic T1 proposal, T2 accept (all 11, ₹1980/₹99/₹2079), T3 wording, read-only follow-up, `premium` vs `most_expensive`, incompatible Medium refusal, mocked fresh Tier 2 router + invalid JSON safe fallback, `llm_blocked_incomplete_addon`, `llm_with_proposal` + accept; 0 orders |
| `scripts/mascot-eval/phase2.4.browser.mjs` (Chrome, port `34194`, `phase22`, dry-run true) | `0` | Organic proposal persisted in `sessionStorage`, survived reload & reopen, T2 retry committed `1 Maharaja Large + 11 add-ons` once (₹1980/₹99/₹2079), `/cart` & `/checkout` synced; 0 orders |
| `scripts/mascot-eval/phase2.3.integration.ts` / `phase2.3.browser.mjs` | `0` / `0` | A1, A2, 36 held-out paraphrases, pending-stage routing, Tier 2 fallback, Chrome Flows 1 & 2 PASSED (0 orders) |
| `scripts/mascot-eval/phase2.2.integration.ts` / `phase2.2.browser.mjs` | `0` / `0` | ALL PASSED (0 orders) |
| `scripts/mascot-eval/phase2.integration.ts` / `phase2.browser.mjs` | `0` / `0` | ALL PASSED (incl. concurrent local ₹572 checkout in integration) |
| `scripts/mascot-eval/phase1.integration.ts` / `phase1.browser.mjs` | `0` / `0` | ALL PASSED (incl. TC-008 read-only DB refusal) |
| `scripts/mascot-eval/fault-injection-tests.ts` | `0` | `9/9 PASSED` |
| `scripts/mascot-eval/contract-audit.ts` | `0` | `8/8 checks PASSED` |
| `scripts/mascot-eval/__tests__/*.test.ts` | `0` | `21/21 passed` |
| `npx tsc --noEmit --pretty false` | `0` | 0 diagnostics |
| `npm run build` (outside sandbox due to sandbox `readlink 'C:\tmp\mascot-eval.jsonl'` EPERM) | `0` | Compiled in 6.2s, TS in 13.9s, `17/17` static pages |
| Targeted ESLint (8 Phase 2.4 files) | `0` | 0 errors, 0 warnings |
| `git diff --check` | `0` | Clean |

*(Full repository `npm run lint` remains at the pre-existing 56 errors / 22 warnings baseline; 0 new diagnostics introduced.)*

## 5. Remaining limitations & safe manual QA environment

### Limitations
- **Live Gemini / Sarvam voice / real GPS / live POS / payments** were not exercised in automated QA (Tier 2 semantic routing and LLM safety nets were verified with mocked `globalThis.__mascotGenAI`).
- Full repository ESLint still carries 56 pre-existing errors / 22 warnings outside Phase 2.4 files.
- Always run manual QA against an isolated local/staging database with `MASCOT_DRY_RUN=true`. Remember [`lib/prisma.ts`](file:///c:/Users/Aryan/Documents/Projects/Mascot_Ai/lib/prisma.ts) does not yet pass `schema: process.env.DATABASE_SCHEMA` to `new PrismaPg(pool)`.

### Safe manual QA steps
1. Ensure you restart the dev server (`npm run dev` or freshly built `npm run start`) against the isolated `phase22` fixture DB with `MASCOT_DRY_RUN=true`, open `http://localhost:3000/`, launch **Pizzo Bot**, select **Type instead of speaking**, start a **New conversation**.
2. Send Turn 1: `"यार मुझे ना कोई महंगा सा pizza order करना है और मैं चाहिए मुझे चाहिए कि उसके अंदर जितने भी possible add-ons Hello Pizza Cafe offer करता है वो सारे add-ons उसके अंदर available हों।"` → Verify it proposes `Maharaja Overloaded Extrvaganza With Coke (Large)` ₹840 with **11 add-ons** (`Add it to your cart?`) and cart is still empty.
3. *(Optional)* Refresh the browser and reopen Pizzo Bot — verify the proposal is still remembered.
4. Send Turn 2: `"हाँ, add तो कर दो और साथ में जितने भी add-ons हैं ना, उन सबको add-on कर लेना।"` → Verify it **never re-asks the size**, adds `1 × Maharaja Large` + **all 11 add-ons** (qty 1 each), shows `Subtotal ₹1980 · GST ₹99 · Delivery ₹0 · Total ₹2079`, and does **not** jump to checkout.
5. Open `/cart` and `/checkout` to confirm `₹1980 / ₹99 / ₹2079` match.
6. *(Optional live voice UAT)* Repeat with microphone + live test keys on the isolated staging DB to validate STT transcript variability and Tier 2 model classification quality.

## 6. Verdict

**PASS FOR MANUAL RETEST.** Stopping here pending your manual QA and explicit approval. No commit, push, deploy, production DB change, live order, or Phase 3 work was performed.
