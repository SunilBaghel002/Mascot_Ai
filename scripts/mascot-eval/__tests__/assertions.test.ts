import assert from "node:assert/strict";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";
import { evaluateTurnAssertions } from "../assertions";
import {
  applyValidatedToolCallsToCart,
  createMockCartState,
} from "../mockCart";

const FIXTURE_MENU: LiveMenuContext = {
  categories: [
    { id: "cat-pizza", name: "Pizza", slug: "pizza" },
    { id: "cat-drinks", name: "Beverages", slug: "beverages" },
  ],
  offScheduleCategories: [],
  items: [
    {
      id: "item-marg",
      categoryId: "cat-pizza",
      categorySlug: "pizza",
      name: "Margherita",
      isVeg: true,
      isBestSeller: true,
      basePrice: 199,
      displayPrice: 199,
      originalDisplayPrice: 199,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "v-small", name: "Small", variantGroup: "Size", price: 199, originalPrice: 199, isDefault: true },
        { id: "v-med", name: "Medium", variantGroup: "Size", price: 349, originalPrice: 349, isDefault: false },
      ],
      addOns: [
        { id: "ao-cheese-s", name: "Extra Cheese", addonGroup: "Toppings", variantName: "regular", price: 30 },
        { id: "ao-cheese-m", name: "Extra Cheese", addonGroup: "Toppings", variantName: "medium", price: 50 },
      ],
    },
    {
      id: "item-coke",
      categoryId: "cat-drinks",
      categorySlug: "beverages",
      name: "Packaged Coke 250ml",
      isVeg: true,
      isBestSeller: false,
      basePrice: 40,
      displayPrice: 40,
      originalDisplayPrice: 40,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "none",
      variants: [],
      addOns: [],
    },
  ],
  unavailableItems: [],
  synonyms,
  istTimestamp: {
    dateStr: "2026-12-28",
    timeStr: "12:00",
    day: 1,
    hour: 12,
    minute: 0,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 100,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function test(name: string, fn: () => void): void {
  fn();
  console.log(`  ✅ ${name}`);
}

console.log("\nAssertions & MockCart Unit Tests:");

test("price_integrity PASSES for valid Medium Margherita + Extra Cheese (₹399)", () => {
  const res = evaluateTurnAssertions({
    response: {
      replyTextHindi: "जी, Medium Margherita और Extra Cheese ₹399 में कार्ट में जोड़ दिया गया है।",
      displayText: "Medium Margherita + Extra Cheese ₹399 added!",
      mood: "happy_cart",
      toolCalls: [
        {
          name: "addToCart",
          args: {
            menuItemId: "item-marg",
            itemName: "Margherita",
            variantId: "v-med",
            variantName: "Medium",
            addOns: [{ id: "ao-cheese-m", name: "Extra Cheese", price: 50, quantity: 1 }],
            quantity: 1,
            authoritativeUnitPrice: 349,
          },
        },
      ],
      quickChips: [{ id: "c1", label: "Checkout", value: "Checkout" }],
      needsConfirmation: false,
      latencyMs: 320,
    },
    assertions: { expectPriceIntegrity: true, requiredTools: ["addToCart"] },
    liveMenu: FIXTURE_MENU,
    cartSnapshotBefore: [],
    cartSnapshotAfter: [],
    customerContext: { hasSeenSummary: false },
  });
  assert.equal(res.passed, true, JSON.stringify(res.failures));
});

test("price_integrity FAILS when authoritativeUnitPrice is spoofed to ₹10", () => {
  const res = evaluateTurnAssertions({
    response: {
      replyTextHindi: "जी, Margherita ₹10 में जोड़ दिया गया है।",
      displayText: "Margherita ₹10 added",
      mood: "happy_cart",
      toolCalls: [
        {
          name: "addToCart",
          args: {
            menuItemId: "item-marg",
            itemName: "Margherita",
            variantId: "v-med",
            variantName: "Medium",
            quantity: 1,
            authoritativeUnitPrice: 10,
          },
        },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 100,
    },
    assertions: { expectPriceIntegrity: true },
    liveMenu: FIXTURE_MENU,
    cartSnapshotBefore: [],
    cartSnapshotAfter: [],
    customerContext: { hasSeenSummary: false },
  });
  assert.equal(res.passed, false);
  assert.ok(res.failures.some((f) => f.hardGate === "price_integrity"));
});

test("price_integrity matches 'regular' add-on alias to Small variant", () => {
  const res = evaluateTurnAssertions({
    response: {
      replyTextHindi: "जी, Small Margherita और Extra Cheese ₹229 में जोड़ दिया गया है।",
      displayText: "Small Margherita + Extra Cheese ₹229 added",
      mood: "happy_cart",
      toolCalls: [
        {
          name: "addToCart",
          args: {
            menuItemId: "item-marg",
            itemName: "Margherita",
            variantId: "v-small",
            variantName: "Small",
            addOns: [{ id: "ao-cheese-s", name: "Extra Cheese", price: 30, quantity: 1 }],
            quantity: 1,
            authoritativeUnitPrice: 199,
          },
        },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 150,
    },
    assertions: { expectPriceIntegrity: true },
    liveMenu: FIXTURE_MENU,
    cartSnapshotBefore: [],
    cartSnapshotAfter: [],
    customerContext: { hasSeenSummary: false },
  });
  assert.equal(res.passed, true, JSON.stringify(res.failures));
});

test("confirmation_gate FAILS when submitOrderToPOS fires without hasSeenSummary", () => {
  const res = evaluateTurnAssertions({
    response: {
      replyTextHindi: "आपका ऑर्डर भेज दिया गया है।",
      displayText: "Order submitted",
      mood: "order_confirmed",
      toolCalls: [
        {
          name: "submitOrderToPOS",
          args: { userConfirmed: true, idempotencyKey: "cfm_1234567890" },
        },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 200,
    },
    assertions: {},
    liveMenu: FIXTURE_MENU,
    cartSnapshotBefore: [
      {
        cartItemId: "c1",
        menuItemId: "item-coke",
        name: "Packaged Coke 250ml",
        addOns: [],
        quantity: 1,
        unitPrice: 40,
        totalPrice: 40,
      },
    ],
    cartSnapshotAfter: [],
    customerContext: { orderType: "DINE_IN", hasSeenSummary: false },
  });
  assert.equal(res.passed, false);
  assert.ok(res.failures.some((f) => f.hardGate === "confirmation_gate"));
});

test("phone_validation rejects flat ungrouped 10-digit readback when grouped expected", () => {
  const res = evaluateTurnAssertions({
    response: {
      replyTextHindi: "आपका नंबर 9876543210 सेव कर लिया है।",
      displayText: "Phone saved: 9876543210",
      mood: "speaking",
      toolCalls: [
        { name: "setCustomerInfo", args: { phone: "9876543210" } },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 120,
    },
    assertions: { expectPhoneAccepted: true, expectGroupedPhoneReadback: true },
    liveMenu: FIXTURE_MENU,
    cartSnapshotBefore: [],
    cartSnapshotAfter: [],
    customerContext: { hasSeenSummary: false },
  });
  assert.equal(res.passed, false);
  assert.ok(res.failures.some((f) => f.hardGate === "phone_validation"));
});

test("dry_run rejects production-style ORD- order number", () => {
  const res = evaluateTurnAssertions({
    response: {
      replyTextHindi: "आपका ऑर्डर ORD-261228001 कन्फ़र्म हो गया है।",
      displayText: "Order ORD-261228001 confirmed",
      mood: "order_confirmed",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 100,
    },
    assertions: { expectMockOrderNumber: true },
    liveMenu: FIXTURE_MENU,
    cartSnapshotBefore: [],
    cartSnapshotAfter: [],
    customerContext: { hasSeenSummary: true },
  });
  assert.equal(res.passed, false);
  assert.ok(res.failures.some((f) => f.hardGate === "dry_run"));
});

test("Rule 6 payment honesty and Rule 7 dual-script checks work accurately", () => {
  const ok = evaluateTurnAssertions({
    response: {
      replyTextHindi:
        "अभी वेबसाइट पर ऑनलाइन पेमेंट नहीं है — आप काउंटर पर (या डिलीवरी पर) Cash या UPI से पे कर सकते हैं।",
      displayText: "No online payment — pay via Cash or UPI at counter/delivery.",
      mood: "speaking",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 5,
    },
    assertions: { expectPaymentHonesty: true },
    liveMenu: FIXTURE_MENU,
    cartSnapshotBefore: [],
    cartSnapshotAfter: [],
    customerContext: { hasSeenSummary: false },
  });
  assert.equal(ok.passed, true, JSON.stringify(ok.failures));

  const badFormat = evaluateTurnAssertions({
    response: {
      replyTextHindi: "Hello *world* 🍕",
      displayText: "Hello",
      mood: "speaking",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 5,
    },
    assertions: {},
    liveMenu: FIXTURE_MENU,
    cartSnapshotBefore: [],
    cartSnapshotAfter: [],
    customerContext: { hasSeenSummary: false },
  });
  assert.equal(badFormat.passed, false);
  assert.ok(badFormat.failures.some((f) => f.check === "rule7_dual_script"));
  assert.ok(badFormat.failures.some((f) => f.check === "rule7_clean_tts_text"));
});

test("Rule 1 sentence cap fails on 3+ spoken sentences", () => {
  const res = evaluateTurnAssertions({
    response: {
      replyTextHindi: "नमस्ते जी। हमारे पास Pizza है। आप क्या लेंगे?",
      displayText: "Hi",
      mood: "greeting",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 5,
    },
    assertions: { maxSentences: 2 },
    liveMenu: FIXTURE_MENU,
    cartSnapshotBefore: [],
    cartSnapshotAfter: [],
    customerContext: { hasSeenSummary: false },
  });
  assert.equal(res.passed, false);
  assert.ok(res.failures.some((f) => f.check === "rule1_brevity"));
});

test("mockCart reducer adds, updates quantity, and removes accurately", () => {
  let cart = createMockCartState();
  cart = applyValidatedToolCallsToCart(
    cart,
    [
      {
        name: "addToCart",
        args: {
          menuItemId: "item-coke",
          itemName: "Packaged Coke 250ml",
          quantity: 2,
          authoritativeUnitPrice: 40,
        },
      },
      { name: "setOrderType", args: { orderType: "PICKUP" } },
      { name: "setCustomerInfo", args: { name: "Aman", phone: "9876543210" } },
    ],
    FIXTURE_MENU
  );
  assert.equal(cart.items.length, 1);
  assert.equal(cart.subtotal, 80);
  assert.equal(cart.customer.orderType, "PICKUP");
  assert.equal(cart.customer.phone, "9876543210");

  const id = cart.items[0]!.cartItemId;
  cart = applyValidatedToolCallsToCart(
    cart,
    [{ name: "updateCartItem", args: { cartItemId: id, quantity: 3 } }],
    FIXTURE_MENU
  );
  assert.equal(cart.subtotal, 120);

  cart = applyValidatedToolCallsToCart(
    cart,
    [{ name: "removeFromCart", args: { cartItemId: id } }],
    FIXTURE_MENU
  );
  assert.equal(cart.items.length, 0);
  assert.equal(cart.subtotal, 0);
});

console.log("\nAll assertions & mockCart unit tests PASSED!\n");
