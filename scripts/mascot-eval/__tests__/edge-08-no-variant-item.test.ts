import assert from "node:assert/strict";
import {
  formatMenuForPrompt,
  type LiveMenuContext,
} from "@/lib/mascot/menuContext";
import { evaluateStateTransition } from "@/lib/mascot/stateMachine";
import synonyms from "@/lib/mascot/synonyms.json";
import { validateAndSanitizeToolCalls } from "@/lib/mascot/validators";

const FIXTURE_MENU: LiveMenuContext = {
  categories: [{ id: "cat-bev", name: "Beverages", slug: "beverages" }],
  offScheduleCategories: [],
  items: [
    {
      id: "item-coke",
      categoryId: "cat-bev",
      categorySlug: "beverages",
      name: "Packaged Coke 250ml",
      isVeg: true,
      isBestSeller: false,
      basePrice: 40,
      displayPrice: 36,
      originalDisplayPrice: 40,
      discount: { name: "10% Drink Deal", type: "percentage", value: 10 },
      hasVariants: false,
      hasAddOns: false,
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
    timeStr: "16:20",
    day: 1,
    hour: 16,
    minute: 20,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 50,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function main(): void {
  console.log("\nEdge Case #8 — No-Variant / No-Add-On Direct Add Tests:");

  // (a) formatMenuForPrompt emits [NO_OPTIONS] marker
  const promptMenu = formatMenuForPrompt(FIXTURE_MENU);
  assert.ok(promptMenu.includes("[NO_OPTIONS]"), `Expected [NO_OPTIONS] marker in:\n${promptMenu}`);
  console.log("  ✅ (a) formatMenuForPrompt() emits [NO_OPTIONS] marker");

  // (b) openItemOptions on no-option item auto-rewrites to direct addToCart at discounted DB price (₹36)
  const valOpen = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "openItemOptions", args: { menuItemId: "item-coke", itemName: "Packaged Coke 250ml" } },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e08-1", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Ek Packaged Coke 250ml chahiye",
  });
  assert.equal(valOpen.validatedToolCalls.length, 1);
  assert.equal(valOpen.validatedToolCalls[0]?.name, "addToCart");
  assert.equal(valOpen.projectedCartTotal, 36);
  assert.equal(valOpen.suggestedMood, "happy_cart");
  assert.ok(valOpen.quickChipsOverride?.some((c) => c.label === "Aur Kuch Chahiye"));
  assert.ok(valOpen.quickChipsOverride?.some((c) => c.label === "Checkout Karo"));
  console.log("  ✅ (b) openItemOptions auto-rewrites to direct addToCart (₹36 discounted, happy_cart)");

  // (c) Hallucinated variantId + addOn stripped cleanly on no-option item
  const valStrip = validateAndSanitizeToolCalls({
    rawToolCalls: [
      {
        name: "addToCart",
        args: {
          menuItemId: "item-coke",
          itemName: "Packaged Coke 250ml",
          variantId: "fake-large-id",
          addOns: [{ id: "fake-cheese-id", name: "Extra Cheese", price: 50, quantity: 1 }],
          quantity: 1,
        },
      },
    ],
    liveMenu: FIXTURE_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "e08-2", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Ek Coke de do",
  });
  assert.equal(valStrip.validatedToolCalls.length, 1);
  const addCall = valStrip.validatedToolCalls[0]!;
  assert.equal(addCall.name, "addToCart");
  if (addCall.name === "addToCart") {
    assert.equal(addCall.args.variantId, undefined);
    assert.equal(addCall.args.addOns, undefined);
    assert.equal(addCall.args.authoritativeUnitPrice, 36);
  }
  assert.ok(valStrip.validationErrors.some((e) => e.startsWith("HALLUCINATED_VARIANT_STRIPPED")));
  assert.ok(valStrip.validationErrors.some((e) => e.startsWith("HALLUCINATED_ADDON_STRIPPED")));
  console.log("  ✅ (c) Hallucinated variantId and addOns stripped cleanly; real ₹36 price enforced");

  // (d) State machine transitions BROWSING -> CART_UPDATED directly (skipping ITEM_CUSTOMIZATION)
  const sm = evaluateStateTransition({
    previousState: "BROWSING",
    previousHasSeenSummary: false,
    request: {
      sessionId: "e08-3",
      transcript: "Ek Packaged Coke 250ml chahiye",
      history: [],
      cartSnapshot: [
        {
          cartItemId: "c-prev",
          menuItemId: "other-item",
          name: "Margherita",
          addOns: [],
          quantity: 1,
          unitPrice: 199,
          totalPrice: 199,
        },
      ],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "कौन सा साइज़ चाहिए?",
      displayText: "Which size?",
      mood: "speaking",
      toolCalls: valOpen.validatedToolCalls,
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 20,
    },
    menuContext: FIXTURE_MENU,
  });
  assert.equal(sm.nextState, "CART_UPDATED");
  assert.equal(sm.response.mood, "happy_cart");
  assert.ok(sm.response.replyTextHindi.includes("36 रुपये"));
  assert.ok(sm.response.replyTextHindi.includes("235 रुपये")); // 199 + 36
  assert.ok(!/साइज़|small|medium|large|extra cheese/i.test(sm.response.replyTextHindi));
  assert.ok(sm.response.quickChips.some((c) => c.label === "Aur Kuch Chahiye"));
  assert.ok(sm.response.quickChips.some((c) => c.label === "Checkout Karo"));
  console.log("  ✅ (d) BROWSING -> CART_UPDATED directly (skips ITEM_CUSTOMIZATION), reads ₹36 + total ₹235, no size question");

  console.log("\nAll Edge Case #8 (No-Variant Item) tests PASSED!\n");
}

main();
