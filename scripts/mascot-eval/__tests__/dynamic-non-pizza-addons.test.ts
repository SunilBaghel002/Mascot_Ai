import assert from "node:assert/strict";
import {
  buildActiveQueuePromptHindi,
  buildQueueQuickChips,
  buildToppingSuggestionPrompt,
  createCustomizationQueueItem,
  normalizeQueueActivePointer,
} from "@/lib/mascot/customizationQueue";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import { splitOrderClauses } from "@/lib/mascot/multiItemCatcher";
import { applyPart1PostProcessing, resetPart1SessionMemory } from "@/lib/mascot/part1Processor";
import { isAdditionalUpsellAddOn, partitionItemAddOns } from "@/lib/mascot/pricing";

type LiveMenuItem = LiveMenuContext["items"][number];

function makeItem(overrides: Partial<LiveMenuItem> & Pick<LiveMenuItem, "id" | "name" | "categorySlug">): LiveMenuItem {
  return {
    categoryId: overrides.categorySlug,
    isVeg: true,
    isBestSeller: false,
    basePrice: 120,
    displayPrice: 120,
    originalDisplayPrice: 120,
    hasVariants: false,
    hasAddOns: false,
    hasCustomization: false,
    requiresCustomization: false,
    optionsSource: "db",
    variants: [],
    addOns: [],
    ...overrides,
  };
}

function main() {
  console.log("\nDynamic Non-Pizza Customizations vs Additional Pairings Suite:");

  // 1. Classifier separates cross-sell items from true customizations
  for (const name of ["Ice Cream", "Oreo", "Kit Kat", "Brownie", "Add Small Fries + Masala Coke", "Cold Coffee"]) {
    assert.equal(isAdditionalUpsellAddOn({ name, addonGroup: "Add On" }), true, `"${name}" must be additional`);
  }
  assert.equal(
    isAdditionalUpsellAddOn({ name: "Sprinkles", addonGroup: "Add On cold" }),
    true,
    `"Add On cold" group must be additional`
  );
  for (const name of ["Cheese Slice", "Extra Cheese", "Jalapeno", "Black Olives", "Paneer", "Butter"]) {
    assert.equal(isAdditionalUpsellAddOn({ name, addonGroup: "Extras" }), false, `"${name}" must be a real customization`);
  }
  const split = partitionItemAddOns([
    { name: "Cheese Slice", addonGroup: "Cheese Slice" },
    { name: "Ice Cream", addonGroup: "Add On" },
    { name: "Add Small Fries + Masala Coke", addonGroup: "Cheese Slice" },
  ]);
  assert.equal(split.customizations.length, 1);
  assert.equal(split.customizations[0]!.name, "Cheese Slice");
  assert.equal(split.additionals.length, 2);
  console.log("  ✅ 1. Classifier separates Cheese Slice/toppings from Ice Cream/Oreo/Fries+Coke");

  // 2. Burger with ONLY Ice Cream / Oreo / Kit Kat / Fries+Coke -> direct addToCart, ZERO card!
  const friesBurger = makeItem({
    id: "burger-upsell-only",
    name: "Crispy Aloo Tikki Burger",
    categorySlug: "classic-burgers-655556cf",
    basePrice: 89,
    displayPrice: 89,
    originalDisplayPrice: 89,
    hasAddOns: true,
    addOns: [
      { id: "ao-ice", name: "Ice Cream", price: 30, addonGroup: "Add On", variantName: null },
      { id: "ao-oreo", name: "Oreo", price: 20, addonGroup: "Add On", variantName: null },
      { id: "ao-kit", name: "Kit Kat", price: 20, addonGroup: "Add On", variantName: null },
    ],
  });
  const cheeseBurger = makeItem({
    id: "burger-cheese",
    name: "Classic Veg Burger",
    categorySlug: "classic-burgers-655556cf",
    basePrice: 109,
    displayPrice: 109,
    originalDisplayPrice: 109,
    hasAddOns: true,
    hasCustomization: true,
    requiresCustomization: true,
    addOns: [
      { id: "ao-cs", name: "Cheese Slice", price: 20, addonGroup: "Cheese Slice", variantName: null },
      { id: "ao-ice", name: "Ice Cream", price: 30, addonGroup: "Extras", variantName: null },
      { id: "ao-combo", name: "Add Small Fries + Masala Coke", price: 99, addonGroup: "Extras", variantName: null },
    ],
  });
  const momos = makeItem({
    id: "momo-fried",
    name: "Fried Veg Momos",
    categorySlug: "momos-d1380f7a",
    basePrice: 89,
    displayPrice: 89,
    originalDisplayPrice: 89,
    hasVariants: true,
    hasCustomization: true,
    requiresCustomization: true,
    variants: [
      { id: "m-half", name: "Half (5 Pcs)", variantGroup: "Quantity", price: 89, originalPrice: 89, isDefault: true },
      { id: "m-full", name: "Full (10 Pcs)", variantGroup: "Quantity", price: 149, originalPrice: 149, isDefault: false },
    ],
  });
  const menu: LiveMenuContext = {
    items: [friesBurger, cheeseBurger, momos],
    categories: [
      { id: "c1", name: "Classic Burgers", slug: "classic-burgers-655556cf" },
      { id: "c2", name: "Momos", slug: "momos-d1380f7a" },
    ],
    unavailableItems: [],
    offScheduleCategories: [],
    loadedAt: new Date().toISOString(),
    menuText: "",
    discounts: [],
    istTimestamp: {
      dateStr: "2026-12-31",
      timeStr: "21:40",
      day: 4,
      hour: 21,
      minute: 40,
      greeting: "Good Evening",
    },
    ttlExpiresAt: Date.now() + 60_000,
    source: "fresh",
  } as unknown as LiveMenuContext;

  const sid1 = "dyn-upsell-only";
  resetPart1SessionMemory(sid1);
  const res1 = applyPart1PostProcessing({
    menuContext: menu,
    request: {
      sessionId: sid1,
      transcript: "1 crispy aloo tikki burger de do",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "बर्गर के ऑप्शन चुन लीजिए।",
      displayText: "बर्गर के ऑप्शन चुन लीजिए।",
      mood: "speaking",
      toolCalls: [{ name: "openItemOptions", args: { menuItemId: friesBurger.id, itemName: friesBurger.name } }],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
  });
  assert.equal(res1.customizationQueue.length, 0, "Upsell-only burger must NOT open customization card!");
  assert.ok(
    res1.response.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === friesBurger.id),
    "Upsell-only burger must convert directly to addToCart!"
  );
  console.log(`  ✅ 2. Upsell-only burger added directly (0 fake cards): ${res1.response.replyTextHindi}`);

  // 3. Burger WITH Cheese Slice + Ice Cream + Fries+Coke -> suggests ONLY Cheese Slice!
  const cbCard = createCustomizationQueueItem(cheeseBurger, { itemQuantity: 1 });
  assert.equal(cbCard.needsAddOnCheck, true);
  const cbPrompt = buildToppingSuggestionPrompt(cbCard.availableAddOnsForCurrentVariant);
  assert.ok(cbPrompt.includes("Cheese Slice"), `Expected Cheese Slice suggestion, got: ${cbPrompt}`);
  assert.equal(/Ice Cream|Fries|Coke|Oreo/i.test(cbPrompt), false, `Must NEVER suggest upsell items as toppings: ${cbPrompt}`);
  const cbQueue = normalizeQueueActivePointer([cbCard]).queue;
  const cbChips = buildQueueQuickChips(cbQueue);
  assert.equal(cbChips.some((c) => /Ice Cream|Fries|Coke|Oreo/i.test(c.label)), false, "Chips must NOT show upsell pairings as toppings");
  console.log(`  ✅ 3. Cheese Slice burger suggestion clean: ${cbPrompt}`);

  // 4. Mixed Burger + Momos -> Burger added directly, Momos queued, NO hardcoded "ड्रिंक" or "पिज़्ज़ा"!
  const sid2 = "dyn-mixed-burger-momo";
  resetPart1SessionMemory(sid2);
  const res2 = applyPart1PostProcessing({
    menuContext: menu,
    request: {
      sessionId: sid2,
      transcript: "1 crispy aloo tikki burger और 1 fried veg momos",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "देखता हूँ।",
      displayText: "देखता हूँ।",
      mood: "speaking",
      toolCalls: [
        { name: "openItemOptions", args: { menuItemId: friesBurger.id, itemName: friesBurger.name } },
        { name: "openItemOptions", args: { menuItemId: momos.id, itemName: momos.name } },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
  });
  assert.ok(res2.response.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === friesBurger.id));
  assert.equal(res2.customizationQueue.length, 1);
  assert.equal(res2.customizationQueue[0]!.menuItemId, momos.id);
  assert.equal(/ड्रिंक|पिज़्ज़ा/.test(res2.response.replyTextHindi), false, `Reply must be dynamic, got: ${res2.response.replyTextHindi}`);
  assert.ok(res2.response.replyTextHindi.includes("Crispy Aloo Tikki Burger"));
  console.log(`  ✅ 4. Mixed Burger+Momos dynamic reply: ${res2.response.replyTextHindi}`);

  // 5. Dynamic multi-item prompt has zero hardcoded "पिज़्ज़ा"
  const qPrompt = buildActiveQueuePromptHindi(
    normalizeQueueActivePointer([createCustomizationQueueItem(cheeseBurger), createCustomizationQueueItem(momos)]).queue
  );
  assert.ok(qPrompt && !/पिज़्ज़ा/.test(qPrompt), `Expected category-dynamic prompt, got: ${qPrompt}`);
  console.log(`  ✅ 5. Category-dynamic queue prompt: ${qPrompt}`);

  // 6. Devanagari unpunctuated multi-item splitting
  const clauses = splitOrderClauses("1 बर्गर 1 मोमो 1 कोल्ड कॉफ़ी");
  assert.equal(clauses.length, 3, `Expected 3 Devanagari clauses, got: ${JSON.stringify(clauses)}`);
  console.log(`  ✅ 6. Devanagari multi-item split: ${JSON.stringify(clauses)}`);

  // 7. Screenshot flow: "हाँ जी, 1 चीज़ 1 चीज़ slice कर दीजिए।" attaches Cheese Slice & strips stray modifyCartItemAddOns
  const sid3 = "dyn-cheese-slice-active";
  resetPart1SessionMemory(sid3);
  const res3 = applyPart1PostProcessing({
    menuContext: menu,
    request: {
      sessionId: sid3,
      transcript: "हाँ जी, 1 चीज़ 1 चीज़ slice कर दीजिए।",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: cbQueue,
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "हो गया, टॉपिंग्स अपडेट कर दी हैं! कुछ और बदलना है?",
      displayText: "हो गया, टॉपिंग्स अपडेट कर दी हैं! कुछ और बदलना है?",
      mood: "speaking",
      toolCalls: [
        {
          name: "modifyCartItemAddOns",
          args: { menuItemId: cheeseBurger.id, operations: [{ action: "add", addOnId: "ao-cs", quantity: 1 }] },
        },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
  });
  const burgerAdd = res3.response.toolCalls.find((t) => t.name === "addToCart");
  assert.ok(burgerAdd, "Expected addToCart with Cheese Slice");
  assert.ok(burgerAdd.args.addOns?.some((a) => a.name === "Cheese Slice"), "Cheese Slice MUST be attached!");
  assert.equal(res3.response.toolCalls.some((t) => t.name === "modifyCartItemAddOns"), false, "Stray modifyCartItemAddOns must be stripped");
  assert.ok(res3.response.replyTextHindi.includes("Cheese Slice"), `Reply should confirm Cheese Slice, got: ${res3.response.replyTextHindi}`);
  console.log(`  ✅ 7. Active-card '1 चीज़ 1 चीज़ slice' attached Cheese Slice: ${res3.response.replyTextHindi}`);

  // 8. Cart-status check & numbered-prefix sentence guard (never truncates at "1.")
  const { evaluateStateTransition } = require("@/lib/mascot/stateMachine") as typeof import("@/lib/mascot/stateMachine");
  const { enforceShortReply } = require("@/lib/mascot/responseValidator") as typeof import("@/lib/mascot/responseValidator");
  const smStatus = evaluateStateTransition({
    previousState: "CART_UPDATED",
    previousHasSeenSummary: false,
    menuContext: menu,
    request: {
      sessionId: "status-check-test",
      transcript: "मैंने आपसे cheese slice add करने के लिए बोला, क्या आपने burger में add कर दी थी वो?",
      inputSource: "voice",
      history: [],
      cartSnapshot: [
        {
          cartItemId: "cart-b1",
          menuItemId: cheeseBurger.id,
          name: "Aloo Tikki Burger",
          addOns: [],
          quantity: 1,
          unitPrice: 65,
          totalPrice: 65,
        },
      ],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "हाँ जी!",
      displayText: "हाँ जी!",
      mood: "speaking",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
  });
  assert.ok(
    smStatus.response.replyTextHindi.includes("नहीं जुड़ी थी") &&
      smStatus.response.replyTextHindi.includes("Cheese Slice"),
    `Expected honest missing-addon reply, got: ${smStatus.response.replyTextHindi}`
  );
  const shortSafe = enforceShortReply("हाँ जी, Cheese Slice उपलब्ध है! क्या इसे 1. Solo Burger के साथ जोड़ दूँ?", 2, 160);
  assert.ok(shortSafe.text.includes("Solo Burger"), `Numbered item prefix must NOT split sentence: ${shortSafe.text}`);
  console.log(`  ✅ 8. Honest cart-status reply + safe '1. Solo Burger' sentence split: ${smStatus.response.replyTextHindi}`);

  console.log("\nALL DYNAMIC NON-PIZZA TESTS PASSED!\n");
}

main();
process.exit(0);
