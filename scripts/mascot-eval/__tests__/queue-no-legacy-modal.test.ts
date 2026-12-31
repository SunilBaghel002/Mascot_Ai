import assert from "node:assert/strict";
import {
  applyPart1PostProcessing,
  resetPart1SessionMemory,
} from "@/lib/mascot/part1Processor";
import { catchDroppedMultiItems } from "@/lib/mascot/multiItemCatcher";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

const menuFixture: LiveMenuContext = {
  categories: [
    { id: "c-prem", name: "Premium Pizzas", slug: "premium-pizzas-d84c8ca8" },
  ],
  offScheduleCategories: [],
  unavailableItems: [],
  unavailableVariants: [],
  items: [
    {
      id: "p-mah",
      name: "Maharaja Cheese Crust With Coke",
      categoryId: "c-prem",
      categorySlug: "premium-pizzas-d84c8ca8",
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
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: "Medium", price: 50 },
        { id: "ao-paneer", name: "Paneer", addonGroup: "Toppings", variantName: "Medium", price: 45 },
      ],
    },
    {
      id: "p-it",
      name: "Italian Thin Crust Veggie Supreme Pizza",
      categoryId: "c-prem",
      categorySlug: "premium-pizzas-d84c8ca8",
      isVeg: true,
      isBestSeller: false,
      basePrice: 449,
      displayPrice: 449,
      originalDisplayPrice: 449,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [
        { id: "v-it-m", name: "Medium", variantGroup: "Size", price: 449, originalPrice: 449, isDefault: true },
        { id: "v-it-l", name: "Large", variantGroup: "Size", price: 700, originalPrice: 700, isDefault: false },
      ],
      addOns: [
        { id: "ao-olives", name: "Black Olives", addonGroup: "Toppings", variantName: null, price: 40 },
      ],
    },
  ],
  istTimestamp: {
    dateStr: "2026-12-29",
    timeStr: "18:45:00",
    day: 2,
    hour: 18,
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
  console.log("\nQueue & No-Legacy-Modal Hotfix Test (Exact Screenshot Flow):");
  const sid = "hotfix-modal-" + Date.now();
  resetPart1SessionMemory(sid);

  // ── TURN 1: "1 Maharaja cheese crust with Coke, 1 Italian thin crust veggie pizza." ──
  const t1Part1 = applyPart1PostProcessing({
    request: {
      sessionId: sid,
      transcript: "1 Maharaja cheese crust with Coke, 1 Italian thin crust veggie pizza.",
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
        { name: "openItemOptions", args: { menuItemId: "p-mah", itemName: "Maharaja Cheese Crust With Coke" } },
        { name: "openItemOptions", args: { menuItemId: "p-it", itemName: "Italian Thin Crust Veggie Supreme Pizza" } },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });
  const t1 = catchDroppedMultiItems({
    transcript: "1 Maharaja cheese crust with Coke, 1 Italian thin crust veggie pizza.",
    toolCalls: t1Part1.response.toolCalls,
    customizationQueue: t1Part1.customizationQueue,
    cartSnapshot: [],
    menuContext: menuFixture,
    currentReplyHindi: t1Part1.response.replyTextHindi,
    currentDisplayText: t1Part1.response.displayText,
  });

  assert.equal(t1.customizationQueue.length, 2, "Must queue both pizzas");
  assert.equal(t1.customizationQueue[0]?.menuItemId, "p-mah");
  assert.equal(t1.customizationQueue[0]?.status, "active");
  assert.equal(t1.customizationQueue[1]?.menuItemId, "p-it");
  assert.equal(t1.customizationQueue[1]?.status, "pending");
  assert.equal(
    t1.toolCalls.some((t) => t.name === "openItemOptions"),
    false,
    "MUST emit ZERO openItemOptions when customizationQueue is active"
  );
  console.log("  ✅ Turn 1 PASS — 2 cards queued (Maharaja active, Italian pending), ZERO openItemOptions");

  // ── TURN 2: "1 medium kar do." (Simulate buggy Gemini bypassing queue AND emitting openItemOptions!) ──
  const t2 = applyPart1PostProcessing({
    request: {
      sessionId: sid,
      transcript: "1 medium kar do.",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: t1.customizationQueue,
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "Added Maharaja!",
      displayText: "Added Maharaja!",
      mood: "speaking",
      // Exact live failure: Gemini called raw addToCart for Maharaja + openItemOptions for Italian Thin Crust!
      toolCalls: [
        {
          name: "addToCart",
          args: {
            menuItemId: "p-mah",
            itemName: "Maharaja Cheese Crust With Coke",
            variantId: "v-mah-m",
            variantName: "Medium",
            quantity: 1,
            authoritativeUnitPrice: 429,
          },
        },
        {
          name: "openItemOptions",
          args: {
            menuItemId: "p-it",
            itemName: "Italian Thin Crust Veggie Supreme Pizza",
          },
        },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });

  assert.equal(t2.customizationQueue[0]?.selectedVariantName, "Medium");
  assert.equal(t2.customizationQueue[0]?.needsVariant, false);
  assert.equal(t2.customizationQueue[0]?.needsAddOnCheck, true);
  assert.equal(t2.customizationQueue[0]?.status, "active", "Card 1 MUST stay active for add-on check");
  assert.equal(
    t2.response.toolCalls.some((t) => t.name === "openItemOptions"),
    false,
    "Legacy openItemOptions MUST be suppressed!"
  );
  assert.equal(
    t2.response.toolCalls.some((t) => t.name === "addToCart"),
    false,
    "Raw Gemini addToCart bypassing add-ons MUST be blocked!"
  );
  assert.ok(
    /add-ons|टॉपिंग्स|ज़्यादातर|डलवाएँ/.test(t2.response.replyTextHindi),
    `Expected add-on/topping suggestion prompt, got: ${t2.response.replyTextHindi}`
  );
  assert.ok(!t2.response.replyTextHindi.includes("कौन सा साइज़"), "MUST NOT re-ask size!");
  console.log("  ✅ Turn 2 PASS — Medium set on Card 1, raw addToCart & openItemOptions blocked, add-ons asked");

  // ── TURN 3: "Bina add-on ke jodh do" ──
  const t3 = applyPart1PostProcessing({
    request: {
      sessionId: sid,
      transcript: "Bina add-on ke jodh do",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: t2.customizationQueue,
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

  assert.equal(t3.customizationQueue[0]?.status, "completed", "Card 1 MUST be completed (1/2 Done)");
  assert.equal(t3.customizationQueue[1]?.status, "active", "Card 2 MUST auto-advance to active (2/2)");
  const addedMah = t3.response.toolCalls.filter((t) => t.name === "addToCart");
  assert.equal(addedMah.length, 1);
  assert.equal(addedMah[0]?.args.menuItemId, "p-mah");
  assert.equal(addedMah[0]?.args.variantName, "Medium");
  assert.equal(addedMah[0]?.args.authoritativeUnitPrice, 429);
  assert.ok(
    /अगले\s+पिज़्ज़ा|साइज़|Italian Thin Crust/.test(t3.response.replyTextHindi),
    `Expected ultra-short next-card size prompt, got: ${t3.response.replyTextHindi}`
  );
  assert.ok(t3.response.replyTextHindi.length <= 95);
  const chipLabels = t3.response.quickChips.map((c) => c.label);
  assert.deepEqual(chipLabels, ["Medium", "Large"], `Expected ONLY Medium/Large chips for Card 2, got ${JSON.stringify(chipLabels)}`);
  console.log("  ✅ Turn 3 PASS — Card 1 completed (₹429), Card 2 active with [Medium, Large] chips only");

  // ── Single-item voice order also uses dock (ZERO legacy openItemOptions!) ──
  const sidSingle = "hotfix-single-" + Date.now();
  resetPart1SessionMemory(sidSingle);
  const ts = applyPart1PostProcessing({
    request: {
      sessionId: sidSingle,
      transcript: "Ek Maharaja cheese crust pizza chahiye",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "जी!",
      displayText: "जी!",
      mood: "speaking",
      toolCalls: [{ name: "openItemOptions", args: { menuItemId: "p-mah", itemName: "Maharaja Cheese Crust With Coke" } }],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });
  assert.equal(ts.customizationQueue.length, 1);
  assert.equal(ts.response.toolCalls.some((t) => t.name === "openItemOptions"), false);
  console.log("  ✅ Single customizable item routed to dock (ZERO legacy modal)");

  console.log("\nALL QUEUE & NO-LEGACY-MODAL HOTFIX TESTS PASSED!\n");
}

main();
process.exit(0);
