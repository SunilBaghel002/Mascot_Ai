import assert from "node:assert/strict";
import { tryDeterministicFastPath } from "@/lib/mascot/fastPath";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

const fixtureMenu: LiveMenuContext = {
  categories: [
    { id: "c-pizza", name: "Pizza", slug: "pizza" },
    { id: "c-burgers", name: "Burgers", slug: "burgers" },
    { id: "c-beverages", name: "Beverages", slug: "beverages" },
    { id: "c-sides", name: "Sides", slug: "sides" },
  ],
  offScheduleCategories: [
    { id: "c-off", name: "Breakfast", slug: "breakfast", startTime: "07:00", endTime: "10:00" },
  ],
  unavailableItems: [],
  unavailableVariants: [],
  items: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Margherita",
      categoryId: "c-pizza",
      categorySlug: "pizza",
      isVeg: true,
      isBestSeller: true,
      basePrice: 199,
      displayPrice: 199,
      originalDisplayPrice: 199,
      hasVariants: true,
      hasAddOns: false,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "v-s", name: "Small", variantGroup: "Size", price: 199, originalPrice: 199, isDefault: true },
        { id: "v-m", name: "Medium", variantGroup: "Size", price: 349, originalPrice: 349, isDefault: false },
      ],
      addOns: [],
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Crispy Aloo Tikki Burger",
      categoryId: "c-burgers",
      categorySlug: "burgers",
      isVeg: true,
      isBestSeller: false,
      basePrice: 99,
      displayPrice: 99,
      originalDisplayPrice: 99,
      hasVariants: false,
      hasAddOns: false,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "none",
      variants: [],
      addOns: [],
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Cold Coffee",
      categoryId: "c-beverages",
      categorySlug: "beverages",
      isVeg: true,
      isBestSeller: false,
      basePrice: 120,
      displayPrice: 120,
      originalDisplayPrice: 120,
      hasVariants: false,
      hasAddOns: false,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "none",
      variants: [],
      addOns: [],
    },
  ],
  istTimestamp: {
    dateStr: "2026-12-28",
    timeStr: "17:30:00",
    day: 1,
    hour: 17,
    minute: 30,
    greeting: "Good Evening",
  },
  cachedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  updatedAt: new Date().toISOString(),
  synonyms,
  cacheHit: true,
  estimatedTokens: 200,
};

const sampleCart = [
  {
    cartItemId: "ci-1",
    menuItemId: "11111111-1111-4111-8111-111111111111",
    name: "Margherita",
    variantId: "v-m",
    variantName: "Medium",
    addOns: [],
    quantity: 1,
    unitPrice: 349,
    totalPrice: 349,
  },
];

function run(transcript: string, opts?: { cart?: typeof sampleCart; state?: "GREETING" | "BROWSING" | "COLLECT_CUSTOMER_INFO"; orderType?: "DINE_IN" | "PICKUP" | "DELIVERY"; savedName?: string; historyLen?: number }) {
  const t0 = Date.now();
  const res = tryDeterministicFastPath({
    transcript,
    inputSource: "chip",
    cartSnapshot: opts?.cart ?? [],
    customerContext: {
      currentPage: "/menu",
      hasSeenSummary: false,
      hasDeliveryGps: false,
      ...(opts?.orderType ? { orderType: opts.orderType } : {}),
      ...(opts?.savedName ? { savedName: opts.savedName } : {}),
    },
    previousState: opts?.state ?? "GREETING",
    historyLength: opts?.historyLen ?? 0,
    liveMenu: fixtureMenu,
    startedAt: t0,
  });
  if (res) {
    assert.ok(Date.now() - t0 < 50, `Fast-path must complete under 50ms for "${transcript}"`);
  }
  return res;
}

function main() {
  console.log("\nFast-Path Router Tests:");

  // 1. Pure broad category navigation hits (return grouped family slugs so all sub-sections show together)
  for (const [utt, expectedSlug] of [
    ["Pizza dikhao", "pizza"],
    ["Burger dikhao", "burger"],
    ["Drinks dikhao", "beverage"],
    ["Sides dikhao", "side"],
  ] as const) {
    const r = run(utt);
    assert.ok(r, `Expected fast-path hit for "${utt}"`);
    assert.equal(r.intent, "category_filter");
    const tc = r.response.toolCalls[0];
    assert.ok(tc && tc.name === "filterMenu");
    assert.equal(tc.args.categorySlug, expectedSlug);
  }
  console.log("  ✅ Pure category navigation chips hit fast-path (<50ms) with live DB slugs");

  // 2. Pure order type selection hits
  const dineIn = run("Dine-In", { cart: sampleCart });
  const dineInTc = dineIn?.response.toolCalls[0];
  assert.ok(dineIn && dineInTc && dineInTc.name === "setOrderType" && dineInTc.args.orderType === "DINE_IN");
  const pickup = run("Self Pickup", { cart: sampleCart });
  const pickupTc = pickup?.response.toolCalls[0];
  assert.ok(pickup && pickupTc && pickupTc.name === "setOrderType" && pickupTc.args.orderType === "PICKUP");
  assert.equal(pickup.requestCustomerModal, true, "Pickup without phone opens customer modal");
  const delivery = run("Delivery", { cart: sampleCart });
  const deliveryTc = delivery?.response.toolCalls[0];
  assert.ok(delivery && deliveryTc && deliveryTc.name === "setOrderType" && deliveryTc.args.orderType === "DELIVERY");
  assert.equal(delivery.response.toolCalls.some((t) => t.name === "requestDeliveryLocation"), true, "Delivery preserves GPS check");
  console.log("  ✅ Pure order-type selections hit fast-path and preserve phone/GPS gates");

  // 3. Payment honesty hits (outside COLLECT_CUSTOMER_INFO)
  for (const utt of ["Cash", "UPI", "Online payment", "Card"]) {
    const r = run(utt, { state: "BROWSING" });
    assert.ok(r && r.intent === "payment_info" && r.response.toolCalls.length === 0);
  }
  // Inside COLLECT_CUSTOMER_INFO, bare "Cash"/"UPI" falls through to stateMachine to record preference!
  assert.equal(run("Cash", { state: "COLLECT_CUSTOMER_INFO", cart: sampleCart, orderType: "PICKUP" }), null);
  console.log("  ✅ Payment info fast-path verified + COLLECT_CUSTOMER_INFO preference pass-through");

  // 4. Generic greeting hit (only without savedName & turn 0)
  const greet = run("Namaste");
  assert.ok(greet && greet.intent === "greeting" && greet.response.mood === "greeting");
  assert.equal(run("Namaste", { savedName: "Rahul" }), null, "Personalized greeting falls through");
  console.log("  ✅ Generic IST greeting hits fast-path; personalized greeting falls through");

  // 5. Complex / compound / negation utterances MUST return null
  for (const complex of [
    "2 Margherita medium aur 1 cold coffee de do",
    "nahi burger hata do",
    "pizza dikhao aur bill batao",
    "Margherita with extra cheese",
    "300 ke andar veg pizza",
    "Breakfast dikhao", // off-schedule category!
  ]) {
    assert.equal(run(complex, { cart: sampleCart }), null, `Expected null fall-through for "${complex}"`);
  }
  console.log("  ✅ Complex, multi-item, negation, and off-schedule queries safely fall through to Gemini");

  // 6. Voice & typed text MUST bypass keyword fast-path (Problem 1)
  for (const src of ["voice", "text"] as const) {
    assert.equal(
      tryDeterministicFastPath({
        transcript: "Pizza dikhao",
        inputSource: src,
        cartSnapshot: [],
        customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
        previousState: "GREETING",
        historyLength: 0,
        liveMenu: fixtureMenu,
        startedAt: Date.now(),
      }),
      null,
      `inputSource='${src}' must bypass keyword fast-path`
    );
  }
  console.log("  ✅ Voice and text inputs bypass keyword fast-path (chip-only routing)");

  console.log("\nAll Fast-Path Router tests PASSED!\n");
}

main();
process.exit(0);
