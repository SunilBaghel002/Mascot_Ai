import assert from "node:assert/strict";
import {
  computeCartHash,
  isConfirmationTokenUsed,
  issueConfirmationToken,
} from "@/lib/mascot/guards";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import { evaluateStateTransition } from "@/lib/mascot/stateMachine";
import synonyms from "@/lib/mascot/synonyms.json";
import { validateAndSanitizeToolCalls } from "@/lib/mascot/validators";
import type { MascotCartItemSnapshot } from "@/types/mascot";

const FIXTURE_MENU: LiveMenuContext = {
  categories: [
    { id: "cat-pizza", name: "Pizza", slug: "pizza" },
    { id: "cat-burgers", name: "Burgers", slug: "burgers" },
    { id: "cat-bev", name: "Beverages", slug: "beverages" },
  ],
  offScheduleCategories: [],
  items: [
    {
      id: "item-burger",
      categoryId: "cat-burgers",
      categorySlug: "burgers",
      name: "Crispy Aloo Tikki Burger",
      isVeg: true,
      isBestSeller: false,
      basePrice: 89,
      displayPrice: 89,
      originalDisplayPrice: 89,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "vb-reg", name: "Regular", variantGroup: "Size", price: 89, originalPrice: 89, isDefault: true },
        { id: "vb-dbl", name: "Double Patty", variantGroup: "Size", price: 149, originalPrice: 149, isDefault: false },
      ],
      addOns: [],
    },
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
      id: "item-coke",
      categoryId: "cat-bev",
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
    timeStr: "16:12",
    day: 1,
    hour: 16,
    minute: 12,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 100,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const BURGER_CART_ITEM: MascotCartItemSnapshot = {
  cartItemId: "cart-b1",
  menuItemId: "item-burger",
  name: "Crispy Aloo Tikki Burger",
  variantId: "vb-reg",
  variantName: "Regular",
  addOns: [],
  quantity: 1,
  unitPrice: 89,
  totalPrice: 89,
};

const COKE_CART_ITEM: MascotCartItemSnapshot = {
  cartItemId: "cart-c1",
  menuItemId: "item-coke",
  name: "Packaged Coke 250ml",
  addOns: [],
  quantity: 2,
  unitPrice: 40,
  totalPrice: 80,
};

function main(): void {
  console.log("\nEdge Case #4 — Changing Mind Mid-Order Tests:");

  // (a) "nahi burger hata do, uski jagah pizza daal do" -> removeFromCart FIRST + filterMenu + BROWSING
  const valA = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "filterMenu", args: { categorySlug: "pizza" } },
      { name: "removeFromCart", args: { cartItemId: "cart-b1" } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [BURGER_CART_ITEM, COKE_CART_ITEM],
    sessionState: { sessionId: "e04-a", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "nahi burger hata do, uski jagah pizza daal do",
  });
  assert.equal(valA.validatedToolCalls[0]?.name, "removeFromCart");
  assert.equal(valA.validatedToolCalls[1]?.name, "filterMenu");
  assert.equal(valA.projectedCartTotal, 80); // burger ₹89 removed, 2x Coke ₹80 remains

  const smA = evaluateStateTransition({
    previousState: "CART_UPDATED",
    previousHasSeenSummary: false,
    request: {
      sessionId: "e04-a",
      transcript: "nahi burger hata do, uski jagah pizza daal do",
      history: [],
      cartSnapshot: [BURGER_CART_ITEM, COKE_CART_ITEM],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "जी।",
      displayText: "Okay.",
      mood: "speaking",
      toolCalls: valA.validatedToolCalls,
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 30,
    },
    menuContext: FIXTURE_MENU,
  });
  assert.equal(smA.nextState, "BROWSING");
  assert.equal(smA.response.toolCalls[0]?.name, "removeFromCart");
  assert.equal(smA.response.toolCalls[1]?.name, "filterMenu");
  assert.ok(smA.response.replyTextHindi.includes("80"));
  console.log("  ✅ (a) Generic swap emits removeFromCart -> filterMenu, BROWSING, projected total ₹80");

  // (b) Replace burger with no-variant Coke in 1 turn
  const valB = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "addToCart", args: { menuItemId: "item-coke", itemName: "Packaged Coke 250ml", quantity: 1 } },
      { name: "removeFromCart", args: { cartItemId: "cart-b1" } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [BURGER_CART_ITEM],
    sessionState: { sessionId: "e04-b", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "burger hata do, coke daal do",
  });
  assert.equal(valB.validatedToolCalls[0]?.name, "removeFromCart");
  assert.equal(valB.validatedToolCalls[1]?.name, "addToCart");
  assert.equal(valB.projectedCartTotal, 40);
  console.log("  ✅ (b) Swap burger -> no-variant Coke in 1 turn (remove first, projected total ₹40)");

  // (c) Replace burger with Margherita (missing size) -> removes burger, blocks blind addToCart, emits openItemOptions
  const valC = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "removeFromCart", args: { cartItemId: "cart-b1" } },
      { name: "addToCart", args: { menuItemId: "item-marg", itemName: "Margherita", quantity: 1 } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [BURGER_CART_ITEM],
    sessionState: { sessionId: "e04-c", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "burger hata do, margherita daal do",
  });
  assert.equal(valC.validatedToolCalls.some((t) => t.name === "removeFromCart"), true);
  assert.equal(valC.validatedToolCalls.some((t) => t.name === "addToCart"), false);
  assert.equal(valC.validatedToolCalls.some((t) => t.name === "openItemOptions"), true);
  assert.equal(valC.projectedCartTotal, 0);
  console.log("  ✅ (c) Swap burger -> Margherita (no size) removes burger, blocks blind addToCart, opens options");

  // (d) Edit during FINAL_SUMMARY resets hasSeenSummary & burns old confirmationToken
  const sidD = `e04-d-${Date.now()}`;
  const oldToken = issueConfirmationToken(sidD, computeCartHash([BURGER_CART_ITEM, COKE_CART_ITEM]));
  assert.equal(isConfirmationTokenUsed(oldToken), false);

  const valD = validateAndSanitizeToolCalls({
    rawToolCalls: [{ name: "removeFromCart", args: { cartItemId: "cart-b1" } }],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [BURGER_CART_ITEM, COKE_CART_ITEM],
    sessionState: {
      sessionId: sidD,
      hasSeenSummary: true,
      hasDeliveryGps: false,
      confirmationToken: oldToken,
    },
    transcript: "burger hata do",
  });
  assert.equal(valD.confirmationInvalidated, true);
  assert.equal(isConfirmationTokenUsed(oldToken), true, "Old confirmationToken must be burned on cart edit!");

  const smD = evaluateStateTransition({
    previousState: "FINAL_SUMMARY",
    previousHasSeenSummary: true,
    request: {
      sessionId: sidD,
      transcript: "burger hata do",
      history: [],
      cartSnapshot: [BURGER_CART_ITEM, COKE_CART_ITEM],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: true },
    },
    response: {
      replyTextHindi: "जी।",
      displayText: "Okay.",
      mood: "speaking",
      toolCalls: valD.validatedToolCalls,
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 25,
    },
    menuContext: FIXTURE_MENU,
  });
  assert.equal(smD.hasSeenSummary, false);
  assert.equal(smD.nextState, "BROWSING");
  console.log("  ✅ (d) Edit during FINAL_SUMMARY resets hasSeenSummary=false and burns old confirmationToken");

  // (e) Remove item NOT in cartSnapshot -> rejected + polite list of current items
  const valE = validateAndSanitizeToolCalls({
    rawToolCalls: [{ name: "removeFromCart", args: { cartItemId: "non-existent-id" } }],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [BURGER_CART_ITEM],
    sessionState: { sessionId: "e04-e", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "coke hata do",
  });
  assert.equal(valE.validatedToolCalls.length, 0);
  assert.ok(valE.validationErrors.some((e) => e.startsWith("ITEM_NOT_IN_CART")));
  assert.ok(valE.rewritePromptHint?.includes("Crispy Aloo Tikki Burger"));
  assert.equal(valE.projectedCartTotal, 89);
  console.log("  ✅ (e) Remove item not in cart blocked safely with current cart list hint");

  // (f) Quantity reduction "2 ke badle 1 kar do" with authoritative price math
  const valF = validateAndSanitizeToolCalls({
    rawToolCalls: [{ name: "updateCartItem", args: { cartItemId: "cart-c1", quantity: 1 } }],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [BURGER_CART_ITEM, COKE_CART_ITEM],
    sessionState: { sessionId: "e04-f", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "coke 2 ke badle 1 kar do",
  });
  assert.equal(valF.validatedToolCalls[0]?.name, "updateCartItem");
  assert.equal(valF.projectedCartTotal, 129); // burger ₹89 + 1x coke ₹40
  console.log("  ✅ (f) Quantity reduction (2 -> 1 Coke) recomputes projected total accurately (₹129)");

  console.log("\nAll Edge Case #4 (Mid-Order Edit) tests PASSED!\n");
}

main();
