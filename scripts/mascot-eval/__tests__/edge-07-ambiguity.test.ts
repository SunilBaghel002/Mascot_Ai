import assert from "node:assert/strict";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import {
  detectAmbiguousItemRequest,
  getItemStartingPrice,
} from "@/lib/mascot/synonymResolver";
import synonyms from "@/lib/mascot/synonyms.json";
import { validateAndSanitizeToolCalls } from "@/lib/mascot/validators";

const FIXTURE_MENU: LiveMenuContext = {
  categories: [
    { id: "cat-pizza", name: "Pizza", slug: "pizza" },
    { id: "cat-burgers", name: "Burgers", slug: "burgers" },
  ],
  offScheduleCategories: [],
  items: [
    {
      id: "p-tikka",
      categoryId: "cat-pizza",
      categorySlug: "pizza",
      name: "Paneer Tikka Pizza",
      isVeg: true,
      isBestSeller: true,
      basePrice: 299,
      displayPrice: 299,
      originalDisplayPrice: 299,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "pt-s", name: "Small", variantGroup: "Size", price: 299, originalPrice: 299, isDefault: true },
        { id: "pt-m", name: "Medium", variantGroup: "Size", price: 429, originalPrice: 429, isDefault: false },
      ],
      addOns: [],
    },
    {
      id: "p-makhani",
      categoryId: "cat-pizza",
      categorySlug: "pizza",
      name: "Paneer Makhani Pizza",
      isVeg: true,
      isBestSeller: false,
      basePrice: 249,
      displayPrice: 224,
      originalDisplayPrice: 249,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      discount: { name: "10% Off", type: "percentage", value: 10 },
      variants: [
        { id: "pm-s", name: "Small", variantGroup: "Size", price: 224, originalPrice: 249, isDefault: true },
        { id: "pm-m", name: "Medium", variantGroup: "Size", price: 359, originalPrice: 399, isDefault: false },
      ],
      addOns: [],
    },
    {
      id: "p-kadhai",
      categoryId: "cat-pizza",
      categorySlug: "pizza",
      name: "Kadhai Paneer Pizza",
      isVeg: true,
      isBestSeller: false,
      basePrice: 319,
      displayPrice: 319,
      originalDisplayPrice: 319,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "none",
      variants: [],
      addOns: [],
    },
    {
      id: "p-tandoori",
      categoryId: "cat-pizza",
      categorySlug: "pizza",
      name: "Tandoori Paneer Pizza",
      isVeg: true,
      isBestSeller: false,
      basePrice: 339,
      displayPrice: 339,
      originalDisplayPrice: 339,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "none",
      variants: [],
      addOns: [],
    },
    {
      id: "p-marg",
      categoryId: "cat-pizza",
      categorySlug: "pizza",
      name: "Margherita",
      isVeg: true,
      isBestSeller: true,
      basePrice: 199,
      displayPrice: 199,
      originalDisplayPrice: 199,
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
    timeStr: "16:18",
    day: 1,
    hour: 16,
    minute: 18,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 100,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function main(): void {
  console.log("\nEdge Case #7 — Ambiguous Request Resolution Tests:");

  // 1. Discounted starting price helper check
  const makhani = FIXTURE_MENU.items.find((i) => i.name === "Paneer Makhani Pizza")!;
  assert.equal(getItemStartingPrice(makhani), 224);
  console.log("  ✅ getItemStartingPrice returns active discounted starting price (₹224)");

  // 2. Ambiguity detector finds all 4 paneer pizzas for "Ek paneer pizza de do"
  const amb1 = detectAmbiguousItemRequest("Ek paneer pizza de do", FIXTURE_MENU);
  assert.equal(amb1.ambiguous, true);
  assert.equal(amb1.matches.length, 4);
  assert.equal(amb1.searchQuery, "paneer");
  assert.equal(amb1.categorySlug, "pizza");
  console.log("  ✅ detectAmbiguousItemRequest detects 4 paneer pizzas (query='paneer', cat='pizza')");

  // 3. Validators block premature guessed addToCart and rewrite to filterMenu + chips + ₹ prices
  const valAmb = validateAndSanitizeToolCalls({
    rawToolCalls: [
      {
        name: "addToCart",
        args: { menuItemId: "p-tikka", itemName: "Paneer Tikka Pizza", variantId: "pt-s", quantity: 1 },
      },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e07-1", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Ek paneer pizza de do",
  });
  assert.equal(valAmb.validatedToolCalls.some((t) => t.name === "addToCart"), false);
  const filterCall = valAmb.validatedToolCalls.find((t) => t.name === "filterMenu");
  assert.ok(filterCall && filterCall.name === "filterMenu");
  assert.equal(filterCall.args.searchQuery, "paneer");
  assert.equal(filterCall.args.categorySlug, "pizza");
  assert.ok(valAmb.validationErrors.some((e) => e.startsWith("AMBIGUOUS_ITEM_REQUEST")));
  assert.ok(valAmb.rewritePromptHint?.includes("Paneer Makhani Pizza (₹224)"));
  assert.ok(valAmb.rewritePromptHint?.includes("Paneer Tikka Pizza (₹299)"));
  assert.ok(valAmb.rewritePromptHint?.includes("Kadhai Paneer Pizza (₹319)"));
  assert.equal(valAmb.quickChipsOverride?.length, 4);
  assert.equal(valAmb.suggestedMood, "speaking");
  console.log("  ✅ Premature addToCart blocked -> filterMenu({searchQuery:'paneer', categorySlug:'pizza'}) + top 3 ₹ prices + 4 chips");

  // 4. Exact unambiguous name ("Paneer Makhani Pizza") is NOT falsely flagged as ambiguous
  const exact = detectAmbiguousItemRequest("Ek Paneer Makhani Pizza Medium de do", FIXTURE_MENU);
  assert.equal(exact.ambiguous, false);
  assert.equal(exact.matches.length, 1);

  const valExact = validateAndSanitizeToolCalls({
    rawToolCalls: [
      {
        name: "addToCart",
        args: { menuItemId: "p-makhani", itemName: "Paneer Makhani Pizza", variantId: "pm-m", quantity: 1 },
      },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e07-2", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Ek Paneer Makhani Pizza Medium de do",
  });
  assert.equal(valExact.validatedToolCalls.some((t) => t.name === "addToCart"), true);
  assert.equal(valExact.projectedCartTotal, 359);
  console.log("  ✅ Exact name 'Paneer Makhani Pizza' passes directly (not ambiguous, ₹359)");

  // 5. Explicit multi-item utterance is NOT flagged as ambiguous
  const multi = detectAmbiguousItemRequest("Paneer Makhani Pizza aur Margherita add kar do", FIXTURE_MENU);
  assert.equal(multi.ambiguous, false);
  console.log("  ✅ Explicit multi-item utterance not falsely flagged as ambiguous");

  console.log("\nAll Edge Case #7 (Ambiguous Request) tests PASSED!\n");
}

main();
