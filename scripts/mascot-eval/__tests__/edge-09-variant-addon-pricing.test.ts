import assert from "node:assert/strict";
import {
  computeEffectiveAddOnPrice,
  getAddOnsForVariant,
  resolveAddOnPriceForVariant,
  type LiveMenuContext,
} from "@/lib/mascot/menuContext";
import { normalizeVariantKey } from "@/lib/mascot/normalizer";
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
      id: "item-marg",
      categoryId: "cat-pizza",
      categorySlug: "pizza",
      name: "Margherita",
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
        { id: "vp-reg", name: "Regular", variantGroup: "Size", price: 199, originalPrice: 199, isDefault: true },
        { id: "vp-lrg", name: "Large", variantGroup: "Size", price: 499, originalPrice: 499, isDefault: false },
      ],
      addOns: [
        // Variant-specific overrides (same add-on ID "ao-cheese")
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Toppings", variantName: "small", price: 30 },
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Toppings", variantName: "large", price: 75 },
        // Generic fallback row when no variant-specific override exists
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Toppings", variantName: null, price: 45 },
        // Small-only add-on (unavailable on Large!)
        { id: "ao-mini-dip", name: "Mini Dip", addonGroup: "Dips", variantName: "small", price: 15 },
      ],
    },
    {
      id: "item-burger",
      categoryId: "cat-burgers",
      categorySlug: "burgers",
      name: "Aloo Tikki Burger",
      isVeg: true,
      isBestSeller: false,
      basePrice: 89,
      displayPrice: 89,
      originalDisplayPrice: 89,
      hasVariants: false,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [],
      addOns: [
        { id: "ao-burger-patty", name: "Extra Patty", addonGroup: "Extras", variantName: null, price: 49 },
      ],
    },
  ],
  unavailableItems: [],
  synonyms,
  istTimestamp: {
    dateStr: "2026-12-28",
    timeStr: "16:25",
    day: 1,
    hour: 16,
    minute: 25,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 100,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function main(): void {
  console.log("\nEdge Case #9 — Variant-Specific Add-On Pricing Tests:");

  // 1. normalizeVariantKey parity ("Regular (Serves 1)" -> "small")
  assert.equal(normalizeVariantKey("Regular"), "small");
  assert.equal(normalizeVariantKey("Regular (Serves 1)"), "small");
  assert.equal(normalizeVariantKey("  LARGE  "), "large");
  assert.equal(normalizeVariantKey(null), "");
  console.log("  ✅ normalizeVariantKey maps 'Regular' / 'Regular (Serves 1)' -> 'small'");

  // 2. priceOverride === 0 returns 0 (does NOT fall back via || to addOn.price)
  assert.equal(computeEffectiveAddOnPrice(0, 45), 0);
  // Missing priceOverride (null) falls back to addOn.price
  assert.equal(computeEffectiveAddOnPrice(null, 45), 45);
  assert.equal(computeEffectiveAddOnPrice(undefined, 45), 45);
  console.log("  ✅ Nullish coalescing: priceOverride=0 -> ₹0, priceOverride=null -> ₹45");

  // 3. Extra Cheese on "Regular" matches "small" override (₹30), NOT generic (₹45)!
  const marg = FIXTURE_MENU.items[0]!;
  const regCheese = resolveAddOnPriceForVariant(marg, "Regular", "ao-cheese");
  assert.equal(regCheese?.price, 30);

  // Extra Cheese on "Large" matches "large" override (₹75)!
  const lrgCheese = resolveAddOnPriceForVariant(marg, "Large", "ao-cheese");
  assert.equal(lrgCheese?.price, 75);

  // Extra Cheese on "Medium" (no specific row) falls back to generic (₹45)!
  const medCheese = resolveAddOnPriceForVariant(marg, "Medium", "ao-cheese");
  assert.equal(medCheese?.price, 45);

  // getAddOnsForVariant deduplicates by precedence (1 Extra Cheese row for Large at ₹75)
  const lrgList = getAddOnsForVariant(marg, "Large");
  assert.equal(lrgList.filter((a) => a.id === "ao-cheese").length, 1);
  assert.equal(lrgList.find((a) => a.id === "ao-cheese")?.price, 75);
  assert.equal(lrgList.find((a) => a.id === "ao-mini-dip"), undefined);
  console.log("  ✅ Precedence verified: Regular->₹30, Large->₹75, Medium->₹45 generic fallback");

  // 4. Full variant price + variant-specific add-on in validators.ts
  const valSmall = validateAndSanitizeToolCalls({
    rawToolCalls: [
      {
        name: "addToCart",
        args: {
          menuItemId: "item-marg",
          itemName: "Margherita",
          variantId: "vp-reg",
          addOns: [{ id: "ao-cheese", name: "Extra Cheese", price: 1, quantity: 1 }],
          quantity: 1,
        },
      },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e09-s", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Regular Margherita with Extra Cheese",
  });
  assert.equal(valSmall.projectedCartTotal, 229); // 199 + 30

  const valLarge = validateAndSanitizeToolCalls({
    rawToolCalls: [
      {
        name: "addToCart",
        args: {
          menuItemId: "item-marg",
          itemName: "Margherita",
          variantId: "vp-lrg",
          addOns: [{ id: "ao-cheese", name: "Extra Cheese", price: 30, quantity: 1 }],
          quantity: 1,
        },
      },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e09-l", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Large Margherita with Extra Cheese",
  });
  assert.equal(valLarge.projectedCartTotal, 574); // 499 + 75
  console.log("  ✅ Authoritative addToCart pricing: Regular ₹229 (199+30), Large ₹574 (499+75)");

  // 5. Upgrading size Small -> Large recomputes Extra Cheese (₹30 -> ₹75) & drops unavailable Mini Dip
  const valUpgrade = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "updateCartItem", args: { cartItemId: "c1", quantity: 1, variantId: "vp-lrg" } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [
      {
        cartItemId: "c1",
        menuItemId: "item-marg",
        name: "Margherita",
        variantId: "vp-reg",
        variantName: "Regular",
        addOns: [
          { id: "ao-cheese", name: "Extra Cheese", price: 30, quantity: 1 },
          { id: "ao-mini-dip", name: "Mini Dip", price: 15, quantity: 1 },
        ],
        quantity: 1,
        unitPrice: 199,
        totalPrice: 244,
      },
    ],
    sessionState: { sessionId: "e09-up", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Large kar do",
  });
  assert.equal(valUpgrade.projectedCartTotal, 574); // 499 + 75 (Mini Dip dropped!)
  assert.ok(valUpgrade.validationErrors.some((e) => e.startsWith("ADDON_UNAVAILABLE_FOR_VARIANT")));
  console.log("  ✅ Size upgrade Regular -> Large recomputes Extra Cheese (₹30->₹75) & drops Mini Dip");

  // 6. Wrong-item addonId rejected cleanly
  const valWrong = validateAndSanitizeToolCalls({
    rawToolCalls: [
      {
        name: "addToCart",
        args: {
          menuItemId: "item-marg",
          itemName: "Margherita",
          variantId: "vp-lrg",
          addOns: [{ id: "ao-burger-patty", name: "Extra Patty", price: 49, quantity: 1 }],
          quantity: 1,
        },
      },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e09-w", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Large Margherita with burger patty",
  });
  assert.ok(valWrong.validationErrors.some((e) => e.startsWith("INVALID_ADDON")));
  assert.equal(valWrong.projectedCartTotal, 499); // Extra Patty excluded
  console.log("  ✅ Wrong-item addonId (burger patty on pizza) rejected cleanly");

  console.log("\nAll Edge Case #9 (Variant-Specific Add-On Pricing) tests PASSED!\n");
}

main();
