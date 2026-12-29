# Phase 2 — Multi-step selection and cart replacement

**BUG-003 and BUG-004 are fixed for the tested storefront workflows and ready for manual QA.** English, Hindi and Hinglish ranked instructions, pending configuration, ambiguous replacement, failure recovery and checkout were verified with synthetic menu data. Live provider behavior is unverified. Phase 1 changes remain in place. There was no commit, push or deployment.

## Baseline observations before application changes

The working tree already contained Phase 1. Its build, order protections, test cluster and per-tab journey were retained. Reproduction used the compiled storefront widget, real POST /api/mascot/chat, and a separate loopback PostgreSQL database named phase2. A test-only preload supplied partial Gemini function calls through the existing SDK singleton. No live provider was queried.

* **BUG-003** — The requested English compound command returned zero tools, an availability reply for Four Cheese Extravaganza starting at ₹245 and an empty cart. The fixture model had proposed an add with a variant but omitted the extras. The availability check treated “available” as an inquiry. The prompt and tool contracts support flat calls. Neither toolValidator nor the customization state machine ranks configurations, projects option quantities from the instruction, or checks that every requested constraint survived sanitization. Invalid add-ons can be dropped individually. A model reply alone cannot establish a correct configured cart.
* **BUG-004** — Capsicum Blend Pizza entered the cart for ₹159. “Show me a pizza with multiple add-on options” produced a Four Cheese Extravaganza recommendation. “Replace the previous pizza with this one” returned removeFromCart followed by openItemOptions. Chrome showed a size question while the cart was already empty. The original prompt explicitly prescribed removal first. Validation kept the valid removal and rewrote the unresolved destination into an options prompt. The state machine sorts removal first, and the bridge applies each call separately. references.ts tracks product IDs, which cannot uniquely identify configured cart lines. The cart store has no atomic replacement primitive.
* **Billing** — Old cart projections used a shadow subtotal or a single-line total. The standalone cart rounded line prices and tax to whole rupees and estimated a delivery charge independently of the bot. Recommendations refreshed on line count alone. Checkout recomputes GST to two decimals and rounds the final payable. The prior suggestion, partial cart and checkout bill could consequently disagree.


## Implementation and comparison rules

The Phase 2 path belongs to the storefront. It runs after input and safety checks and before generic availability, reference, model and checkout handling. Explicit Phase 1 checkout commands still use checkoutTurn. The standalone simulator does not own the storefront cart.

1. **Selection** — Compare available pizza configurations by effective pizza unit price, before extras, GST and fees. Use the full variant price after active menu discounts, or the item price for a product without sizes. Keep the existing zero-price fallback convention. Exclude unavailable products, sizes, incompatible options and configurations that cannot supply the requested number of extras. Rank pizza first, then rank its compatible add-ons by effective per-unit price including overrides. This follows the order of the instruction. It does not maximize the sum across every possible combination.
2. **Quantities and ties** — “Most expensive add-ons” selects all tied at the highest compatible price. “Double” gives each chosen option two units per pizza. Explicit pizza count is independent. “All” includes every compatible option. “Top N” asks the customer to break a tie across the cutoff. An unspecified add-on scope prompts for most expensive, all or none. Tied products, ambiguous source lines and unresolved sizes require a selection. Numbered choices are accepted. New requested counts are limited to 1–20 per the add tool. Invalid, unavailable, unsupported or uncertain choices must be reviewed before a change.
3. **Recommendations and replacement** — A request for multiple options ranks by number of distinct compatible add-ons on an available size, with a minimum of two. It proposes a product without adding any extras. A contextual replacement selects the suggested product and the unique pizza line or asks which line to use. It preserves the canonical line ID, position and quantity unless a new quantity is provided. Product-specific extras from the old pizza are not transferred. The server reprices the full proposed cart, including other lines, using Phase 1 priceCart. A changed menu or cart invalidates the pending configuration.
4. **Application and recovery** — A proposed edit carries a turn ID and no executable model tools. The browser checks the cart version, response identity, target, line count and all unaffected choices. One Zustand update saves the projected lines and the applied turn ID together. Success text and speech follow that update. An interrupted turn reuses its ID. A repeated successful user instruction sent as a new turn is a new request. Cart edits clear the previous checkout prompt and token. The server does not submit orders on this path. The explicit order path retains the Phase 1 database-backed receipt and preview default.
5. **Billing** — A line is quantity times the sum of the unit price and option prices times units. Round the subtotal and 5% GST to paise, then round the final payable after applicable fees and discounts to whole rupees. The bot uses the same delivery lookup as checkout. A missing location leaves delivery pending. The cart page invalidates its local coupon when the underlying items change. The existing cart-page coupon flow remains local. No coupon redemption, loyalty, payment or POS workflow was added to chat.

### File inventory for Phase 2

| File | Responsibility |
| --- | --- |
| New lib/mascot/cartPlan.ts, cartPlanSchema.ts, cartPlanTurn.ts | Classify and resolve plans, validate IDs and quantities, bind clarifications to session and menu/cart revision, quote the proposed cart |
| app/api/mascot/chat/route.ts, lib/mascot/systemPrompt.ts | Route plans before model tools. Reject unsafe split removal and unresolved additions. Correct the replacement and billing instructions |
| lib/mascot/menuContext.ts, schemas.ts, types/mascot.ts | Carry product images and optional journey.turnId, journey.plan, response.plan and response.edit fields. Reuse summary for the priced projection |
| lib/mascot-bridge/chatTurn.ts, MascotActionBridge.ts, useMascotStore.ts, store/cart.ts | Persist bounded plan state with the existing tab session, applyCartEdit checks, atomic commitEdit, retry handling and truthful UI |
| New lib/cartBill.ts, lib/mascot/checkout.ts, components/mascot/MascotSummaryCard.tsx | Shared rounding and quoteDelivery using existing menu and delivery rules |
| app/(store)/cart/page.tsx, app/(store)/checkout/page.tsx | Recompute displayed totals, product details and order type, guard against late delivery results. Refresh recommendations even when the line count stays the same |
| New scripts/mascot-eval/phase2.fixtures.ts, phase2.provider.cjs, phase2.integration.ts, phase2.browser.mjs | Isolated menu, baseline-only Gemini stub, resolver/API tests and compiled storefront Chrome checks |
| New PHASE2.md | Diagnostics, implementation, evidence and manual QA |

There are no schema migrations, new dependencies in the package manifests, new endpoints or changes to production configuration. The Phase 1 history limit of 12 recent messages per model request and one-hour tab session remain intact. Plans contain IDs and choices, plus a revision digest. They are never the source of prices. Fresh menu loads are limited to the planner and the existing checkout refreshes.

## Test evidence

Tests ran on Windows with a disposable PostgreSQL cluster at 127.0.0.1 port 55489, user qa, public schema. The Phase 1 suite used its original postgres database. The Phase 2 fixtures used a separate phase2 database initialized from the Prisma schema. DATABASE_URL and DIRECT_URL pointed only to the selected loopback database. SMTP was restricted to loopback. Chrome used the compiled Next server at 127.0.0.1 port 34191. The harness blocked off-origin browser requests and TTS. Baseline Gemini calls used controlled SDK output. The final ranked and replacement flows ran with provider keys disabled. No production data, POS, payment, live GPS, Gemini or Sarvam calls were used.

| ID | Scenario and expectation | Observed | Result |
| --- | --- | --- | --- |
| P2-01 | Reproduce both failures against the compiled Phase 1 widget and its actual chat endpoint | No ranked add. Source removed while waiting for destination size | PASS, reproduced |
| P2-02 | Rank the highest available size, exclude sold-out items and incompatible extras | Large ₹320.50 won. Unavailable ₹999 product, Jumbo, disabled option and medium-only option excluded | PASS |
| P2-03 | Apply overrides and double highest compatible options | Herbs and Olives ₹56 each ×2. Subtotal ₹544.50, GST ₹27.23, total ₹572 | PASS |
| P2-04 | Select all or top N, respect explicit pizza count | Medium with all options ₹411. Two Large with top two doubled ₹1,089 | PASS |
| P2-05 | Clarify ties or unspecified scope | Tied pizza returned a product question. Top 1 tied option accepted Olives. All after scope prompt gave ₹584.50 | PASS |
| P2-06 | Reject invalid counts, unavailable sizes, exclusions and unsafe sequencing | No change with zero, negative, excessive or unsupported counts, Jumbo, excluded ingredients and tested out-of-order request | PASS |
| P2-07 | Recognize English, Hindi and Hinglish | Identical eligible item, size, option IDs, counts and total across API cases. Chrome verified English, Hindi and a Hinglish follow-up | PASS |
| P2-08 | Preserve pending configuration across refresh and retry | Selection stayed out of cart until authorized. Lost response and retry produced one user turn and one correct line | PASS |
| P2-09 | Reject incorrect operation identity without claiming success | Chrome injected wrong line ID, saw no cart mutation or success, then retried successfully | PASS |
| P2-10 | Replace Capsicum Blend with the recommended Four Cheese without removing early | Chrome retained the source through a size question and invalid Jumbo. Large after reload replaced only the target | PASS |
| P2-11 | Preserve canonical line, count, siblings, and recalculate all prices | Same three line IDs. Target quantity 2, ₹641. Side ₹80 and tea ₹50 unchanged. API also repriced stale fixture values | PASS |
| P2-12 | Reject ambiguity and stale state | Two source candidates prompted for a line. Line 2 retained quantity 3. Cancel, changed quantity and database unavailability produced no edit | PASS |
| P2-13 | Invalidate earlier checkout and require explicit review | Old token and confirmation button disappeared. Edit left pending other. Explicit summary issued a fresh token | PASS |
| P2-14 | Match bot, review, cart and checkout display | Subtotal ₹771, GST ₹38.55 and payable ₹810. Destination and payable verified on checkout | PASS |
| P2-15 | Use delivery rules and discount arithmetic | Missing location left fee pending. Synthetic store coordinates returned a fee consistent with cartBill. Unit case with ₹30 fee and ₹40 discount yielded ₹562 | PASS |
| P2-16 | Prevent duplicate cart changes and premature orders | Replayed turn produced same proposal. Existing line rejected a repeated add. Chrome and API edit stages created zero orders | PASS |
| P2-17 | Preview by default and create one receipt only after explicit confirmation | Preview wrote nothing. Two concurrent submissions in the disposable database returned one shared receipt for ₹572, row count increased by one | PASS |
| P1 regression | Preserve checkout, validation, history, refresh, reset, tab isolation, retries and recovery | Phase 1 integration and Chrome suites exited 0. Read-only refusal was induced by TC-008 and returned no receipt | PASS |
| Existing tests | Run every existing test file, fault injection and contract audit | 21/21 files exited 0, 9/9 faults passed, all contract checks passed | PASS |
| Build | Type-check and compile production app | tsc exited 0. Prisma generation and Next production build passed with 17/17 static pages | PASS |
| Lint | Repository and changed-file ESLint should exit cleanly | Repository 56 errors, 22 warnings. Changed files 9 errors, 9 warnings. All diagnostics matched the Phase 1 baseline | FAIL, pre-existing |
| External QA | Live speech, free-form provider interpretation, real GPS, payments and production POS | Outside authorized test scope | NOT RUN |

### Commands and baseline

Commands below summarize the actual runs. Use the isolated environment above with disconnected services. The local tsx and playwright-core tools were installed in the ignored node_modules/.mascot-qa workspace. Set NODE_PATH to its node_modules for the browser harness. The fixture controls reject an unexpected database. Use the baseline flag only with the original Phase 1 build to reproduce the original symptom.

~~~text
npm run build
tsx scripts/mascot-eval/phase2.fixtures.ts --seed
node scripts/mascot-eval/phase2.browser.mjs --baseline
tsx scripts/mascot-eval/phase2.integration.ts
tsx scripts/mascot-eval/phase1.integration.ts
tsx scripts/mascot-eval/fault-injection-tests.ts
tsx scripts/mascot-eval/contract-audit.ts
Get-ChildItem scripts/mascot-eval/__tests__/*.test.ts | ForEach-Object { tsx $_.FullName }
tsc --noEmit --pretty false
npm run build
node scripts/mascot-eval/phase1.browser.mjs
node scripts/mascot-eval/phase2.browser.mjs
npm run lint
eslint <all tracked changes and new TypeScript, MJS and CJS files>
git diff --check
~~~

Phase 1 integration and browser tests use the established test-only write setting on the isolated postgres database. Phase 2 starts with MASCOT_DRY_RUN=true. Its integration script validates the database and SMTP target before enabling writes temporarily for the final synthetic checkout. The cluster was stopped after testing.

The saved pre-Phase 2 lint log had 56 errors and 23 warnings. Comparing normalized diagnostics by file, severity and message showed zero additions. Refreshing recommendations on item changes removed one dependency warning. The changed-file errors are three existing explicit any declarations and six synchronous effect updates in the cart and checkout pages. The warnings are existing checkout-page, menuContext and orders-route findings. No lint rules were suppressed. git diff --check passed.

## Manual QA through the storefront

Use the isolated fixture database and preview mode with the store and provider integrations disconnected. Run npm run dev and open [the local storefront](http://localhost:3000/). Choose the Pizzo Bot launcher and **Type instead of speaking**. The fixture names and amounts below are synthetic. A different menu will produce different results.

1. Start **New conversation**. Send “Find the most expensive available pizza, choose its most expensive compatible add-ons, double their quantity, then add it to my cart.” Expect Four Cheese Extravaganza Large, two each of Herbs and Olives, one pizza, ₹572 including GST, and no confirmation button.
2. Start a new conversation and send “Sabse mehnga pizza dikhao, sabse mehnge add-ons double karo”. Expect a proposal and an empty cart. Reload and reopen the bot. Send “haan, wahi wala”. Expect one configured pizza at ₹572. For Hindi, repeat from a new conversation with “सबसे महंगा पिज्जा चुनो, सबसे महंगे ऐड-ऑन दोगुने करके कार्ट में डाल दो”.
3. Start a new conversation. Send “Side Bowl add karo”, then “Capsicum Blend Pizza add karo” twice, then “Herbal Tea add karo”. Send “Order summary dikhao” and leave it unconfirmed.
4. Send “Show me a pizza with multiple add-on options.” Expect Four Cheese Extravaganza. Send “Replace the previous pizza with this one.” Expect a size question and the original three lines. The earlier checkout action should be gone.
5. Send “Jumbo”. The old pizza should still be present. Reload, reopen and send “Large”. Expect two Four Cheese Extravaganza pizzas on the same line, plus the unchanged side and tea. Verify ₹771 subtotal, ₹38.55 GST and ₹810 payable. Check the cart and checkout pages without submitting.
6. Send “Order summary dikhao”. Expect the new ₹810 review. In preview mode “Yes, confirm and place my order” should show a dry-run preview with no receipt and no order. Actual receipt creation was verified only by the isolated database tests.

### Readiness and limits

Ready for manual QA of these two flows. The deterministic grammar covers ranked pizza and compatible-option selection, configuration follow-ups and pizza replacement. Arbitrary multi-product programs, untested paraphrases and provider behavior remain outside the evidence. Some unsupported constraints require restating the request. A menu or cart revision during clarification requires a fresh selection. The browser owns the per-tab cart, and final checkout always revalidates it. Real promotional campaigns, manual coupon redemption and live service integrations were not exercised. Repository lint remains red as detailed above. No further phase was started.
