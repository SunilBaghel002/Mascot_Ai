import assert from "node:assert/strict";
import {
  findSimilarAvailableItems,
  type LiveMenuContext,
} from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";
import { validateAndSanitizeToolCalls } from "@/lib/mascot/validators";

const FIXTURE_MENU: LiveMenuContext = {
  categories: [
    { id: "cat-pizza", name: "Pizza", slug: "pizza" },
    { id: "cat-sides", name: "Sides", slug: "sides" },
  ],
  offScheduleCategories: [
    {
      id: "cat-lunch",
      name: "Lunch Specials",
      slug: "lunch-specials",
      startTime: "12:00",
      endTime: "15:00",
    },
  ],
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
        { id: "vp-s", name: "Small", variantGroup: "Size", price: 199, originalPrice: 199, isDefault: true },
        { id: "vp-m", name: "Medium", variantGroup: "Size", price: 349, originalPrice: 349, isDefault: false },
        { id: "vp-l", name: "Large", variantGroup: "Size", price: 499, originalPrice: 499, isDefault: false },
      ],
      addOns: [],
    },
    {
      id: "item-farm",
      categoryId: "cat-pizza",
      categorySlug: "pizza",
      name: "Farmhouse",
      isVeg: true,
      isBestSeller: true,
      basePrice: 399,
      displayPrice: 399,
      originalDisplayPrice: 399,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "none",
      variants: [],
      addOns: [],
    },
    {
      id: "item-paneer",
      categoryId: "cat-pizza",
      categorySlug: "pizza",
      name: "Paneer Tikka Pizza",
      isVeg: true,
      isBestSeller: false,
      basePrice: 360,
      displayPrice: 360,
      originalDisplayPrice: 400,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "db",
      variants: [
        { id: "vp-pm", name: "Medium", variantGroup: "Size", price: 360, originalPrice: 400, isDefault: true },
      ],
      addOns: [],
    },
    {
      id: "item-garlic",
      categoryId: "cat-sides",
      categorySlug: "sides",
      name: "Garlic Bread",
      isVeg: true,
      isBestSeller: false,
      basePrice: 129,
      displayPrice: 129,
      originalDisplayPrice: 129,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "none",
      variants: [],
      addOns: [],
    },
  ],
  unavailableItems: [
    {
      id: "item-hidden-pizza",
      name: "Hidden Truffle Pizza",
      categorySlug: "pizza",
      reason: "unavailable",
    },
    {
      id: "item-off-thali",
      name: "Office Lunch Combo",
      categorySlug: "lunch-specials",
      reason: "off_schedule",
      startTime: "12:00",
      endTime: "15:00",
    },
  ],
  unavailableVariants: [
    {
      menuItemId: "item-marg",
      itemName: "Margherita",
      variantId: "vp-giant",
      variantName: "Party Giant",
    },
  ],
  synonyms,
  istTimestamp: {
    dateStr: "2026-12-28",
    timeStr: "16:15",
    day: 1,
    hour: 16,
    minute: 15,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 100,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function main(): void {
  console.log("\nEdge Case #6 — Unavailable / Out-of-Stock / Off-Schedule Tests:");

  // (a) Unavailable item (isAvailable: false) -> ITEM_UNAVAILABLE + 2 same-category active alternatives
  const resA = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "addToCart", args: { menuItemId: "item-hidden-pizza", itemName: "Hidden Truffle Pizza", quantity: 1 } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e06-a", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Hidden Truffle Pizza add kar do",
  });
  assert.equal(resA.validatedToolCalls.length, 0);
  assert.ok(resA.validationErrors.some((e) => e.startsWith("ITEM_UNAVAILABLE")));
  const altsA = resA.rejectedToolCalls[0]?.alternatives ?? [];
  assert.equal(altsA.length, 2);
  assert.ok(resA.rewritePromptHint?.includes("₹"));
  // Ensure same-category pizzas were preferred over Garlic Bread (sides)
  assert.ok(!altsA.includes("Garlic Bread"), `Expected pizza alternatives, got ${altsA}`);
  console.log(`  ✅ (a) Unavailable item blocked (ITEM_UNAVAILABLE) + 2 same-category alternatives: ${altsA.join(", ")}`);

  // (b) Off-schedule IST category item -> CATEGORY_OFF_SCHEDULE + schedule timing + 2 active alternatives
  const resB = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "addToCart", args: { menuItemId: "item-off-thali", itemName: "Office Lunch Combo", quantity: 1 } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e06-b", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Office Lunch Combo de do",
  });
  assert.equal(resB.validatedToolCalls.length, 0);
  assert.ok(resB.validationErrors.some((e) => e.startsWith("CATEGORY_OFF_SCHEDULE")));
  assert.ok(resB.rewritePromptHint?.includes("12:00–15:00 IST"));
  assert.equal((resB.rejectedToolCalls[0]?.alternatives ?? []).length, 2);
  console.log("  ✅ (b) Off-schedule item blocked (CATEGORY_OFF_SCHEDULE) with 12:00–15:00 IST + 2 alternatives");

  // (c) Unavailable variant ("Party Giant") on available Margherita -> VARIANT_UNAVAILABLE + available sizes offered
  const resC = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "addToCart", args: { menuItemId: "item-marg", itemName: "Margherita", variantId: "vp-giant", variantName: "Party Giant", quantity: 1 } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e06-c", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Margherita Party Giant add kar do",
  });
  assert.equal(resC.validatedToolCalls.some((t) => t.name === "addToCart"), false);
  assert.equal(resC.validatedToolCalls.some((t) => t.name === "openItemOptions"), true);
  assert.ok(resC.validationErrors.some((e) => e.startsWith("VARIANT_UNAVAILABLE")));
  assert.ok(resC.rewritePromptHint?.includes("Small ₹199"));
  assert.ok(resC.rewritePromptHint?.includes("Medium ₹349"));
  assert.ok(resC.rewritePromptHint?.includes("Large ₹499"));
  console.log("  ✅ (c) Unavailable variant blocked (VARIANT_UNAVAILABLE) + available sizes offered");

  // (d) Guarantee NO suggested alternative is unavailable or off-schedule
  const unavailNames = new Set(FIXTURE_MENU.unavailableItems.map((u) => u.name));
  const offSlugs = new Set(FIXTURE_MENU.offScheduleCategories.map((c) => c.slug));
  const check = findSimilarAvailableItems(
    { name: "Hidden Truffle Pizza", categorySlug: "pizza" },
    FIXTURE_MENU,
    2
  );
  assert.equal(check.length, 2);
  for (const alt of check) {
    assert.ok(!unavailNames.has(alt.name), `Suggested unavailable item: ${alt.name}`);
    assert.ok(!offSlugs.has(alt.categorySlug), `Suggested off-schedule item: ${alt.name}`);
  }
  console.log("  ✅ (d) Zero unavailable or off-schedule items in suggested alternatives");

  // (e) updateCartItem blocked when cart item became unavailable
  const resE = validateAndSanitizeToolCalls({
    rawToolCalls: [{ name: "updateCartItem", args: { cartItemId: "old-1", quantity: 3 } }],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [
      {
        cartItemId: "old-1",
        menuItemId: "item-hidden-pizza",
        name: "Hidden Truffle Pizza",
        addOns: [],
        quantity: 1,
        unitPrice: 450,
        totalPrice: 450,
      },
    ],
    sessionState: { sessionId: "e06-e", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Hidden Truffle Pizza 3 kar do",
  });
  assert.equal(resE.validatedToolCalls.length, 0);
  assert.ok(resE.validationErrors.some((e) => e.startsWith("ITEM_UNAVAILABLE")));
  console.log("  ✅ (e) updateCartItem blocked when item became unavailable");

  console.log("\nAll Edge Case #6 (Unavailable / Off-Schedule) tests PASSED!\n");
}

main();
