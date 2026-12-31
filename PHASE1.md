# Phase 1 investigation and QA

## A. Executive summary

Phase 1 covers only the checkout loop and same-session conversation continuity. The storefront now processes explicit orders on the server. A verified receipt ends checkout. The widget keeps its full session transcript independently of the limited model context. The implementation is local. No production migration, deployment, external payment or live POS test was performed.

## B. Diagnosis recorded before implementation

The storefront mounts MascotWidget in app/(store)/layout.tsx. Text, chips, form submissions and Sarvam voice transcripts reach useMascotSession.runChatTurn. The Next.js chat POST validates Zod input, rate and session limits, applies safety filters and menu fast paths, then calls Gemini, toolValidator, evaluateStateTransition and enforceConversationalRules. Gemini retries a transient 502 once. The browser applies headers and tool calls to Zustand and navigates or plays Sarvam speech. Chat uses one JSON response. Only audio is chunked. The standalone mascot-agent-test page is a development harness with its own simulated cart.

### BUG-001

* In lib/mascot/systemPrompt.ts and geminiClient.ts the model is told to ask again after a bill. toolValidator.validateAndSanitizeToolCalls rewrites a submit before hasSeenSummary into showOrderSummary plus requestOrderConfirmation. stateMachine.evaluateStateTransition also classifies "order place" as a summary request. Its forced submit requires a previous FINAL_SUMMARY, excludes model submits and can be bypassed by a redundant info tool. A dry-run response with no tool can thus go right back through the checkout gate. The graph even disallows GREETING to FINAL_SUMMARY for an already populated cart.
* Both layers consume in-memory tokens before any order write. The route issues a different token, never returned by runChatTurn. The bridge only checks a page-local Set and sends no key to POST /api/orders. The separate validators.ts guards tested by edge-12 are not the production Gemini path. Prisma retries connection errors. Order.orderNumber is unique but generated anew on retry. A failure after order.create (customer statistics, for example) can produce an ambiguous result.
* The bridge substitutes a fake number for incomplete responses. runChatTurn records text before tool outcomes and clears the cart even on a state header alone. Billing uses client totals and whole-rupee tax without delivery in the machine, versus two-decimal tax, delivery and final rounding in orders. The old cart hash excludes prices and GPS. The location store can substitute cafe coordinates after GPS denial.
* Order belongs to Customer by phone, with nested OrderItem and OrderItemAddOn records. Status starts PENDING. Cash/UPI is paid at the counter or on delivery. The storefront requires a valid mobile for pickup and delivery, optional for dine-in, and address, GPS and delivery eligibility for delivery. There is no online payment gate.

### BUG-002

* MascotCaptions renders only userTranscript and mascotReply. useMascotStore.appendHistory discards all but 12 messages and records neither errors nor the final bridge outcome. The hook sets busy without an entry lock. Retry resends the last string without identifying the turn.
* Zustand history, summary and session ID exist only in memory, while the cart and location persist globally in localStorage. Reset leaves phone and address. The server keeps process-local machine records, only pruning after 500 entries, and clears item references on several transitions. No transcript table or retrieval API exists. Gemini **does** receive the last 12 messages but no stable reference list. The model window and UI history were conflated.
* Baseline TypeScript produced no diagnostics. Baseline ESLint reported 58 errors and 29 warnings.


## C. Implementation

### Transaction path

1. The browser assigns a new random cart ID when an empty cart receives a line. Synchronous busy guards cover typing, chips, form, summary button and transcribed voice. A pending turn is saved before the POST. The application treats cart contents in Zustand as selections and the server menu as the price and availability authority.
2. In POST /api/mascot/chat, existing abuse, payment, injection, rate and session checks still run. checkoutTurn handles direct commands, cart queries, review, context-bound assent and receipt retrieval before model inference. The browser sends a validated optional journey object. Legacy requests can still browse and have no path to a live commit through model tools.
3. BROWSING and CART_UPDATED lead to a checkout question, CHECKOUT_TYPE or COLLECT_CUSTOMER_INFO as needed, and FINAL_SUMMARY for review. Explicit complete orders go straight to processing. The existing dine-in default remains. Cash and UPI are settled offline. A submitted order does not establish payment. A missing field opens the existing details form. After a material change, the updated bill requires approval.
4. priceCart reloads the live menu, checks item and option IDs, and applies current variant prices and add-on overrides. Delivery uses the existing zone service. Quotes bind the session, cart, priced lines, customer details, destination, delivery charge and total for ten minutes. The order service recomputes the final amount. The browser also compares its local selection snapshot to the one attached to the last question.
5. createOrder is the shared implementation of the existing orders POST. The public HTTP body cannot set the internal checkout identity. A UUID derived from the random session and cart IDs uses the existing Order.id primary key to serialize competing inserts. The human-facing orderNumber still comes from the original order service. Server replays read the persisted number, amount, status and items. A duplicate cannot trigger another successful insert, admin notification or counter increment. A fresh cart gets a fresh identity even for the same products.
6. While waiting, the UI shows processing. A verified database result transitions to ORDER_SUBMITTED and makes Track order available. Failures preserve the cart and expose Retry. The dry-run and evaluation paths show a labeled preview with no receipt or cart clear. Dry-run is the default unless MASCOT_DRY_RUN is exactly false. The existing standalone storefront orders POST retains its wire format. The new idempotency guarantee covers mascot checkouts.

### Memory and privacy

The validated sessionStorage record contains messages with timestamps and turn IDs, summary snapshots, recommendation labels, errors, receipt links, selected product IDs, pending action, preferences, last cart identity and checkout details. Only the most recent 12 messages and bounded structured hints reach Gemini. Remembered preferences enter the user role. Details and product references are checked against the menu. If several choices match, the bot asks which one. The menu itself continues to render the existing product cards.

A 90-second pause preserves history. One hour of inactivity expires it. New conversation asks before clearing the conversation, cart and location. Cart and location now use tab session storage. Old origin-wide localStorage carts, names and GPS data are not imported into a new session. Closing the tab can end the session. There is no central transcript API or transcript database. Anyone with access to the same unlocked tab can see its active conversation. Use New conversation when handing a device to another person.

### File inventory and functions

| Files | Change |
| --- | --- |
| lib/mascot/checkout.ts, lib/mascot/references.ts | New checkoutIntent, checkoutTurn, priceCart, readReceipt, referencedItems and resolveReference functions |
| lib/services/createOrder.ts, app/api/orders/route.ts | Extracted the shared creation service, added internal total and primary-key checks, customer upsert and recovery on ambiguous writes |
| app/api/mascot/chat/route.ts | POST dispatches structured checkout, review, contextual references and receipt responses |
| lib/mascot/stateMachine.ts, toolValidator.ts, guards.ts in the same directory | Removed premature submission and token consumption from the production transition and tool validators. Prune stale records even at low traffic |
| lib/mascot/systemPrompt.ts, geminiClient.ts, schemas.ts and types/mascot.ts | Model instructions, runtime tool restriction, bounded memory, journey and receipt contracts |
| lib/mascot-bridge/chatTurn.ts | New sendTurn owns request identity, request data, result validation, final message and error handling |
| lib/mascot-bridge/useMascotSession.ts, useMascotStore.ts and MascotActionBridge.ts | Session hydration, expiry, reset, voice and text submission, delivery synchronization and removal of independent browser order creation |
| store/cart.ts, store/location.ts | Per-tab selections, stable cart identity, immutable quantity merge, and no synthetic GPS after denial |
| components/mascot/MascotWidget.tsx, MascotOverlay.tsx, MascotCaptions.tsx, MascotSummaryCard.tsx and MascotMicControls.tsx | Scrollable message log, reset and retry, order tracking, submission lock and consistent billing |
| lib/services/customerService.ts | Removed customer identifiers from stats logging |
| scripts/mascot-eval/phase1.integration.ts and phase1.browser.mjs | New Node assertions against the Next handlers, PostgreSQL and a built storefront in headless Chrome |
| PHASE1.md | Investigation, verification evidence, limitations and manual QA instructions |

No schema change or migration is required. No package manifest or lockfile was changed.

## D. Verification

All database writes used a disposable, password-protected PostgreSQL 18 instance on loopback, with synthetic menu data. Mail was restricted to loopback. The browser test launches the production build on loopback, blocks off-origin requests and voice synthesis, and simulates specific HTTP failures. Order creation, pricing, database constraints and replay reads execute for real in this test environment.

| ID | Scenario | Expected | Observed | Status |
| --- | --- | --- | --- | --- |
| TC-001 | Explicit confirmation | One order and real receipt | Handler returned the persisted number, ₹133 and PENDING for the test cart. Direct confirmation and the summary button both passed in Chrome | PASS |
| TC-002 | Post-confirmation response | No second bill question | Receipt had no question and needsConfirmation was false | PASS |
| TC-003 | English | Recognize direct and contextual commands | Yes, Confirm, Yes confirm it, Place my order, Confirm my order, Proceed with checkout, Go ahead and Okay matched | PASS |
| TC-004 | Hindi and Hinglish | Recognize valid commands | Five requested Hinglish forms, button phrase and Devanagari assent and order command matched | PASS |
| TC-005 | Repeat | Same receipt | Repeated English and Hinglish submissions returned the original receipt | PASS |
| TC-006 | Concurrency | At most one insert | Five simultaneous POSTs yielded one order and one product counter increment | PASS |
| TC-007 | Empty cart | Block checkout | Empty-cart response, no receipt | PASS |
| TC-008 | Write failure | No success, preserve cart | Read-only PostgreSQL caused ORDER_FAILED and 503 with unchanged count. Browser also preserved the cart on injected 503 | PASS |
| TC-009 | Unrelated Yes | No checkout | Context tests ignored short replies for other actions, rejected edits and negations, and blocked duplicate model submissions | PASS |
| TC-010 | Changed cart | Reject prior approval | Quantity and name edits required new review. Incorrect client price was corrected and unavailable ID blocked | PASS |
| TC-011 | Lost response | Retry the same order | Chrome refreshed during a held response after commit. Retry recovered that order | PASS |
| TC-012 | Required details | Retain business rules | Pickup requested phone. Delivery with phone requested address and GPS. Dine-in succeeded without phone. Evaluation mode made no write | PASS |
| TC-013 | User messages | Remain visible | Chrome retained prior menu and selection requests after later sends | PASS |
| TC-014 | Assistant messages | Remain in order | Recommendation and selection exchange persisted in the same DOM sequence | PASS |
| TC-015 | Re-render and reopen | No replacement | Before and after message arrays matched across widget close and reopen | PASS |
| TC-016 | Refresh | Restore valid session | Prior text and confirmation button returned after reload | PASS |
| TC-017 | Follow-up product | Select correctly or clarify | Two choices elicited clarification. Pehle wala and Isko add kar do resolved the correct database ID | PASS |
| TC-018 | Pending checkout | Continue after refresh | Chrome recovered the summary. A cleared server machine also accepted the bound updated quote once | PASS |
| TC-019 | Separate sessions | Isolate receipts | A different session using the same previous cart UUID got no receipt. An independent Chrome tab in the same profile had an empty cart and no prior messages | PASS |
| TC-020 | New conversation | Clear personal and operational context | Reset removed the receipt and conversation. Show my cart reported empty | PASS |
| TC-021 | Message retry | Avoid duplicates | One Yes message after failure, interrupted response, refresh and retry | PASS |
| TC-022 | Streaming text | Persist the completed reply once | Chat has no streaming text transport. The equivalent interrupted JSON response and retry path passed under TC-021. Audio chunks are separate | NOT EXECUTED |
| TC-023 | Long context | Keep operational references beyond model window | With 12 unrelated recent messages the item could still be added and removed by reference. Chrome also restored over 12 messages and three receipt bubbles | PASS |
| TC-024 | Expired or malformed | Reject or start clean | Invalid journey session ID returned 400. Chrome discarded an hour-old session on reload | PASS |

### Regression results

* All 21 existing test files in scripts/mascot-eval/__tests__ exited successfully both before and after the work. The final contract audit passed all eight checks. The fault-injection suite passed 9/9.
* The database integration test checked a variant, two add-ons per unit, a price override and two units. Stored GST was ₹22.55 and the final rounded payable was ₹474. Menu navigation, item selection and checkout were also exercised through Chrome.
* TypeScript with --noEmit passed. npm run build passed, including Prisma generation, Next.js compilation and 17 static pages.
* npm run lint failed with 56 errors and 23 warnings across the repository. Before changes there were 58 errors and 29 warnings. ESLint on all changed and new source files exited successfully, with only the existing unused _request warning on GET in app/api/orders/route.ts. Unrelated lint debt was left in place.

## E. Manual verification

Use an isolated development or staging database with test menu items and all POS, mail and payment integrations disconnected. The browser automation above used a disposable cluster that is stopped after each run. Do not point these checks at the cafe database. Start the configured test storefront with npm run dev and open [the local storefront](http://localhost:3000/). Use the floating Pizzo Bot button on the home or menu page, then Type instead of speaking. Use the storefront widget for these checks. The separate agent-test page simulates a different cart.

### Direct order

1. First use the default preview mode. Send **Pizza dikhao**. The menu should open with available choices. Send **Pehle wala dikhao**, then **Isko add kar do**. If customization opens, select one available size in the menu and add the item once. If the product has no options, the bot adds it directly.
2. Send **Show my cart**. Expect one item, current price and a checkout question. Check that the intended order type is selected. The widget starts with dine-in.
3. Send **Yes, confirm and place my order.** In preview mode expect **[DRY RUN]**, a total, and explicit notice that no order was placed. The cart stays available. There should be no invented number.
4. To verify a real write, use only the disconnected test database with MASCOT_DRY_RUN=false. Restart the local server after changing configuration. Start a new conversation with the circular arrow, approve the reset, and add a test product again. After the checkout question send **Yes, confirm and place my order.** Expect **Order placed #… · ₹… · PENDING** with the actual stored number, amount and current status. There should be no second confirmation request. Check that the cart clears after the receipt and Track order opens the matching status page.
5. Send **Haan, order kar do** and then **What did I order?** Expect the same receipt and exactly one row for the test purchase in the isolated database. Repeat on a fresh cart using **Order summary dikhao**, then **Theek hai, kar do** or the Confirm & Send to Kitchen button.
6. For a stale confirmation, add two different items, request **Order summary dikhao**, remove one via the summary and send **Yes**. Expect a revised bill and no write until that revision is approved.
7. With an item in a fresh cart send **Pickup**, then **Place my order** without a phone. Expect a request for a valid mobile number. Switch to Delivery in the form. Without an address and valid GPS the order must remain blocked. If the bot asks about an option such as extra cheese, **Yes** must never submit the cart.

### Transcript and recovery

1. In a fresh conversation send **Pizza dikhao**. With multiple suggestions, send **Add it to my cart**. Expect a question identifying the choice. Send **Pehle wala dikhao**, **Show me its details**, then **Isko add kar do**. Check the same name or customization prompt throughout.
2. Scroll back. Both speakers, recommendation text, and timestamps should remain visible. Close and reopen the widget, navigate between home and menu, then refresh the same tab. Reopen the widget and compare the message order and cart.
3. Send **Order summary dikhao** and refresh again. The pending summary should remain available. In preview mode send **Yes**. Expect a single preview. In the isolated write-enabled environment expect a single persisted order.
4. In browser developer tools select Offline before sending **Show my cart**. Expect an error and Retry. Restore the connection and press Retry. The original user bubble should occur once alongside its response.
5. Open an independent browser window or profile and navigate to the same site. The previous transcript and cart must be absent. In the original tab use New conversation and accept the clear prompt. Confirm a clean greeting and empty cart. A pause after 90 seconds should keep the history. After one hour idle, reopening must start clean.

### Automated rerun notes

The new scripts follow the existing tsx and Node assert convention. Install tsx and playwright-core as QA tools and provide Chrome. The browser test uses the built Next app. Use a disposable PostgreSQL database on 127.0.0.1 port 55489 with user qa, schema public and both database URLs set to the same isolated instance. Initialize a fresh database from prisma/schema.prisma. Set SMTP_HOST to 127.0.0.1 with an unused local port, disable all live integrations, and set MASCOT_DRY_RUN=false only for the isolated tests. The integration script creates synthetic fixtures and makes its own pool read-only for the last negative case. It exits before the browser script runs.

~~~text
npx tsx scripts/mascot-eval/phase1.integration.ts
npm run build
node scripts/mascot-eval/phase1.browser.mjs
~~~

## F. Readiness

| Area | Assessment |
| --- | --- |
| BUG-001 | **FIXED** in the tested storefront paths. Explicit approval, the button, a real rejected write, five concurrent submissions and lost-response recovery were verified. |
| BUG-002 | **FIXED** for the tested same-tab session. Chrome verified navigation, reopening, long history, refresh, reset, expiration and isolation. |
| Requested cases | 23 PASS, 0 FAIL and 1 NOT EXECUTED. TC-022 is inapplicable to the JSON transport. |
| Build and type checking | PASS |
| Lint | Repository FAIL on pre-existing issues. Changed-file check PASS with one existing warning. |
| Manual QA | **Ready** in an isolated environment. Production sign-off is outside this phase. |

### Limits and outstanding verification

* No live Gemini, Sarvam speech, real device GPS, POS or payment calls were made. Provider-dependent scenario evaluations and live voice checks remain unverified. These need a separately configured test environment and test credentials. The deterministic flows were tested through HTTP and Chrome. Existing provider fault tests use injected responses.
* Conversation continuity is scoped to the same tab and origin, subject to browser storage availability. A duplicated tab can start with a browser-made copy of sessionStorage. The existing 25-turn guard and IP limits still apply. In-memory server guards are process-local. Durable order deduplication uses PostgreSQL.
* The session storage change deliberately trades cross-tab and cross-restart cart and saved-name reuse for separate customer journeys. Older localStorage records are left untouched. There is no new customer account or shared history endpoint.
* This phase did not change the standalone checkout API's public idempotency behavior or audit access control on unrelated existing order-management endpoints. No production environment was modified. Work stops at Phase 1 pending manual results and explicit approval.
