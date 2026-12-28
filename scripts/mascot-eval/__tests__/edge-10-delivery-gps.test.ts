import assert from "node:assert/strict";
import {
  computeCartHash,
  issueConfirmationToken,
} from "@/lib/mascot/guards";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import { evaluateStateTransition } from "@/lib/mascot/stateMachine";
import synonyms from "@/lib/mascot/synonyms.json";
import {
  hasValidCoordinates,
  validateAndSanitizeToolCalls,
} from "@/lib/mascot/validators";
import type { MascotCartItemSnapshot } from "@/types/mascot";

const EMPTY_MENU: LiveMenuContext = {
  categories: [{ id: "c-p", name: "Pizza", slug: "pizza" }],
  offScheduleCategories: [],
  items: [],
  unavailableItems: [],
  synonyms,
  istTimestamp: {
    dateStr: "2026-12-28",
    timeStr: "16:30",
    day: 1,
    hour: 16,
    minute: 30,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 0,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const SAMPLE_CART: MascotCartItemSnapshot[] = [
  {
    cartItemId: "c1",
    menuItemId: "m1",
    name: "Margherita",
    addOns: [],
    quantity: 1,
    unitPrice: 349,
    totalPrice: 349,
  },
];

function main(): void {
  console.log("\nEdge Case #10 — Delivery Order Missing GPS Gate Tests:");

  // 1. hasValidCoordinates unit checks
  assert.equal(hasValidCoordinates({ lat: 28.33545, lng: 77.34955 }), true);
  assert.equal(hasValidCoordinates({ lat: NaN, lng: 77.34955 }), false);
  assert.equal(hasValidCoordinates({ lat: null, lng: null }), false);
  assert.equal(hasValidCoordinates({ lat: 0, lng: 0 }), false);
  assert.equal(hasValidCoordinates({ lat: 95, lng: 77.3 }), false);
  assert.equal(hasValidCoordinates({ lat: 28.3, lng: 185 }), false);
  assert.equal(hasValidCoordinates(undefined), false);
  console.log("  ✅ hasValidCoordinates checks bounds, finiteness, null, and (0,0) placeholder");

  // (a) DELIVERY with name + phone + address text, NO coordinates -> DELIVERY_GPS_MISSING + 3 chips
  const resNoGps = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "submitOrderToPOS", args: { userConfirmed: true, idempotencyKey: "cfm_no_gps_123" } },
    ],
    liveMenu: EMPTY_MENU,
    cartSnapshot: SAMPLE_CART,
    sessionState: {
      sessionId: "e10-a",
      orderType: "DELIVERY",
      phone: "9876543210",
      deliveryAddress: "Sector 15, Faridabad",
      hasDeliveryGps: false,
      hasSeenSummary: true,
    },
    transcript: "Haan confirm kar do",
  });
  assert.equal(resNoGps.validatedToolCalls.length, 0);
  assert.ok(resNoGps.validationErrors.includes("DELIVERY_GPS_MISSING"));
  assert.deepEqual(
    resNoGps.quickChipsOverride?.map((c) => c.label),
    ["Detect My Location", "Self Pickup", "Dine-In"]
  );
  console.log("  ✅ (a) DELIVERY without GPS blocked (DELIVERY_GPS_MISSING) + exact 3 fallback chips");

  // (b) DELIVERY with NaN / null / (0,0) coordinates -> blocked
  for (const bad of [
    { lat: NaN, lng: 77.3 },
    { lat: undefined, lng: undefined },
    { lat: 0, lng: 0 },
  ]) {
    const resBad = validateAndSanitizeToolCalls({
      rawToolCalls: [
        { name: "submitOrderToPOS", args: { userConfirmed: true, idempotencyKey: "cfm_bad_gps_123" } },
      ],
      liveMenu: EMPTY_MENU,
      cartSnapshot: SAMPLE_CART,
      sessionState: {
        sessionId: "e10-b",
        orderType: "DELIVERY",
        phone: "9876543210",
        deliveryAddress: "Sector 15, Faridabad",
        hasDeliveryGps: true,
        deliveryLat: bad.lat,
        deliveryLng: bad.lng,
        hasSeenSummary: true,
      },
      transcript: "Haan confirm kar do",
    });
    assert.equal(resBad.validatedToolCalls.length, 0);
    assert.ok(resBad.validationErrors.includes("DELIVERY_GPS_MISSING"));
  }
  console.log("  ✅ (b) DELIVERY with NaN / undefined / (0,0) coordinates blocked");

  // (c) DELIVERY with valid { lat, lng } + address + phone + summary + confirm -> allowed (dry-run mock order)
  const sidC = `e10-c-${Date.now()}`;
  const tokC = issueConfirmationToken(sidC, computeCartHash(SAMPLE_CART));
  const resOk = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "submitOrderToPOS", args: { userConfirmed: true, idempotencyKey: tokC } },
    ],
    liveMenu: EMPTY_MENU,
    cartSnapshot: SAMPLE_CART,
    sessionState: {
      sessionId: sidC,
      orderType: "DELIVERY",
      phone: "9876543210",
      deliveryAddress: "Sector 15, Faridabad",
      hasDeliveryGps: true,
      deliveryLat: 28.33545,
      deliveryLng: 77.34955,
      hasSeenSummary: true,
      confirmationToken: tokC,
    },
    transcript: "Haan confirm kar do",
  });
  assert.equal(resOk.rejectedToolCalls.length, 0);
  assert.equal(resOk.validationErrors.length, 0);
  assert.equal(resOk.suggestedMood, "order_confirmed");
  assert.match(resOk.dryRunOrderNumber ?? "", /^TEST-\d{6}\d{3}$/);
  console.log(`  ✅ (c) Valid DELIVERY passes gate -> dry-run order ${resOk.dryRunOrderNumber}`);

  // (d) State machine blocks DELIVERY without GPS in COLLECT_CUSTOMER_INFO & switching to PICKUP drops GPS requirement
  const smBlock = evaluateStateTransition({
    previousState: "COLLECT_CUSTOMER_INFO",
    previousHasSeenSummary: false,
    request: {
      sessionId: "e10-d1",
      transcript: "Checkout kar do",
      history: [],
      cartSnapshot: SAMPLE_CART,
      customerContext: {
        name: "Aman",
        phone: "9876543210",
        orderType: "DELIVERY",
        deliveryAddress: "Sector 15, Faridabad",
        hasDeliveryGps: false,
        currentPage: "/menu",
        hasSeenSummary: false,
      },
    },
    response: {
      replyTextHindi: "बिल देख लीजिए।",
      displayText: "Bill ready.",
      mood: "speaking",
      toolCalls: [{ name: "showOrderSummary", args: {} }],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 25,
    },
    menuContext: EMPTY_MENU,
  });
  assert.equal(smBlock.nextState, "COLLECT_CUSTOMER_INFO");
  assert.equal(smBlock.blockReason, "DELIVERY_GPS_MISSING");
  assert.equal(smBlock.hasSeenSummary, false);
  assert.ok(smBlock.response.toolCalls.some((t) => t.name === "requestDeliveryLocation"));
  assert.deepEqual(
    smBlock.response.quickChips.map((c) => c.label),
    ["Detect My Location", "Self Pickup", "Dine-In"]
  );

  const smSwitch = evaluateStateTransition({
    previousState: "COLLECT_CUSTOMER_INFO",
    previousHasSeenSummary: false,
    request: {
      sessionId: "e10-d2",
      transcript: "Self pickup kar do",
      history: [],
      cartSnapshot: SAMPLE_CART,
      customerContext: {
        name: "Aman",
        phone: "9876543210",
        orderType: "DELIVERY",
        hasDeliveryGps: false,
        currentPage: "/menu",
        hasSeenSummary: false,
      },
    },
    response: {
      replyTextHindi: "जी, Self Pickup सेट कर दिया है।",
      displayText: "Pickup set.",
      mood: "speaking",
      toolCalls: [
        { name: "setOrderType", args: { orderType: "PICKUP" } },
        { name: "requestDeliveryLocation", args: {} },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 25,
    },
    menuContext: EMPTY_MENU,
  });
  assert.equal(smSwitch.response.toolCalls.some((t) => t.name === "requestDeliveryLocation"), false);
  assert.equal(smSwitch.response.toolCalls.some((t) => t.name === "setOrderType"), true);
  console.log("  ✅ (d) DELIVERY blocks cleanly & switching to PICKUP drops GPS requirement while retaining cart");

  console.log("\nAll Edge Case #10 (Delivery Missing GPS) tests PASSED!\n");
}

main();
