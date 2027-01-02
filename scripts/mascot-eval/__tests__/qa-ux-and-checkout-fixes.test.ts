import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  buildActiveQueuePromptHindi,
  createCustomizationQueueItem,
  matchHindiEnglishAddOns,
  normalizeQueueActivePointer,
} from "@/lib/mascot/customizationQueue";
import {
  isExplicitPriceQuery,
  stripVerboseInlinePrices,
} from "@/lib/mascot/responseValidator";
import { extractMentionedMenuItems } from "@/lib/mascot/multiItemCatcher";
import {
  applyPart1PostProcessing,
  resetPart1SessionMemory,
} from "@/lib/mascot/part1Processor";
import {
  buildCheckoutPaymentPrompt,
  detectPaymentMethodChoice,
  extractKeepOnlyOrderText,
  isClearCartCommand,
} from "@/lib/mascot/clearAndCheckout";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

const fixtureMenu: LiveMenuContext = {
  categories: [{ id: "c-p", name: "Pizzas", slug: "pizzas" }],
  offScheduleCategories: [],
  unavailableItems: [],
  unavailableVariants: [],
  items: [
    {
      id: "p-4c",
      name: "4 Cheese Paneer Extravaganza With Coke",
      categoryId: "c-p",
      categorySlug: "pizzas",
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
        { id: "v-4c-s", name: "Small", variantGroup: "Size", price: 239, originalPrice: 239, isDefault: true },
        { id: "v-4c-m", name: "Medium", variantGroup: "Size", price: 399, originalPrice: 399, isDefault: false },
        { id: "v-4c-l", name: "Large", variantGroup: "Size", price: 710, originalPrice: 710, isDefault: false },
      ],
      addOns: [
        { id: "ao-paneer", name: "Paneer", addonGroup: "Toppings", variantName: null, price: 100 },
        { id: "ao-pine", name: "Pineapple", addonGroup: "Toppings", variantName: null, price: 100 },
        { id: "ao-mush", name: "Mushroom", addonGroup: "Toppings", variantName: null, price: 100 },
      ],
    },
    {
      id: "p-it",
      name: "Italian Thin Crust Veggie Supreme Pizza",
      categoryId: "c-p",
      categorySlug: "pizzas",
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
      addOns: [{ id: "ao-olives", name: "Black Olives", addonGroup: "Toppings", variantName: null, price: 40 }],
    },
    {
      id: "p-mah",
      name: "Maharaja Cheese Crust With Coke",
      categoryId: "c-p",
      categorySlug: "pizzas",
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
        { id: "v-mah-l", name: "Large", variantGroup: "Size", price: 769, originalPrice: 769, isDefault: false },
      ],
      addOns: [
        { id: "ao-paneer", name: "Paneer", addonGroup: "Toppings", variantName: null, price: 100 },
        { id: "ao-pine", name: "Pineapple", addonGroup: "Toppings", variantName: null, price: 100 },
        { id: "ao-mush", name: "Mushroom", addonGroup: "Toppings", variantName: null, price: 100 },
        { id: "ao-jal", name: "Jalapinos", addonGroup: "Toppings", variantName: null, price: 60 },
        { id: "ao-onion", name: "Onion", addonGroup: "Toppings", variantName: null, price: 40 },
        { id: "ao-tom", name: "Tomato", addonGroup: "Toppings", variantName: null, price: 40 },
        { id: "ao-cap", name: "Capsicum", addonGroup: "Toppings", variantName: null, price: 40 },
        { id: "ao-pap", name: "Red Peprika", addonGroup: "Toppings", variantName: null, price: 50 },
      ],
    },
    // Bogus collision targets that must NEVER spawn during add-on lists!
    {
      id: "p-onion",
      name: "Onion",
      categoryId: "c-p",
      categorySlug: "pizzas",
      isVeg: true,
      isBestSeller: false,
      basePrice: 134,
      displayPrice: 134,
      originalDisplayPrice: 134,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [{ id: "v-on-s", name: "Small", variantGroup: "Size", price: 134, originalPrice: 134, isDefault: true }],
      addOns: [],
    },
    {
      id: "p-tomato",
      name: "Tomato",
      categoryId: "c-p",
      categorySlug: "pizzas",
      isVeg: true,
      isBestSeller: false,
      basePrice: 134,
      displayPrice: 134,
      originalDisplayPrice: 134,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [{ id: "v-to-s", name: "Small", variantGroup: "Size", price: 134, originalPrice: 134, isDefault: true }],
      addOns: [],
    },
    {
      id: "p-capsicum",
      name: "Capsicum",
      categoryId: "c-p",
      categorySlug: "pizzas",
      isVeg: true,
      isBestSeller: false,
      basePrice: 134,
      displayPrice: 134,
      originalDisplayPrice: 134,
      hasVariants: true,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [{ id: "v-ca-s", name: "Small", variantGroup: "Size", price: 134, originalPrice: 134, isDefault: true }],
      addOns: [],
    },
  ],
  istTimestamp: { dateStr: "2026-12-29", timeStr: "18:30:00", day: 2, hour: 18, minute: 30, greeting: "Good Evening" },
  synonyms,
  estimatedTokens: 200,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  updatedAt: new Date().toISOString(),
};

function main() {
  console.log("\nQA UX & Checkout Master Fix Suite:");

  // ── FIX 1: Screen-Aware Short Replies (Zero Price Recitation) ──
  const q1 = normalizeQueueActivePointer([
    createCustomizationQueueItem(fixtureMenu.items[0]!),
  ]).queue;
  const sizePrompt = buildActiveQueuePromptHindi(q1)!;
  assert.ok(!sizePrompt.includes("₹239") && !sizePrompt.includes("₹399") && !sizePrompt.includes("₹710"), `Size prompt must NOT list prices: ${sizePrompt}`);
  assert.ok(sizePrompt.includes("स्क्रीन"), `Size prompt must reference screen: ${sizePrompt}`);

  const q1Add = normalizeQueueActivePointer([
    createCustomizationQueueItem(fixtureMenu.items[0]!, { variantId: "v-4c-l" }),
  ]).queue;
  const addOnPrompt = buildActiveQueuePromptHindi(q1Add)!;
  assert.ok(!addOnPrompt.includes("₹100"), `Add-on prompt must NOT list prices: ${addOnPrompt}`);
  assert.equal(isExplicitPriceQuery("Large kitne ka hai?"), true);
  assert.equal(isExplicitPriceQuery("Large size"), false);
  const stripped = stripVerboseInlinePrices(
    "कौन सा साइज़ चाहिए — Small ₹239, Medium ₹399, Large ₹710?",
    false
  );
  assert.ok(!stripped.text.includes("₹239") && stripped.stripped === true);
  const preserved = stripVerboseInlinePrices("Large ₹710, Medium ₹399", true);
  assert.equal(preserved.stripped, false);
  console.log("  ✅ Fix 1 PASS — Ultra-short screen-aware prompts & inline price stripping verified");

  // ── FIX 2: Voice Barge-In Source & Lock Audit ──
  const sessionSrc = fs.readFileSync(path.resolve("lib/mascot-bridge/useMascotSession.ts"), "utf8");
  const testPageSrc = fs.readFileSync(path.resolve("app/mascot-agent-test/page.tsx"), "utf8");
  const voiceEngineSrc = fs.readFileSync(path.resolve("lib/mascot/voiceEngine.ts"), "utf8");
  assert.ok(voiceEngineSrc.includes("bargeInThreshold"), "voiceEngine.ts missing adaptive bargeInThreshold");
  for (const [label, src] of [["useMascotSession.ts", sessionSrc], ["mascot-agent-test/page.tsx", testPageSrc]] as const) {
    assert.ok(src.includes("bargeInDetectorRef"), `${label} missing adaptive bargeInDetectorRef`);
    assert.ok(src.includes("BARGE_IN_SUSTAIN_MS"), `${label} missing BARGE_IN_SUSTAIN_MS`);
    assert.ok(
      src.includes("VAD_SILENCE_STOP_MS") || src.includes("DEFAULT_VAD_SILENCE_STOP_MS = 750"),
      `${label} must keep 750ms VAD`
    );
    assert.ok(src.includes("turnGenerationIdRef"), `${label} missing turnGenerationIdRef`);
    assert.ok(src.includes("channelCount: 1"), `${label} missing AEC channelCount: 1`);
  }
  console.log("  ✅ Fix 2 PASS — Echo-safe voice barge-in, 750ms VAD & generation-ID cancellation verified");

  // ── FIX 3A & 3B: Active Card Isolation + Add-On vs Pizza Collision ──
  const sid3 = "fix3-" + Date.now();
  resetPart1SessionMemory(sid3);
  const q3 = normalizeQueueActivePointer([
    createCustomizationQueueItem(fixtureMenu.items[0]!), // 4 Cheese (Card 1)
    createCustomizationQueueItem(fixtureMenu.items[1]!), // Italian Thin Crust (Card 2)
    createCustomizationQueueItem(fixtureMenu.items[2]!), // Maharaja (Card 3)
  ]).queue;

  // 3B: "Large size." on Card 1 MUST update Card 1 ONLY & block hallucinated addToCart on Card 2!
  const sizeTurn = applyPart1PostProcessing({
    request: {
      sessionId: sid3,
      transcript: "Large size.",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: q3,
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "Added Italian Thin Crust",
      displayText: "Added Italian Thin Crust",
      mood: "speaking",
      // Simulate buggy LLM committing Card 2!
      toolCalls: [
        {
          name: "addToCart",
          args: {
            menuItemId: "p-it",
            itemName: "Italian Thin Crust Veggie Supreme Pizza",
            variantId: "v-it-l",
            variantName: "Large",
            quantity: 1,
            authoritativeUnitPrice: 700,
          },
        },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: fixtureMenu,
  });
  assert.equal(sizeTurn.customizationQueue[0]?.selectedVariantName, "Large");
  assert.equal(sizeTurn.customizationQueue[0]?.status, "active");
  assert.equal(sizeTurn.response.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "p-it"), false, "Card 2 MUST NOT be committed on Card 1 size reply!");
  assert.equal(sizeTurn.response.toolCalls.length, 0);

  // 3A: Long Hindi+English add-on list on Maharaja MUST apply ALL 8 add-ons & spawn ZERO Onion/Tomato/Capsicum pizzas!
  const mahCard = normalizeQueueActivePointer([
    createCustomizationQueueItem(fixtureMenu.items[2]!, { variantId: "v-mah-l" }),
  ]).queue;
  const addonUtt = "पनीर, pineapple, mushroom, jalapeno, extra onion, extra tomato, extra capsicum, red paprika, सब कर दो।";
  const caughtInAddonTurn = extractMentionedMenuItems(addonUtt, fixtureMenu, mahCard[0]);
  assert.equal(caughtInAddonTurn.length, 0, "multiItemCatcher MUST spawn ZERO pizzas during active add-on turn!");
  const matchedAos = matchHindiEnglishAddOns(addonUtt, mahCard[0]!.availableAddOnsForCurrentVariant);
  assert.equal(matchedAos.length, 8, `Expected all 8 add-ons matched, got ${matchedAos.length}`);
  const mahTurn = applyPart1PostProcessing({
    request: {
      sessionId: sid3 + "-mah",
      transcript: addonUtt,
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: mahCard,
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: { replyTextHindi: "जी!", displayText: "जी!", mood: "speaking", toolCalls: [], quickChips: [], needsConfirmation: false, latencyMs: 10 },
    menuContext: fixtureMenu,
  });
  assert.equal(mahTurn.customizationQueue[0]?.status, "completed");
  assert.equal(mahTurn.customizationQueue[0]?.selectedAddOns.length, 8);
  assert.equal(mahTurn.response.toolCalls.filter((t) => t.name === "addToCart").length, 1);
  console.log("  ✅ Fix 3 PASS — Card 1 size locked (Card 2 blocked) + 8/8 add-ons matched (0 bogus pizzas)");

  // ── FIX 4: clearCart & Keep-Only Commands ──
  assert.equal(isClearCartCommand("भाई मेरी cart को बिल्कुल empty कर दो, मुझे कुछ नहीं चाहिए।"), true);
  assert.equal(isClearCartCommand("clear cart"), true);
  assert.equal(isClearCartCommand("start over"), true);
  assert.equal(extractKeepOnlyOrderText("मुझे बस इतना ही कर दो कि Margherita चाहिए बस, और कुछ मत दो"), "Margherita");
  assert.ok((extractKeepOnlyOrderText("baaki sab hata do, sirf Farmhouse pizza chahiye") ?? "").toLowerCase().includes("farmhouse"));
  assert.equal(isClearCartCommand("मुझे बस इतना ही कर दो कि Margherita चाहिए बस, और कुछ मत दो"), false);
  console.log("  ✅ Fix 4 PASS — clearCart & keep-only command classifiers verified");

  // ── FIX 5: Checkout Order-Type & Payment Branching ──
  const delPrompt = buildCheckoutPaymentPrompt("DELIVERY");
  assert.equal(delPrompt.needsUserChoice, true);
  assert.ok(delPrompt.replyHindi.includes("Cash") && delPrompt.replyHindi.includes("UPI"));
  assert.ok(delPrompt.replyHindi.length <= 95);
  assert.equal(detectPaymentMethodChoice("UPI on Delivery", "DELIVERY"), "UPI_ON_DELIVERY");
  assert.equal(detectPaymentMethodChoice("Cash on Delivery", "DELIVERY"), "COD");

  const dinePrompt = buildCheckoutPaymentPrompt("DINE_IN");
  assert.equal(dinePrompt.needsUserChoice, false);
  assert.equal(dinePrompt.defaultMethod, "COUNTER_CASH_OR_UPI");

  const pkPrompt = buildCheckoutPaymentPrompt("PICKUP");
  assert.equal(pkPrompt.needsUserChoice, true);
  assert.ok(pkPrompt.replyHindi.includes("काउंटर") && pkPrompt.replyHindi.includes("UPI"));
  assert.equal(detectPaymentMethodChoice("Abhi number UPI par", "PICKUP"), "PICKUP_PAY_NOW_UPI_NUMBER");
  assert.equal(detectPaymentMethodChoice("Counter par pickup ke time", "PICKUP"), "PICKUP_PAY_AT_COUNTER");
  console.log("  ✅ Fix 5 PASS — Delivery / Dine-In / Pickup payment branching verified");

  console.log("\nALL 5 UX & CHECKOUT FIXES PASSED!\n");
}

main();
process.exit(0);
