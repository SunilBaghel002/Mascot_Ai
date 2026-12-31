import assert from "node:assert/strict";
import {
  applyPart1PostProcessing,
  resetPart1SessionMemory,
} from "@/lib/mascot/part1Processor";
import { matchAddOnsForActiveCard } from "@/lib/mascot/customizationQueue";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

const menuFixture: LiveMenuContext = {
  categories: [{ id: "c-prem", name: "Premium Pizzas", slug: "premium-pizzas" }],
  offScheduleCategories: [],
  unavailableItems: [],
  unavailableVariants: [],
  items: [
    {
      id: "p-punjabi",
      name: "Punjabi Paneer Masala Pizza With Coke",
      categoryId: "c-prem",
      categorySlug: "premium-pizzas",
      isVeg: true,
      isBestSeller: true,
      basePrice: 239,
      displayPrice: 239,
      originalDisplayPrice: 239,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "v-pun-s", name: "Small", variantGroup: "Size", price: 239, originalPrice: 239, isDefault: true },
        { id: "v-pun-m", name: "Medium", variantGroup: "Size", price: 399, originalPrice: 399, isDefault: false },
        { id: "v-pun-l", name: "Large", variantGroup: "Size", price: 710, originalPrice: 710, isDefault: false },
      ],
      addOns: [
        { id: "ao-paneer", name: "Paneer", addonGroup: "Toppings", variantName: "Large", price: 100 },
        { id: "ao-pine", name: "Pineapple", addonGroup: "Toppings", variantName: "Large", price: 100 },
        { id: "ao-mush", name: "Mushroom", addonGroup: "Toppings", variantName: "Large", price: 100 },
        { id: "ao-jal", name: "Jalapinos", addonGroup: "Toppings", variantName: "Large", price: 60 },
      ],
    },
    {
      id: "p-mah",
      name: "Maharaja Cheese Crust With Coke",
      categoryId: "c-prem",
      categorySlug: "premium-pizzas",
      isVeg: true,
      isBestSeller: true,
      basePrice: 259,
      displayPrice: 259,
      originalDisplayPrice: 259,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "v-mah-s", name: "Small", variantGroup: "Size", price: 259, originalPrice: 259, isDefault: true },
        { id: "v-mah-m", name: "Medium", variantGroup: "Size", price: 429, originalPrice: 429, isDefault: false },
        { id: "v-mah-l", name: "Large", variantGroup: "Size", price: 769, originalPrice: 769, isDefault: false },
      ],
      addOns: [
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: null, price: 60 },
      ],
    },
  ],
  istTimestamp: { dateStr: "2026-12-29", timeStr: "19:10:00", day: 2, hour: 19, minute: 10, greeting: "Good Evening" },
  synonyms,
  estimatedTokens: 200,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  updatedAt: new Date().toISOString(),
};

function main() {
  console.log("\nActive-Card Devanagari Add-On & Variant Inheritance Test:");
  const sid = "dev-addon-" + Date.now();
  resetPart1SessionMemory(sid);

  // Turn 1: "1 Punjabi Paneer Masala Pizza With Coke, 1 Maharaja Cheese Crust With Coke"
  const t1 = applyPart1PostProcessing({
    request: {
      sessionId: sid,
      transcript: "1 Punjabi Paneer Masala Pizza With Coke, 1 Maharaja Cheese Crust With Coke",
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
        { name: "openItemOptions", args: { menuItemId: "p-punjabi", itemName: "Punjabi Paneer Masala Pizza With Coke" } },
        { name: "openItemOptions", args: { menuItemId: "p-mah", itemName: "Maharaja Cheese Crust With Coke" } },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });
  assert.equal(t1.customizationQueue.length, 2);
  assert.equal(t1.customizationQueue[0]?.status, "active");
  assert.equal(t1.customizationQueue[1]?.status, "pending");
  console.log("  ✅ Turn 1 PASS — 2 cards queued, Card 1 Punjabi Paneer active");

  // Turn 2: "710 वाला large कर दो।"
  const t2 = applyPart1PostProcessing({
    request: {
      sessionId: sid,
      transcript: "710 वाला large कर दो।",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: t1.customizationQueue,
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
  assert.equal(t2.customizationQueue[0]?.selectedVariantName, "Large");
  assert.equal(t2.customizationQueue[0]?.authoritativeLineTotal, 710);
  assert.equal(t2.customizationQueue[0]?.needsVariant, false);
  assert.equal(t2.customizationQueue[0]?.needsAddOnCheck, true);
  assert.equal(t2.response.quickChips.some((c) => c.label === "Small" || c.label === "Medium"), false, "NEVER emit Small/Medium chips once Large is chosen!");
  console.log("  ✅ Turn 2 PASS — Large ₹710 locked, needsVariant=false, needsAddOnCheck=true");

  // Turn 3: "पनीर pineapple mushroom add on कर दो।" (even if Gemini emits buggy openItemOptions for Card 1!)
  const matched = matchAddOnsForActiveCard(
    "पनीर pineapple mushroom add on कर दो।",
    t2.customizationQueue[0]!.availableAddOnsForCurrentVariant
  );
  assert.equal(matched.length, 3, `Expected 3 matched add-ons, got ${matched.length}`);

  const t3 = applyPart1PostProcessing({
    request: {
      sessionId: sid,
      transcript: "पनीर pineapple mushroom add on कर दो।",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: t2.customizationQueue,
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "कौन सा साइज़ चाहिए?",
      displayText: "कौन सा साइज़ चाहिए?",
      mood: "speaking",
      toolCalls: [{ name: "openItemOptions", args: { menuItemId: "p-punjabi", itemName: "Punjabi Paneer Masala Pizza With Coke" } }],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });
  assert.equal(t3.customizationQueue[0]?.status, "completed", "Card 1 MUST complete (1/2 Done)");
  assert.equal(t3.customizationQueue[0]?.selectedAddOns.length, 3);
  assert.equal(t3.customizationQueue[0]?.authoritativeLineTotal, 1010, "Large 710 + 100 + 100 + 100 = 1010");
  assert.equal(t3.customizationQueue[1]?.status, "active", "Card 2 MUST auto-advance to active");
  const addCall = t3.response.toolCalls.find((t) => t.name === "addToCart");
  assert.ok(addCall);
  assert.equal(addCall.args.variantName, "Large");
  assert.equal(addCall.args.authoritativeUnitPrice, 710);
  assert.equal(addCall.args.addOns?.length, 3);
  assert.ok(
    /अगले\s+पिज़्ज़ा|साइज़|Maharaja/i.test(t3.response.replyTextHindi),
    `Must ask Card 2 size next, got: ${t3.response.replyTextHindi}`
  );
  assert.ok(t3.response.replyTextHindi.length <= 95, "Must be ultra-short micro-reply");
  assert.ok(!t3.response.replyTextHindi.includes("₹239") && !t3.response.replyTextHindi.includes("₹399"), "Must stay screen-aware (no price list)");
  assert.deepEqual(t3.response.quickChips.map((c) => c.label), ["Small", "Medium", "Large"]);
  console.log("  ✅ Turn 3 PASS — Card 1 Large + 3 add-ons = ₹1010 completed, Card 2 Maharaja active with size chips");

  console.log("\nALL ACTIVE-CARD DEVANAGARI ADD-ON TESTS PASSED!\n");
}

main();
process.exit(0);
