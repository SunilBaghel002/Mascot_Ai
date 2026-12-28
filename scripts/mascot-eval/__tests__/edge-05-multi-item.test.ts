import assert from "node:assert/strict";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import { evaluateStateTransition } from "@/lib/mascot/stateMachine";
import synonyms from "@/lib/mascot/synonyms.json";
import {
  MAX_SINGLE_LINE_QTY,
  validateAndSanitizeToolCalls,
} from "@/lib/mascot/validators";

const FIXTURE_MENU: LiveMenuContext = {
  categories: [
    { id: "cat-pizza", name: "Pizza", slug: "pizza" },
    { id: "cat-bev", name: "Beverages", slug: "beverages" },
    { id: "cat-sides", name: "Sides", slug: "sides" },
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
        { id: "vp-s", name: "Small", variantGroup: "Size", price: 199, originalPrice: 199, isDefault: true },
        { id: "vp-m", name: "Medium", variantGroup: "Size", price: 349, originalPrice: 349, isDefault: false },
        { id: "vp-l", name: "Large", variantGroup: "Size", price: 499, originalPrice: 499, isDefault: false },
      ],
      addOns: [],
    },
    {
      id: "item-coffee",
      categoryId: "cat-bev",
      categorySlug: "beverages",
      name: "Cold Coffee",
      isVeg: true,
      isBestSeller: false,
      basePrice: 120,
      displayPrice: 120,
      originalDisplayPrice: 120,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "none",
      variants: [],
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
  unavailableItems: [
    { name: "Off-Hours Fries", categorySlug: "sides", reason: "off_schedule" },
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
  console.log("\nEdge Case #5 — Multi-Item Utterance Tests:");

  // (a) 2 Margherita Medium + 1 Cold Coffee -> 2 ordered addToCart calls + exact live ₹ math (698 + 120 = 818)
  const valA = validateAndSanitizeToolCalls({
    rawToolCalls: [
      {
        name: "addToCart",
        args: { menuItemId: "item-marg", itemName: "Margherita", variantId: "vp-m", quantity: 2 },
      },
      {
        name: "addToCart",
        args: { menuItemId: "item-coffee", itemName: "Cold Coffee", quantity: 1 },
      },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e05-a", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "2 Margherita medium aur 1 cold coffee de do",
  });
  assert.equal(valA.validatedToolCalls.length, 2);
  assert.equal(valA.validatedToolCalls[0]?.name, "addToCart");
  assert.equal(valA.validatedToolCalls[1]?.name, "addToCart");
  if (valA.validatedToolCalls[0]?.name === "addToCart") {
    assert.equal(valA.validatedToolCalls[0].args.itemName, "Margherita");
    assert.equal(valA.validatedToolCalls[0].args.quantity, 2);
    assert.equal(valA.validatedToolCalls[0].args.authoritativeUnitPrice, 349);
  }
  if (valA.validatedToolCalls[1]?.name === "addToCart") {
    assert.equal(valA.validatedToolCalls[1].args.itemName, "Cold Coffee");
    assert.equal(valA.validatedToolCalls[1].args.quantity, 1);
    assert.equal(valA.validatedToolCalls[1].args.authoritativeUnitPrice, 120);
  }
  assert.equal(valA.projectedCartTotal, 818);
  assert.equal(valA.suggestedMood, "happy_cart");

  const smA = evaluateStateTransition({
    previousState: "BROWSING",
    previousHasSeenSummary: false,
    request: {
      sessionId: "e05-a",
      transcript: "2 Margherita medium aur 1 cold coffee de do",
      history: [],
      cartSnapshot: [],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "जी।",
      displayText: "Okay.",
      mood: "speaking",
      toolCalls: valA.validatedToolCalls,
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 25,
    },
    menuContext: FIXTURE_MENU,
  });
  assert.equal(smA.nextState, "CART_UPDATED");
  assert.equal(smA.response.mood, "happy_cart");
  assert.ok(smA.response.replyTextHindi.includes("818"));
  console.log("  ✅ (a) 2 Margherita Medium + 1 Cold Coffee -> ordered addToCart, ₹818, CART_UPDATED, happy_cart");

  // (b) 1 complete (Cold Coffee) + 1 missing variant (Margherita) -> Cold Coffee added, Margherita rewritten to openItemOptions
  const valB = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "addToCart", args: { menuItemId: "item-marg", itemName: "Margherita", quantity: 2 } },
      { name: "addToCart", args: { menuItemId: "item-coffee", itemName: "Cold Coffee", quantity: 1 } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e05-b", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "2 Margherita aur 1 cold coffee de do",
  });
  assert.equal(valB.validatedToolCalls.length, 2);
  assert.equal(valB.validatedToolCalls[0]?.name, "openItemOptions");
  assert.equal(valB.validatedToolCalls[1]?.name, "addToCart");
  assert.equal(valB.projectedCartTotal, 120);
  assert.equal(valB.suggestedMood, "speaking");
  assert.ok(valB.rewritePromptHint?.includes("Cold Coffee"));
  assert.ok(valB.rewritePromptHint?.includes("Margherita"));

  const smB = evaluateStateTransition({
    previousState: "BROWSING",
    previousHasSeenSummary: false,
    request: {
      sessionId: "e05-b",
      transcript: "2 Margherita aur 1 cold coffee de do",
      history: [],
      cartSnapshot: [],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "जी।",
      displayText: "Okay.",
      mood: "speaking",
      toolCalls: valB.validatedToolCalls,
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 25,
    },
    menuContext: FIXTURE_MENU,
  });
  assert.equal(smB.nextState, "ITEM_CUSTOMIZATION");
  assert.ok(smB.response.replyTextHindi.includes("Cold Coffee"));
  assert.ok(smB.response.replyTextHindi.includes("Margherita"));
  assert.ok(smB.response.replyTextHindi.includes("साइज़"));
  console.log("  ✅ (b) 1 complete + 1 missing variant -> Cold Coffee added, Margherita opens options, ITEM_CUSTOMIZATION");

  // (c) 1 available + 1 unavailable -> available added, unavailable rejected with 2 alternatives
  const valC = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "addToCart", args: { menuItemId: "item-coffee", itemName: "Cold Coffee", quantity: 1 } },
      { name: "addToCart", args: { menuItemId: "off-fries-id", itemName: "Off-Hours Fries", quantity: 1 } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e05-c", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "1 cold coffee aur 1 Off-Hours Fries",
  });
  assert.equal(valC.validatedToolCalls.length, 1);
  assert.equal(valC.projectedCartTotal, 120);
  const unavail = valC.rejectedToolCalls.find(
    (r) => r.reason === "ITEM_UNAVAILABLE" || r.reason === "CATEGORY_OFF_SCHEDULE"
  );
  assert.ok(unavail && (unavail.alternatives?.length ?? 0) >= 2);
  console.log("  ✅ (c) 1 available + 1 unavailable -> Cold Coffee added, Off-Hours Fries rejected with 2 alternatives");

  // (d) Absurd quantity (99 > MAX_SINGLE_LINE_QTY=20) flagged & rejected cleanly
  const valD = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "addToCart", args: { menuItemId: "item-coke", itemName: "Packaged Coke 250ml", quantity: 99 } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e05-d", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "99 coke de do",
  });
  assert.equal(valD.validatedToolCalls.length, 0);
  assert.ok(valD.validationErrors.includes(`QTY_CAP_EXCEEDED:99->${MAX_SINGLE_LINE_QTY}`));
  assert.equal(valD.projectedCartTotal, 0);
  assert.equal(valD.suggestedMood, "confused");
  console.log(`  ✅ (d) Absurd quantity (99 > ${MAX_SINGLE_LINE_QTY}) flagged & blocked for confirmation`);

  console.log("\nAll Edge Case #5 (Multi-Item Utterance) tests PASSED!\n");
}

main();
