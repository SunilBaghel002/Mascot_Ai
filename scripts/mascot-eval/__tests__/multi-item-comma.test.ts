import assert from "node:assert/strict";
import {
  catchDroppedMultiItems,
  extractMentionedMenuItems,
} from "@/lib/mascot/multiItemCatcher";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

const menuFixture: LiveMenuContext = {
  categories: [
    { id: "c-blend", name: "Pizzas", slug: "pizzas-d0f99a5e" },
    { id: "c-classic", name: "Classic Veg Pizzas", slug: "classic-veg-pizzas-ee13e8fc" },
    { id: "c-prem", name: "Premium Pizzas", slug: "premium-pizzas-d84c8ca8" },
    { id: "c-coffee", name: "Shakes / Cold Coffee", slug: "shakes-cold-coffee-5b9e0839" },
  ],
  offScheduleCategories: [],
  unavailableItems: [],
  unavailableVariants: [],
  items: [
    {
      id: "id-plain-blend",
      name: "plain blend pizza",
      categoryId: "c-blend",
      categorySlug: "pizzas-d0f99a5e",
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
      id: "id-sweet-corn-blend",
      name: "Sweet Corn Blend Pizza",
      categoryId: "c-blend",
      categorySlug: "pizzas-d0f99a5e",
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
    {
      id: "id-sweet-corn",
      name: "Sweet Corn",
      categoryId: "c-classic",
      categorySlug: "classic-veg-pizzas-ee13e8fc",
      isVeg: true,
      isBestSeller: true,
      basePrice: 134,
      displayPrice: 134,
      originalDisplayPrice: 134,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "v-sc-s", name: "Small", variantGroup: "Size", price: 134, originalPrice: 134, isDefault: true },
        { id: "v-sc-m", name: "Medium", variantGroup: "Size", price: 249, originalPrice: 249, isDefault: false },
        { id: "v-sc-l", name: "Large", variantGroup: "Size", price: 399, originalPrice: 399, isDefault: false },
      ],
      addOns: [
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: null, price: 40 },
        { id: "ao-corn", name: "Extra Sweet Corn", addonGroup: "Toppings", variantName: null, price: 30 },
      ],
    },
    {
      id: "id-cold-coffee",
      name: "Cold Coffee",
      categoryId: "c-coffee",
      categorySlug: "shakes-cold-coffee-5b9e0839",
      isVeg: true,
      isBestSeller: true,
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
    {
      id: "id-thin-crust",
      name: "Italian Thin Crust Veggie Supreme Pizza",
      categoryId: "c-prem",
      categorySlug: "premium-pizzas-d84c8ca8",
      isVeg: true,
      isBestSeller: false,
      basePrice: 399,
      displayPrice: 399,
      originalDisplayPrice: 399,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "v-tc-m", name: "Medium", variantGroup: "Size", price: 399, originalPrice: 399, isDefault: true },
        { id: "v-tc-l", name: "Large", variantGroup: "Size", price: 549, originalPrice: 549, isDefault: false },
      ],
      addOns: [{ id: "ao-olives", name: "Black Olives", addonGroup: "Toppings", variantName: null, price: 40 }],
    },
    {
      id: "id-margherita",
      name: "Margherita",
      categoryId: "c-classic",
      categorySlug: "classic-veg-pizzas-ee13e8fc",
      isVeg: true,
      isBestSeller: true,
      basePrice: 199,
      displayPrice: 199,
      originalDisplayPrice: 199,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "v-m-s", name: "Small", variantGroup: "Size", price: 199, originalPrice: 199, isDefault: true },
        { id: "v-m-l", name: "Large", variantGroup: "Size", price: 499, originalPrice: 499, isDefault: false },
      ],
      addOns: [{ id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: null, price: 45 }],
    },
  ],
  istTimestamp: {
    dateStr: "2026-12-29",
    timeStr: "17:45:00",
    day: 2,
    hour: 17,
    minute: 45,
    greeting: "Good Evening",
  },
  synonyms,
  estimatedTokens: 200,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  updatedAt: new Date().toISOString(),
};

function main() {
  console.log("\nMulti-Item Comma Order Zero-Drop Regression Suite:");

  // 1. Exact bug repro: Gemini returned ONLY 1 addToCart (plain blend pizza) for "1 plain blend pizza, 1 sweet corn pizza."
  const res1 = catchDroppedMultiItems({
    transcript: "1 plain blend pizza, 1 sweet corn pizza.",
    toolCalls: [
      {
        name: "addToCart",
        args: {
          menuItemId: "id-plain-blend",
          itemName: "plain blend pizza",
          quantity: 1,
          authoritativeUnitPrice: 99,
        },
      },
    ],
    customizationQueue: [],
    cartSnapshot: [],
    menuContext: menuFixture,
    currentReplyHindi: "जी, 1 plain blend pizza (99 रुपये) कार्ट में जोड़ दिया गया है। नया कुल 99 रुपये है!",
    currentDisplayText: "जी, 1 plain blend pizza (99 रुपये) कार्ट में जोड़ दिया गया है। नया कुल 99 रुपये है!",
  });
  assert.ok(res1.caughtItems.includes("Sweet Corn"), "Safety net MUST catch Sweet Corn!");
  assert.equal(res1.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "id-plain-blend"), true);
  assert.equal(res1.customizationQueue.some((q) => q.menuItemId === "id-sweet-corn"), true, "Sweet Corn (variants+addOns) MUST be queued");
  assert.ok(
    res1.replyTextHindi.includes("plain blend pizza") &&
      (res1.replyTextHindi.includes("Sweet Corn") || /साइज़|स्क्रीन पर/.test(res1.replyTextHindi)),
    `Reply must cover added item and queued card prompt, got: ${res1.replyTextHindi}`
  );
  console.log("  ✅ 1. Simulated dropped 2nd item caught: plain blend pizza added + Sweet Corn queued");

  // 2. Both no-option blend items via batch `orderMultipleItems` -> BOTH added in 1 turn with exact combined total (99 + 120 = 219)!
  const res2 = catchDroppedMultiItems({
    transcript: "1 plain blend pizza, 1 sweet corn blend pizza.",
    toolCalls: [
      {
        name: "orderMultipleItems",
        args: {
          items: [
            { itemName: "plain blend pizza", quantity: 1 },
            { itemName: "Sweet Corn Blend Pizza", quantity: 1 },
          ],
        },
      },
    ],
    customizationQueue: [],
    cartSnapshot: [],
    menuContext: menuFixture,
    currentReplyHindi: "जी!",
    currentDisplayText: "जी!",
  });
  const addCalls2 = res2.toolCalls.filter((t) => t.name === "addToCart");
  assert.equal(addCalls2.length, 2, "Both no-option items MUST be added directly");
  assert.ok(res2.replyTextHindi.includes("₹219"), `Combined total ₹219 expected, got: ${res2.replyTextHindi}`);
  console.log("  ✅ 2. orderMultipleItems batch: BOTH added (₹99 + ₹120 = ₹219)");

  // 3. Three-item order: "1 plain blend pizza, 1 sweet corn pizza, 1 cold coffee" -> all 3 handled!
  const res3 = catchDroppedMultiItems({
    transcript: "1 plain blend pizza, 1 sweet corn pizza, 1 cold coffee",
    toolCalls: [],
    customizationQueue: [],
    cartSnapshot: [],
    menuContext: menuFixture,
    currentReplyHindi: "जी!",
    currentDisplayText: "जी!",
  });
  const handled3 = new Set([
    ...res3.toolCalls.filter((t) => t.name === "addToCart").map((t) => t.args.menuItemId),
    ...res3.customizationQueue.map((q) => q.menuItemId),
  ]);
  assert.equal(handled3.size, 3, `Expected all 3 items handled, got ${handled3.size}`);
  assert.ok(handled3.has("id-plain-blend") && handled3.has("id-sweet-corn") && handled3.has("id-cold-coffee"));
  const immediateTotal3 = res3.toolCalls
    .filter((t) => t.name === "addToCart")
    .reduce((sum, t) => sum + t.args.authoritativeUnitPrice * t.args.quantity, 0);
  assert.equal(immediateTotal3, 219, "plain blend ₹99 + cold coffee ₹120 = ₹219 immediate cart total");
  assert.ok(
    res3.replyTextHindi.includes("plain blend pizza") &&
      res3.replyTextHindi.includes("Cold Coffee") &&
      (res3.replyTextHindi.includes("Sweet Corn") || /साइज़|स्क्रीन पर/.test(res3.replyTextHindi))
  );
  console.log("  ✅ 3. 3-item comma order: plain blend + Cold Coffee added (₹219) + Sweet Corn queued");

  // 4. Two large customizable pizzas -> both queued with Large pre-filled!
  const mentions4 = extractMentionedMenuItems(
    "1 large thin crust pizza, 1 large margherita pizza",
    menuFixture
  );
  assert.equal(mentions4.length, 2, `Expected 2 mentions, got ${mentions4.length}`);
  const res4 = catchDroppedMultiItems({
    transcript: "1 large thin crust pizza, 1 large margherita pizza",
    toolCalls: [],
    customizationQueue: [],
    cartSnapshot: [],
    menuContext: menuFixture,
    currentReplyHindi: "जी!",
    currentDisplayText: "जी!",
  });
  assert.equal(res4.customizationQueue.length, 2);
  assert.equal(res4.customizationQueue[0]?.selectedVariantName, "Large");
  assert.equal(res4.customizationQueue[1]?.selectedVariantName, "Large");
  console.log("  ✅ 4. 2 large customizable pizzas: BOTH queued as cards with Large pre-filled");

  console.log("\nALL MULTI-ITEM COMMA TESTS PASSED!\n");
}

main();
process.exit(0);
