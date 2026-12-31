import assert from "node:assert/strict";
import { tryDeterministicFastPath } from "@/lib/mascot/fastPath";
import {
  calculateAuthoritativeLinePrice,
  formatAddOnDisplayLabel,
  normalizeVariantKey,
  resolveVariantAddOnPrice,
} from "@/lib/mascot/pricing";
import {
  detectPriceCriteriaFromTranscript,
  resolveMenuCriteriaOrder,
} from "@/lib/mascot/menuQuery";
import {
  applyBulkQueueShortcut,
  createCustomizationQueueItem,
  normalizeQueueActivePointer,
} from "@/lib/mascot/customizationQueue";
import { isNaturalOrderConfirmation } from "@/lib/mascot/normalizer";
import {
  applyPart1PostProcessing,
  resetPart1SessionMemory,
} from "@/lib/mascot/part1Processor";
import { useCartStore } from "@/store/cart";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

const menuFixture: LiveMenuContext = {
  categories: [
    { id: "c-pizza", name: "Pizza", slug: "pizza" },
    { id: "c-beverages", name: "Beverages", slug: "beverages" },
  ],
  offScheduleCategories: [],
  unavailableItems: [],
  unavailableVariants: [],
  items: [
    {
      id: "p-marg",
      name: "Margherita",
      categoryId: "c-pizza",
      categorySlug: "pizza",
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
        { id: "v-marg-s", name: "Small", variantGroup: "Size", price: 199, originalPrice: 199, isDefault: true },
        { id: "v-marg-m", name: "Medium", variantGroup: "Size", price: 349, originalPrice: 349, isDefault: false },
        { id: "v-marg-l", name: "Large", variantGroup: "Size", price: 499, originalPrice: 499, isDefault: false },
      ],
      addOns: [
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: "Small", price: 30 },
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: "Medium", price: 50 },
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: "Large", price: 100 },
        { id: "ao-olives", name: "Black Olives", addonGroup: "Toppings", variantName: null, price: 30 },
        { id: "ao-dip", name: "Cheesy Dip", addonGroup: "Dips", variantName: null, price: 25 },
        { id: "ao-jalapeno", name: "Jalapenos", addonGroup: "Toppings", variantName: null, price: 35 },
      ],
    },
    {
      id: "p-royal",
      name: "Royal Feast Pizza",
      categoryId: "c-pizza",
      categorySlug: "pizza",
      isVeg: true,
      isBestSeller: true,
      basePrice: 399,
      displayPrice: 399,
      originalDisplayPrice: 399,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "v-roy-m", name: "Medium", variantGroup: "Size", price: 499, originalPrice: 499, isDefault: true },
        { id: "v-roy-l", name: "Large", variantGroup: "Size", price: 699, originalPrice: 699, isDefault: false },
      ],
      addOns: [
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: "Large", price: 100 },
        { id: "ao-paneer", name: "Paneer Chunks", addonGroup: "Toppings", variantName: null, price: 70 },
        { id: "ao-olives", name: "Black Olives", addonGroup: "Toppings", variantName: null, price: 30 },
        { id: "ao-dip", name: "Cheesy Dip", addonGroup: "Dips", variantName: null, price: 25 },
      ],
    },
    {
      id: "p-farm",
      name: "Farmhouse",
      categoryId: "c-pizza",
      categorySlug: "pizza",
      isVeg: true,
      isBestSeller: false,
      basePrice: 299,
      displayPrice: 299,
      originalDisplayPrice: 299,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "v-farm-m", name: "Medium", variantGroup: "Size", price: 399, originalPrice: 399, isDefault: true },
        { id: "v-farm-l", name: "Large", variantGroup: "Size", price: 549, originalPrice: 549, isDefault: false },
      ],
      addOns: [
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: null, price: 50 },
      ],
    },
    {
      id: "d-coke",
      name: "Cold Drink",
      categoryId: "c-beverages",
      categorySlug: "beverages",
      isVeg: true,
      isBestSeller: false,
      basePrice: 40,
      displayPrice: 40,
      originalDisplayPrice: 40,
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
    dateStr: "2026-12-29",
    timeStr: "17:00:00",
    day: 2,
    hour: 17,
    minute: 0,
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
  console.log("\nQA Fixes Part 1 Regression Suite (Problems 1-5):");

  // ── PROBLEM 1: fastPath ONLY fires on inputSource === "chip" ──
  assert.equal(
    tryDeterministicFastPath({
      transcript: "Pizza dikhao",
      inputSource: "voice",
      cartSnapshot: [],
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
      previousState: "GREETING",
      historyLength: 0,
      liveMenu: menuFixture,
      startedAt: Date.now(),
    }),
    null,
    "Voice input MUST bypass keyword fast-path and go to Gemini"
  );
  assert.equal(
    tryDeterministicFastPath({
      transcript: "Pizza dikhao",
      inputSource: "text",
      cartSnapshot: [],
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
      previousState: "GREETING",
      historyLength: 0,
      liveMenu: menuFixture,
      startedAt: Date.now(),
    }),
    null,
    "Typed text input MUST bypass keyword fast-path"
  );
  const chipHit = tryDeterministicFastPath({
    transcript: "Pizza dikhao",
    inputSource: "chip",
    cartSnapshot: [],
    customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    previousState: "GREETING",
    historyLength: 0,
    liveMenu: menuFixture,
    startedAt: Date.now(),
  });
  assert.ok(chipHit && chipHit.intent === "category_filter", "UI chip tap MUST still hit <50ms fast-path");
  console.log("  ✅ Problem 1: fastPath restricted strictly to inputSource='chip' (voice/text go to Gemini)");

  // ── PROBLEM 2 (BUG-005): Multi-Card Customization Queue + Bulk Shortcut + Auto-Advance ──
  const sidP2 = "qa-p2-" + Date.now();
  resetPart1SessionMemory(sidP2);
  const p2Open = applyPart1PostProcessing({
    request: {
      sessionId: sidP2,
      transcript: "Ek large Margherita, ek large Royal Feast Pizza, aur ek Farmhouse de do",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "जी!",
      displayText: "जी!",
      mood: "speaking",
      toolCalls: [
        { name: "openItemOptions", args: { menuItemId: "p-marg", itemName: "Margherita" } },
        { name: "openItemOptions", args: { menuItemId: "p-royal", itemName: "Royal Feast Pizza" } },
        { name: "openItemOptions", args: { menuItemId: "p-farm", itemName: "Farmhouse" } },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });
  assert.equal(p2Open.customizationQueue.length, 3, "All 3 customizable pizzas must be queued");
  assert.equal(p2Open.customizationQueue[0]?.status, "active");
  assert.equal(p2Open.customizationQueue[0]?.selectedVariantName, "Large");
  assert.equal(p2Open.customizationQueue[1]?.status, "pending");
  assert.equal(p2Open.customizationQueue[1]?.selectedVariantName, "Large");

  // Confirm card #1 with double extra cheese -> completes card #1 & auto-advances card #2!
  const p2Step2 = applyPart1PostProcessing({
    request: {
      sessionId: sidP2,
      transcript: "Double extra cheese daal do",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: p2Open.customizationQueue,
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "जी!",
      displayText: "जी!",
      mood: "speaking",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });
  assert.equal(p2Step2.customizationQueue[0]?.status, "completed");
  assert.equal(p2Step2.customizationQueue[0]?.selectedAddOns[0]?.quantity, 2);
  assert.equal(p2Step2.customizationQueue[0]?.authoritativeLineTotal, 699, "Large 499 + Double Extra Cheese (100*2) = 699");
  assert.equal(p2Step2.customizationQueue[1]?.status, "active", "Card #2 must auto-advance to active");
  assert.equal(p2Step2.response.toolCalls[0]?.name, "addToCart");

  // Bulk shortcut across remaining cards #2 and #3
  const bulk = applyBulkQueueShortcut(
    p2Step2.customizationQueue,
    "Baaki sab mein koi add-on nahi chahiye",
    menuFixture
  );
  assert.equal(bulk.applied, true);
  assert.equal(bulk.queue.every((q) => q.status === "completed"), true);
  console.log("  ✅ Problem 2 (BUG-005): 3-card queue, Large pre-fill, tick completion, auto-advance & bulk shortcut verified");

  // ── PROBLEM 3 (BUG-006 & BUG-007): Single-Source Pricing, Double Add-Ons & Anti-Deletion ──
  assert.equal(normalizeVariantKey("Regular"), "small");
  const marg = menuFixture.items[0]!;
  assert.equal(resolveVariantAddOnPrice(marg, "Small", "ao-cheese")?.unitPrice, 30);
  assert.equal(resolveVariantAddOnPrice(marg, "Regular", "ao-cheese")?.unitPrice, 30);
  assert.equal(resolveVariantAddOnPrice(marg, "Medium", "ao-cheese")?.unitPrice, 50);
  assert.equal(resolveVariantAddOnPrice(marg, "Large", "ao-cheese")?.unitPrice, 100);
  const lineDouble = calculateAuthoritativeLinePrice({
    menuItem: marg,
    variantId: "v-marg-l",
    selectedAddOns: [{ addOnId: "ao-cheese", quantity: 2 }],
    itemQuantity: 1,
  });
  assert.equal(lineDouble.lineTotal, 699);
  assert.equal(formatAddOnDisplayLabel("Extra Cheese", 2, 100), "Double Extra Cheese ×2 (₹200)");

  // Anti-deletion guard: pizza with 4 add-ons, remove ONLY olives!
  const p3 = applyPart1PostProcessing({
    request: {
      sessionId: "qa-p3-" + Date.now(),
      transcript: "In 4 add-on mein se olives hata do",
      inputSource: "voice",
      history: [],
      cartSnapshot: [
        {
          cartItemId: "cart-marg-1",
          menuItemId: "p-marg",
          name: "Margherita",
          variantId: "v-marg-m",
          variantName: "Medium",
          addOns: [
            { id: "ao-cheese", name: "Extra Cheese", price: 50, quantity: 1 },
            { id: "ao-olives", name: "Black Olives", price: 30, quantity: 1 },
            { id: "ao-dip", name: "Cheesy Dip", price: 25, quantity: 1 },
            { id: "ao-jalapeno", name: "Jalapenos", price: 35, quantity: 1 },
          ],
          quantity: 1,
          unitPrice: 349,
          totalPrice: 489,
        },
      ],
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "Removing pizza",
      displayText: "Removing pizza",
      mood: "speaking",
      // Simulate buggy LLM emitting removeFromCart on the parent pizza!
      toolCalls: [{ name: "removeFromCart", args: { cartItemId: "cart-marg-1" } }],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });
  assert.equal(
    p3.response.toolCalls.some((t) => t.name === "removeFromCart"),
    false,
    "Parent removeFromCart MUST be hard-blocked on add-on delete request"
  );
  const modCall = p3.response.toolCalls.find((t) => t.name === "modifyCartItemAddOns");
  assert.ok(modCall, "Must rewrite to modifyCartItemAddOns");
  assert.equal(modCall.args.operations[0]?.action, "remove");
  assert.equal(modCall.args.operations[0]?.addOnId, "ao-olives");

  // Multi-clause keep/remove: "extra cheese aur pizza rehne do, black olives hata do" must ONLY remove olives!
  const p3Keep = applyPart1PostProcessing({
    request: {
      sessionId: "qa-p3-keep-" + Date.now(),
      transcript: "Mere pizza se black olives hata do, extra cheese aur pizza rehne do",
      inputSource: "voice",
      history: [],
      cartSnapshot: [
        {
          cartItemId: "cart-marg-keep",
          menuItemId: "p-marg",
          name: "Margherita",
          variantId: "v-marg-m",
          variantName: "Medium",
          addOns: [
            { id: "ao-cheese", name: "Extra Cheese", price: 50, quantity: 1 },
            { id: "ao-olives", name: "Black Olives", price: 30, quantity: 1 },
          ],
          quantity: 1,
          unitPrice: 349,
          totalPrice: 429,
        },
      ],
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "Removing pizza",
      displayText: "Removing pizza",
      mood: "speaking",
      toolCalls: [{ name: "removeFromCart", args: { cartItemId: "cart-marg-keep" } }],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });
  const keepMod = p3Keep.response.toolCalls.find((t) => t.name === "modifyCartItemAddOns");
  assert.ok(keepMod);
  assert.equal(keepMod.args.operations.length, 1, "Must ONLY remove Black Olives, NEVER Extra Cheese from 'rehne do' clause");
  assert.equal(keepMod.args.operations[0]?.addOnId, "ao-olives");

  // Store-level in-place test
  useCartStore.getState().clearCart();
  useCartStore.getState().addItem({
    id: "line-1",
    menuItemId: "p-marg",
    name: "Margherita",
    price: 349,
    quantity: 1,
    variant: { id: "v-marg-m", name: "Medium", price: 349 },
    addOns: [
      { id: "ao-cheese", name: "Extra Cheese", price: 50, quantity: 1 },
      { id: "ao-olives", name: "Black Olives", price: 30, quantity: 1 },
      { id: "ao-dip", name: "Cheesy Dip", price: 25, quantity: 1 },
      { id: "ao-jalapeno", name: "Jalapenos", price: 35, quantity: 1 },
    ],
    totalPrice: 489,
  });
  useCartStore.getState().modifyItemAddOns("line-1", [{ action: "remove", addOnId: "ao-olives" }]);
  const afterItems = useCartStore.getState().items;
  assert.equal(afterItems.length, 1, "Parent pizza MUST stay in cart");
  assert.equal(afterItems[0]?.addOns?.length, 3, "Remaining 3 add-ons MUST stay intact");
  assert.equal(afterItems[0]?.totalPrice, 459, "489 - 30 = 459");
  console.log("  ✅ Problem 3 (BUG-006/007): Single-source pricing, double qty & in-place add-on delete verified");

  // ── PROBLEM 4 (BUG-003): Most expensive pizza + most expensive add-ons ×2 ──
  const detected = detectPriceCriteriaFromTranscript(
    "Give me the most expensive pizza on the menu with the most expensive add-ons and double the quantity of those add-ons, and add it to cart"
  );
  assert.ok(detected);
  const resolved = resolveMenuCriteriaOrder(menuFixture, detected);
  assert.ok(resolved);
  assert.equal(resolved.menuItem.name, "Royal Feast Pizza", "Must deterministically pick Royal Feast (₹699), NOT Margherita");
  assert.equal(resolved.variantName, "Large");
  assert.equal(resolved.pricing.addOns[0]?.name, "Extra Cheese");
  assert.equal(resolved.pricing.addOns[0]?.quantity, 2);
  assert.equal(resolved.pricing.addOns[1]?.name, "Paneer Chunks");
  assert.equal(resolved.pricing.addOns[1]?.quantity, 2);
  assert.equal(resolved.pricing.lineTotal, 699 + 100 * 2 + 70 * 2, "699 + 200 + 140 = 1039");
  console.log("  ✅ Problem 4 (BUG-003): Deterministic most-expensive pizza + top add-ons ×2 = ₹1039 verified");

  // ── PROBLEM 5 (BUG-001): Broad Natural Confirmation Classifier ──
  for (const yes of [
    "Yes, confirm and place my order",
    "Haan kar do",
    "Confirm",
    "Done, go ahead",
    "Order laga do",
    "हाँ कन्फर्म कर दो",
  ]) {
    assert.equal(isNaturalOrderConfirmation(yes), true, `Expected TRUE for "${yes}"`);
  }
  for (const no of [
    "Nahi ruko, number galat hai",
    "No, change my pizza",
    "Wait, kitna total hai?",
    "Remove olives first",
    "Add one more coke",
  ]) {
    assert.equal(isNaturalOrderConfirmation(no), false, `Expected FALSE for "${no}"`);
  }
  console.log("  ✅ Problem 5 (BUG-001): Loop-free confirmation classifier (6 yes / 5 no) verified");

  console.log("\nALL QA FIXES PART 1 TESTS PASSED!\n");
}

main();
process.exit(0);
