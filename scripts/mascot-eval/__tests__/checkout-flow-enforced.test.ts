import assert from "node:assert/strict";
import {
  createInitialCheckoutFlow,
  enforceHardCheckoutGate,
  evaluateDeterministicCheckout,
} from "@/lib/mascot/checkoutFlow";
import { isNaturalOrderConfirmation } from "@/lib/mascot/normalizer";

const sampleCart = [
  {
    cartItemId: "ci-1",
    menuItemId: "p-1",
    name: "Punjabi Paneer Masala Pizza With Coke",
    variantId: "v-l",
    variantName: "Large",
    addOns: [],
    quantity: 1,
    unitPrice: 710,
    totalPrice: 710,
  },
];

function main() {
  console.log("\nDeterministic Checkout Flow Enforcement Suite:");

  // ── 1. DELIVERY BRANCH (store default orderType="DELIVERY" MUST BE IGNORED!) ──
  let flow = createInitialCheckoutFlow();
  const d1 = evaluateDeterministicCheckout({
    transcript: "checkout karo",
    checkoutFlow: flow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  assert.ok(d1.intercepted);
  assert.equal(d1.state, "CHECKOUT_TYPE");
  assert.equal(d1.toolCalls.some((t) => t.name === "showOrderSummary"), false, "showOrderSummary MUST be blocked!");
  assert.deepEqual(d1.quickChips.map((c) => c.label), ["Dine-In", "Self Pickup", "Delivery"]);
  flow = d1.checkoutFlow;

  // User picks Delivery without GPS -> asks GPS
  const d2 = evaluateDeterministicCheckout({
    transcript: "Delivery",
    checkoutFlow: flow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  assert.equal(d2.state, "COLLECT_CUSTOMER_INFO");
  assert.equal(d2.toolCalls.some((t) => t.name === "requestDeliveryLocation"), true);
  assert.equal(d2.toolCalls.some((t) => t.name === "showOrderSummary"), false);
  flow = d2.checkoutFlow;

  // Now GPS + Name + Phone present, payment still NOT chosen -> MUST ask COD vs UPI on Delivery!
  const d3 = evaluateDeterministicCheckout({
    transcript: "Mera naam Rahul hai, 9876543210",
    checkoutFlow: flow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: {
      name: "Rahul",
      phone: "9876543210",
      deliveryAddress: "Sector 15, Faridabad",
      hasDeliveryGps: true,
    },
  })!;
  assert.equal(d3.state, "COLLECT_CUSTOMER_INFO");
  assert.equal(d3.toolCalls.some((t) => t.name === "showOrderSummary"), false, "MUST NOT show summary before payment!");
  assert.deepEqual(d3.quickChips.map((c) => c.label), ["Cash on Delivery", "UPI on Delivery"]);
  flow = d3.checkoutFlow;

  // User picks UPI on Delivery -> NOW emits FINAL_SUMMARY!
  const d4 = evaluateDeterministicCheckout({
    transcript: "UPI on Delivery",
    checkoutFlow: flow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: {
      name: "Rahul",
      phone: "9876543210",
      deliveryAddress: "Sector 15, Faridabad",
      hasDeliveryGps: true,
    },
  })!;
  assert.equal(d4.state, "FINAL_SUMMARY");
  assert.equal(d4.checkoutFlow.paymentMethod, "UPI_ON_DELIVERY");
  assert.equal(d4.needsConfirmation, true);
  assert.equal(d4.toolCalls.some((t) => t.name === "showOrderSummary"), true);
  assert.equal(isNaturalOrderConfirmation("haan confirm kar do"), true);
  console.log("  ✅ DELIVERY branch PASS — Order Type -> GPS -> Name/Phone -> COD/UPI -> FINAL_SUMMARY");

  // ── 2. DINE_IN BRANCH (no COD/UPI question!) ──
  let diFlow = createInitialCheckoutFlow();
  const di1 = evaluateDeterministicCheckout({
    transcript: "checkout",
    checkoutFlow: diFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  diFlow = di1.checkoutFlow;
  const di2 = evaluateDeterministicCheckout({
    transcript: "Dine-In",
    checkoutFlow: diFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  assert.equal(di2.checkoutFlow.paymentMethod, "COUNTER_CASH_OR_UPI");
  assert.equal(di2.checkoutFlow.paymentMethodConfirmed, true);
  assert.ok(
    di2.replyTextHindi.includes("काउंटर पर") && di2.replyTextHindi.length <= 95,
    `Expected ultra-short Dine-In counter payment line, got: ${di2.replyTextHindi}`
  );
  const di3 = evaluateDeterministicCheckout({
    transcript: "Mera naam Aman hai",
    checkoutFlow: di2.checkoutFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { name: "Aman", hasDeliveryGps: false },
  })!;
  assert.equal(di3.state, "FINAL_SUMMARY");
  assert.equal(di3.checkoutFlow.orderType, "DINE_IN");
  console.log("  ✅ DINE_IN branch PASS — Auto COUNTER_CASH_OR_UPI -> Name (phone optional) -> FINAL_SUMMARY");

  // ── 3. PICKUP BRANCH (Name + Phone -> Counter vs Advance UPI/Number -> FINAL_SUMMARY) ──
  let pkFlow = createInitialCheckoutFlow();
  const pk1 = evaluateDeterministicCheckout({
    transcript: "checkout",
    checkoutFlow: pkFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  pkFlow = pk1.checkoutFlow;
  const pk2 = evaluateDeterministicCheckout({
    transcript: "Self Pickup",
    checkoutFlow: pkFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { name: "Priya", phone: "9876543210", hasDeliveryGps: false },
  })!;
  assert.equal(pk2.state, "COLLECT_CUSTOMER_INFO");
  assert.deepEqual(pk2.quickChips.map((c) => c.label), ["Counter Par Pickup Ke Time", "Abhi Number/UPI Par"]);
  assert.equal(pk2.toolCalls.some((t) => t.name === "showOrderSummary"), false);
  const pk3 = evaluateDeterministicCheckout({
    transcript: "Counter par",
    checkoutFlow: pk2.checkoutFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { name: "Priya", phone: "9876543210", hasDeliveryGps: false },
  })!;
  assert.equal(pk3.state, "FINAL_SUMMARY");
  assert.equal(pk3.checkoutFlow.paymentMethod, "PICKUP_PAY_AT_COUNTER");
  console.log("  ✅ PICKUP branch PASS — Order Type -> Phone -> Counter/Advance UPI -> FINAL_SUMMARY");

  // ── 4. HARD SERVER GATE (blocks Gemini hallucinating showOrderSummary before confirmation!) ──
  const blocked = enforceHardCheckoutGate({
    toolCalls: [
      { name: "showOrderSummary", args: {} },
      { name: "requestOrderConfirmation", args: { summaryReadBack: true } },
    ],
    checkoutFlow: createInitialCheckoutFlow(),
    cartSnapshot: sampleCart,
    customizationQueue: [],
  });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.toolCalls.length, 0);
  console.log("  ✅ Hard server gate PASS — Hallucinated showOrderSummary stripped when unconfirmed");

  console.log("\nALL DETERMINISTIC CHECKOUT FLOW TESTS PASSED!\n");
}

main();
process.exit(0);
