import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  calculateAuthoritativeLinePrice,
  formatAddOnDisplayLabel,
  resolveVariantAddOnPrice,
} from "@/lib/mascot/pricing";
import {
  detectPriceCriteriaFromTranscript,
  resolveMenuCriteriaOrder,
} from "@/lib/mascot/menuQuery";
import {
  applyPart1PostProcessing,
  resetPart1SessionMemory,
} from "@/lib/mascot/part1Processor";
import {
  applyPart2PostProcessing,
  computeReconciledCartSummary,
  hasExplicitCheckoutIntent,
} from "@/lib/mascot/part2Processor";
import {
  createEmptyWorkingMemory,
  formatWorkingMemoryForPrompt,
  resolveReferenceFromMemory,
  updateWorkingMemory,
} from "@/lib/mascot/workingMemory";
import { isChatHistoryEnabled, MASCOT_UI_CONFIG } from "@/lib/mascot/uiConfig";
import {
  consumeConfirmationToken,
  computeCartHash,
  generateMockOrderNumber,
  issueConfirmationToken,
} from "@/lib/mascot/guards";
import { isNaturalOrderConfirmation } from "@/lib/mascot/normalizer";
import { useCartStore } from "@/store/cart";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

const menuFixture: LiveMenuContext = {
  categories: [
    { id: "c-pizza", name: "Pizza", slug: "pizza" },
    { id: "c-bev", name: "Cold Drink", slug: "cold-drink" },
  ],
  offScheduleCategories: [],
  unavailableItems: [],
  unavailableVariants: [],
  items: [
    {
      id: "p-capsicum-blend",
      name: "Capsicum Blend Pizza",
      categoryId: "c-pizza",
      categorySlug: "pizza",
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
      id: "p-four-cheese",
      name: "Four Cheese Extravaganza Pizza",
      categoryId: "c-pizza",
      categorySlug: "pizza",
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
        { id: "v-fc-s", name: "Small", variantGroup: "Size", price: 239, originalPrice: 239, isDefault: true },
        { id: "v-fc-m", name: "Medium", variantGroup: "Size", price: 429, originalPrice: 429, isDefault: false },
        { id: "v-fc-l", name: "Large", variantGroup: "Size", price: 649, originalPrice: 649, isDefault: false },
      ],
      addOns: [
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: "Small", price: 30 },
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: "Medium", price: 50 },
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: "Large", price: 100 },
        { id: "ao-olives", name: "Black Olives", addonGroup: "Toppings", variantName: null, price: 40 },
        { id: "ao-jalapeno", name: "Jalapenos", addonGroup: "Toppings", variantName: null, price: 35 },
        { id: "ao-dip", name: "Cheesy Dip", addonGroup: "Dips", variantName: null, price: 25 },
      ],
    },
    {
      id: "p-maharaja",
      name: "Maharaja Overloaded Extravaganza Pizza",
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
        { id: "v-mah-m", name: "Medium", variantGroup: "Size", price: 549, originalPrice: 549, isDefault: true },
        { id: "v-mah-l", name: "Large", variantGroup: "Size", price: 840, originalPrice: 840, isDefault: false },
      ],
      addOns: [
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Cheese", variantName: "Large", price: 140 },
        { id: "ao-paneer", name: "Paneer", addonGroup: "Toppings", variantName: null, price: 100 },
        { id: "ao-olives", name: "Black Olives", addonGroup: "Toppings", variantName: null, price: 40 },
      ],
    },
    {
      id: "p-farm",
      name: "Farm House",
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
        { id: "ao-olives", name: "Black Olives", addonGroup: "Toppings", variantName: null, price: 40 },
      ],
    },
    {
      id: "d-coke",
      name: "Cold Drink",
      categoryId: "c-bev",
      categorySlug: "cold-drink",
      isVeg: true,
      isBestSeller: false,
      basePrice: 60,
      displayPrice: 60,
      originalDisplayPrice: 60,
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
    timeStr: "17:30:00",
    day: 2,
    hour: 17,
    minute: 30,
    greeting: "Good Evening",
  },
  synonyms,
  estimatedTokens: 250,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  updatedAt: new Date().toISOString(),
};

function main() {
  console.log("\nHello Pizza Cafe — Complete 7-Bug QA Sign-Off Suite:");

  // ── BUG-001: Repetitive Order Confirmation Loop (Critical) ──
  for (const yes of [
    "Yes, confirm and place my order",
    "Haan kar do",
    "Confirm",
    "Done, proceed",
    "Order laga do",
  ]) {
    assert.equal(isNaturalOrderConfirmation(yes), true, `Expected TRUE for "${yes}"`);
  }
  assert.equal(isNaturalOrderConfirmation("No wait, change phone"), false);
  const b1Hash = computeCartHash(
    [
      {
        cartItemId: "ci-1",
        menuItemId: "p-four-cheese",
        name: "Four Cheese Extravaganza Pizza",
        variantId: "v-fc-m",
        variantName: "Medium",
        addOns: [],
        quantity: 1,
        unitPrice: 429,
        totalPrice: 429,
      },
    ],
    { orderType: "PICKUP", phone: "9876543210" }
  );
  const b1Token = issueConfirmationToken("bug001-sess", b1Hash);
  assert.equal(consumeConfirmationToken(b1Token, b1Hash, "bug001-sess").accepted, true);
  assert.equal(consumeConfirmationToken(b1Token, b1Hash, "bug001-sess").accepted, false);
  assert.match(generateMockOrderNumber(new Date("2026-12-29T12:00:00Z"), 501), /^TEST-\d{6}501$/);
  console.log("  ✅ BUG-001 PASS — Loop-free natural confirmation, negative guard, dry-run TEST-YYMMDD501 & duplicate block");

  // ── BUG-002: Toggleable Chat History UI & Permanent Backend Working Memory (High) ──
  let mem = createEmptyWorkingMemory();
  // Turn 1: asks for multiple-addon pizza -> bot recommends Four Cheese Extravaganza Pizza
  mem = updateWorkingMemory({
    memory: mem,
    turnNumber: 1,
    transcript: "I want a pizza with multiple add-ons options, phone 9876543210",
    history: [],
    replyText: "I recommend Four Cheese Extravaganza Pizza with 4 add-ons starting ₹239!",
    toolCalls: [],
    cartSnapshotBefore: [],
    menuContext: menuFixture,
  });
  assert.equal(mem.userPreferences.wantsMultipleAddOns, true);
  assert.equal(mem.lastRecommendedItems[0]?.menuItemId, "p-four-cheese");
  // Turn 15 (past 12-turn cap) -> rollingContextNotes preserves preferences & redacts phone
  const longHistory = Array.from({ length: 12 }, (_, i) => ({
    role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    text: i === 0 ? "Earlier spicy veg preference 9876543210" : `Turn ${i}`,
  }));
  mem = updateWorkingMemory({
    memory: mem,
    turnNumber: 15,
    transcript: "Add the pizza you recommended earlier",
    history: longHistory,
    replyText: "Sure!",
    toolCalls: [],
    cartSnapshotBefore: [],
    menuContext: menuFixture,
  });
  const ref = resolveReferenceFromMemory("Add the pizza you recommended earlier", mem, []);
  assert.equal(ref.recommendedItem?.menuItemId, "p-four-cheese");
  assert.ok(mem.rollingContextNotes.length <= 6 && mem.rollingContextNotes.length > 0);
  assert.equal(mem.rollingContextNotes.some((n) => n.includes("9876543210")), false, "PII phone must be masked in working memory");
  const promptBlock = formatWorkingMemoryForPrompt(mem);
  assert.ok(promptBlock.length <= 520, `Working memory block must stay compact (<=520 chars), got ${promptBlock.length}`);
  // Feature flag toggle verification
  const origFlag = process.env.NEXT_PUBLIC_MASCOT_SHOW_CHAT_HISTORY;
  delete process.env.NEXT_PUBLIC_MASCOT_SHOW_CHAT_HISTORY;
  assert.equal(MASCOT_UI_CONFIG.showChatHistory, true);
  process.env.NEXT_PUBLIC_MASCOT_SHOW_CHAT_HISTORY = "false";
  assert.equal(isChatHistoryEnabled(), false);
  if (origFlag === undefined) delete process.env.NEXT_PUBLIC_MASCOT_SHOW_CHAT_HISTORY;
  else process.env.NEXT_PUBLIC_MASCOT_SHOW_CHAT_HISTORY = origFlag;
  console.log(`  ✅ BUG-002 PASS — Working memory anaphora, >12-turn notes, PII redaction (${promptBlock.length} chars) & single-flag UI toggle`);

  // ── BUG-003: Multi-Step Price-Based Queries (High) ──
  const crit = detectPriceCriteriaFromTranscript(
    "Give me the most expensive pizza on the menu with the most expensive add-ons and double the quantity of those add-ons, and add it to cart."
  );
  assert.ok(crit);
  const resCrit = resolveMenuCriteriaOrder(menuFixture, crit);
  assert.ok(resCrit);
  assert.equal(resCrit.menuItem.id, "p-maharaja");
  assert.equal(resCrit.variantName, "Large");
  assert.equal(resCrit.pricing.addOns[0]?.quantity, 2);
  assert.equal(resCrit.pricing.addOns[1]?.quantity, 2);
  assert.equal(resCrit.pricing.lineTotal, 840 + 140 * 2 + 100 * 2);
  console.log("  ✅ BUG-003 PASS — Deterministic most-expensive pizza + top add-ons ×2 = ₹1320");

  // ── BUG-004: Atomic Cart Replacement, Synced Billing & Anti-Premature Confirmation (Critical) ──
  const capsicumCart = [
    {
      cartItemId: "ci-capsicum-1",
      menuItemId: "p-capsicum-blend",
      name: "Capsicum Blend Pizza",
      addOns: [],
      quantity: 1,
      unitPrice: 120,
      totalPrice: 120,
    },
  ];
  assert.equal(hasExplicitCheckoutIntent("Replace the previous pizza with the newly recommended pizza"), false);
  assert.equal(hasExplicitCheckoutIntent("Bas itna hi, checkout kar do"), true);

  const b4 = applyPart2PostProcessing({
    request: {
      sessionId: "bug004-sess",
      transcript: "Replace the previous pizza with the newly recommended pizza",
      inputSource: "voice",
      history: [],
      cartSnapshot: capsicumCart,
      customerContext: { currentPage: "/menu", hasSeenSummary: true, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "Here is your bill for Capsicum Blend Pizza — confirm?",
      displayText: "Here is your bill for Capsicum Blend Pizza — confirm?",
      mood: "speaking",
      // Simulate buggy LLM emitting premature summary & confirmation during replacement!
      toolCalls: [
        { name: "showOrderSummary", args: {} },
        { name: "requestOrderConfirmation", args: { summaryReadBack: true } },
      ],
      quickChips: [],
      needsConfirmation: true,
      latencyMs: 10,
    },
    menuContext: menuFixture,
    workingMemory: mem,
    customizationQueue: [],
    turnNumber: 3,
  });
  // Assert ALL 4 BUG-004 conditions!
  assert.equal(
    b4.reconciledCart.items.some((i) => i.menuItemId === "p-capsicum-blend"),
    false,
    "Capsicum Blend Pizza MUST be removed"
  );
  assert.equal(b4.customizationQueue.length, 1, "Four Cheese must enter customization queue");
  assert.equal(b4.customizationQueue[0]?.menuItemId, "p-four-cheese");
  assert.equal(b4.customizationQueue[0]?.status, "active");
  assert.equal(b4.response.needsConfirmation, false, "Premature confirmation MUST be blocked");
  assert.equal(
    b4.response.toolCalls.some((t) => t.name === "showOrderSummary" || t.name === "requestOrderConfirmation"),
    false,
    "showOrderSummary / requestOrderConfirmation MUST be hard-blocked"
  );
  assert.equal(b4.burnConfirmationToken, true);

  // Unavailable replacement MUST abort and keep old cart intact!
  const b4Abort = applyPart2PostProcessing({
    request: {
      sessionId: "bug004-abort",
      transcript: "Replace my pizza",
      inputSource: "voice",
      history: [],
      cartSnapshot: capsicumCart,
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "replacing",
      displayText: "replacing",
      mood: "speaking",
      toolCalls: [{ name: "replaceCartItem", args: { oldCartItemId: "ci-capsicum-1", newMenuItemId: "non-existent-item" } }],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
    workingMemory: createEmptyWorkingMemory(),
    customizationQueue: [],
    turnNumber: 1,
  });
  assert.equal(b4Abort.reconciledCart.items.length, 1);
  assert.equal(b4Abort.reconciledCart.items[0]?.menuItemId, "p-capsicum-blend");

  // Atomic Zustand store replaceItem check (once customized)
  useCartStore.getState().clearCart();
  useCartStore.getState().addItem({
    id: "ci-capsicum-1",
    menuItemId: "p-capsicum-blend",
    name: "Capsicum Blend Pizza",
    price: 120,
    quantity: 1,
    totalPrice: 120,
  });
  useCartStore.getState().replaceItem("ci-capsicum-1", {
    id: "ci-fc-1",
    menuItemId: "p-four-cheese",
    name: "Four Cheese Extravaganza Pizza",
    price: 429,
    quantity: 1,
    variant: { id: "v-fc-m", name: "Medium", price: 429 },
    addOns: [{ id: "ao-cheese", name: "Extra Cheese", price: 50, quantity: 1 }],
    totalPrice: 479,
  });
  assert.equal(useCartStore.getState().items.length, 1);
  assert.equal(useCartStore.getState().items[0]?.menuItemId, "p-four-cheese");
  assert.equal(useCartStore.getState().getCartTotal(), 479);
  console.log("  ✅ BUG-004 PASS — Atomic replaceCartItem, synced billing, queue handoff, abort safety & premature confirm block");

  // ── BUG-005: Multi-Item Customization Queue + Unblurred Mascot Z-Index (High) ──
  const sid5 = "bug005-" + Date.now();
  resetPart1SessionMemory(sid5);
  const b5Open = applyPart1PostProcessing({
    request: {
      sessionId: sid5,
      transcript: "Ek large Four Cheese Extravaganza Pizza, ek large Maharaja Overloaded Extravaganza Pizza aur ek Farm House chahiye",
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
        { name: "openItemOptions", args: { menuItemId: "p-four-cheese", itemName: "Four Cheese Extravaganza Pizza" } },
        { name: "openItemOptions", args: { menuItemId: "p-maharaja", itemName: "Maharaja Overloaded Extravaganza Pizza" } },
        { name: "openItemOptions", args: { menuItemId: "p-farm", itemName: "Farm House" } },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });
  assert.equal(b5Open.customizationQueue.length, 3);
  assert.equal(b5Open.customizationQueue[0]?.status, "active");
  assert.equal(b5Open.customizationQueue[0]?.selectedVariantName, "Large");
  const b5Done1 = applyPart1PostProcessing({
    request: {
      sessionId: sid5,
      transcript: "Extra cheese daal do",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: b5Open.customizationQueue,
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: { replyTextHindi: "जी!", displayText: "जी!", mood: "speaking", toolCalls: [], quickChips: [], needsConfirmation: false, latencyMs: 10 },
    menuContext: menuFixture,
  });
  assert.equal(b5Done1.customizationQueue[0]?.status, "completed");
  assert.equal(b5Done1.customizationQueue[1]?.status, "active");

  // Verify z-index layering:
  // - Original manual ItemCustomizationModal restored (z-[100]/z-[101] backdrop-blur-sm centered)
  // - Bunny MascotOverlay (z-[90] unblurred) sits cleanly above MascotVoiceModals (z-[80] blur, z-[85] cards)
  // - VoiceCustomizationOverlay retains default z-[60]/z-[65] for standalone usage
  const overlaySrc = fs.readFileSync(path.resolve("components/mascot/MascotOverlay.tsx"), "utf8");
  const modalsSrc = fs.readFileSync(path.resolve("components/mascot/MascotVoiceModals.tsx"), "utf8");
  const glassSrc = fs.readFileSync(path.resolve("components/mascot/VoiceCustomizationOverlay.tsx"), "utf8");
  const modalSrc = fs.readFileSync(path.resolve("components/menu/ItemCustomizationModal.tsx"), "utf8");
  const histSrc = fs.readFileSync(path.resolve("components/mascot/MascotChatHistory.tsx"), "utf8");
  assert.ok(overlaySrc.includes("z-[90]"), "MascotOverlay must be z-[90] unblurred above voice modal blur/cards");
  assert.ok(modalsSrc.includes("z-[80]") && modalsSrc.includes("z-[85]"), "MascotVoiceModals must layer z-[80] blur beneath z-[85] cards");
  assert.ok(glassSrc.includes("z-[60]") && glassSrc.includes("z-[65]"), "Glass overlay must layer z-[60] blur beneath z-[65] cards");
  assert.ok(modalSrc.includes("z-[100]") && modalSrc.includes("z-[101]") && modalSrc.includes("backdrop-blur-sm") && !modalSrc.includes("md:right-[412px]"));
  assert.ok(histSrc.includes("z-[45]"));
  console.log("  ✅ BUG-005 PASS — 3-card queue, Large pre-fill, tick advance, original manual modal & z-[80]/z-[85]/z-[90] Bunny glass layering");

  // ── BUG-006: Add-On Quantity, Single-Source Pricing & Incompatibility (High) ──
  const fc = menuFixture.items[1]!;
  const doubleLine = calculateAuthoritativeLinePrice({
    menuItem: fc,
    variantId: "v-fc-l",
    selectedAddOns: [
      { addOnId: "ao-cheese", quantity: 2 },
      { addOnId: "ao-olives", quantity: 1 },
      { addOnId: "ao-dip", quantity: 1 },
    ],
    itemQuantity: 1,
  });
  assert.equal(doubleLine.lineTotal, 649 + 100 * 2 + 40 + 25);
  assert.equal(formatAddOnDisplayLabel("Extra Cheese", 2, 100), "Double Extra Cheese ×2 (₹200)");
  assert.equal(resolveVariantAddOnPrice(fc, "Large", "ao-incompatible"), null);
  const rec6 = computeReconciledCartSummary(
    [],
    [
      {
        name: "addToCart",
        args: {
          menuItemId: "p-four-cheese",
          itemName: fc.name,
          variantId: "v-fc-l",
          variantName: "Large",
          addOns: [
            { id: "ao-cheese", name: "Extra Cheese", price: 100, quantity: 2 },
            { id: "ao-olives", name: "Black Olives", price: 40, quantity: 1 },
            { id: "ao-dip", name: "Cheesy Dip", price: 25, quantity: 1 },
          ],
          quantity: 1,
          authoritativeUnitPrice: 649,
        },
      },
    ],
    menuFixture
  );
  assert.equal(rec6.subtotal, doubleLine.lineTotal, "Card total === cart total === reconciled bill subtotal");
  console.log("  ✅ BUG-006 PASS — Double add-on qty, ₹914 single-source parity & incompatible add-on rejection");

  // ── BUG-007: Existing Cart Item Never Deleted During Add-On Edits (Critical) ──
  useCartStore.getState().clearCart();
  useCartStore.getState().addItem({
    id: "b7-line",
    menuItemId: "p-four-cheese",
    name: fc.name,
    price: 429,
    quantity: 1,
    variant: { id: "v-fc-m", name: "Medium", price: 429 },
    addOns: [
      { id: "ao-cheese", name: "Extra Cheese", price: 50, quantity: 1 },
      { id: "ao-olives", name: "Black Olives", price: 40, quantity: 1 },
      { id: "ao-jalapeno", name: "Jalapenos", price: 35, quantity: 1 },
      { id: "ao-dip", name: "Cheesy Dip", price: 25, quantity: 1 },
    ],
    totalPrice: 579,
  });
  // Case A: Add 1 more Extra Cheese in-place
  useCartStore.getState().modifyItemAddOns("b7-line", [{ action: "add", addOnId: "ao-cheese", quantity: 1 }]);
  assert.equal(useCartStore.getState().items.length, 1);
  assert.equal(useCartStore.getState().items[0]?.addOns?.find((a) => a.id === "ao-cheese")?.quantity, 2);
  assert.equal(useCartStore.getState().getCartTotal(), 629);

  // Case B: Delete ONLY 1 add-on (Black Olives), while blocking parent removeFromCart & keeping Extra Cheese!
  const b7Keep = applyPart1PostProcessing({
    request: {
      sessionId: "bug007-sess",
      transcript: "In 4 add-ons mein se black olives hata do, extra cheese aur pizza rehne do",
      inputSource: "voice",
      history: [],
      cartSnapshot: [
        {
          cartItemId: "b7-line",
          menuItemId: "p-four-cheese",
          name: fc.name,
          variantId: "v-fc-m",
          variantName: "Medium",
          addOns: useCartStore.getState().items[0]!.addOns!,
          quantity: 1,
          unitPrice: 429,
          totalPrice: 629,
        },
      ],
      customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
    },
    response: {
      replyTextHindi: "removing",
      displayText: "removing",
      mood: "speaking",
      toolCalls: [{ name: "removeFromCart", args: { cartItemId: "b7-line" } }],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 10,
    },
    menuContext: menuFixture,
  });
  assert.equal(b7Keep.response.toolCalls.some((t) => t.name === "removeFromCart"), false);
  const b7Mod = b7Keep.response.toolCalls.find((t) => t.name === "modifyCartItemAddOns");
  assert.ok(b7Mod);
  assert.equal(b7Mod.args.operations.length, 1);
  assert.equal(b7Mod.args.operations[0]?.addOnId, "ao-olives");
  useCartStore.getState().modifyItemAddOns("b7-line", b7Mod.args.operations);
  assert.equal(useCartStore.getState().items.length, 1, "Parent pizza MUST stay in cart");
  assert.equal(useCartStore.getState().items[0]?.addOns?.length, 3, "Remaining 3 add-ons MUST stay intact");
  assert.equal(useCartStore.getState().getCartTotal(), 589, "629 - 40 = 589");
  console.log("  ✅ BUG-007 PASS — In-place add-on merge & single add-on delete (parent + 3 add-ons kept, ₹589)");

  console.log("\nALL 7/7 BUG REGRESSION CHECKS PASSED!\n");
}

main();
process.exit(0);
