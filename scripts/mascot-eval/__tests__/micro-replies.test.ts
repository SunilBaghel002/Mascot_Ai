import assert from "node:assert/strict";
import {
  compressSpokenReply,
  PAYMENT_HONESTY_REPLY,
  userAskedForDetails,
} from "@/lib/mascot/responseValidator";
import { CLEAR_CART_REPLY_HINDI, buildCheckoutPaymentPrompt } from "@/lib/mascot/clearAndCheckout";
import { evaluateDeterministicCheckout, createInitialCheckoutFlow } from "@/lib/mascot/checkoutFlow";
import {
  buildActiveQueuePromptHindi,
  createCustomizationQueueItem,
  normalizeQueueActivePointer,
} from "@/lib/mascot/customizationQueue";
import { applyPart1PostProcessing, resetPart1SessionMemory } from "@/lib/mascot/part1Processor";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import type { MascotChatResponse } from "@/types/mascot";

type LiveMenuItem = LiveMenuContext["items"][number];

function makePizza(id: string, name: string, prices: [number, number, number]): LiveMenuItem {
  return {
    id,
    name,
    description: "",
    categoryId: "cat-pizza",
    categorySlug: "pizzas-d0f99a5e",
    categoryName: "Pizzas",
    isVeg: true,
    isAvailable: true,
    hasVariants: true,
    hasAddOns: true,
    requiresCustomization: true,
    basePrice: prices[0],
    displayPrice: prices[0],
    discountPercent: 0,
    variants: [
      { id: `${id}-sm`, name: "Small", price: prices[0], originalPrice: prices[0], isAvailable: true },
      { id: `${id}-md`, name: "Medium", price: prices[1], originalPrice: prices[1], isAvailable: true },
      { id: `${id}-lg`, name: "Large", price: prices[2], originalPrice: prices[2], isAvailable: true },
    ],
    addOns: [
      { id: "ao-paneer", name: "Paneer", price: 50, group: "EXTRA ADD-ONS", variantName: null },
      { id: "ao-pineapple", name: "Pineapple", price: 50, group: "EXTRA ADD-ONS", variantName: null },
      { id: "ao-mushroom", name: "Mushroom", price: 50, group: "EXTRA ADD-ONS", variantName: null },
    ],
  } as unknown as LiveMenuItem;
}

function buildMenu(): LiveMenuContext {
  return {
    items: [
      makePizza("p1", "Punjabi Paneer Masala Pizza With Coke", [239, 399, 710]),
      makePizza("p2", "Maharaja Cheese Crust With Coke", [259, 429, 769]),
    ],
    categories: [{ id: "cat-pizza", slug: "pizzas-d0f99a5e", name: "Pizzas" }],
    unavailableItems: [],
    offScheduleCategories: [],
    loadedAt: new Date().toISOString(),
    menuText: "",
  } as unknown as LiveMenuContext;
}

function main() {
  console.log("\nMicro-Replies ('Zero Kala Chitta') Verification Suite:");
  const menu = buildMenu();

  // 1. Routine template length & zero-price/topping checks
  const q2 = normalizeQueueActivePointer([
    createCustomizationQueueItem(menu.items[0]!, { itemQuantity: 1 }),
    createCustomizationQueueItem(menu.items[1]!, { itemQuantity: 1 }),
  ]).queue;
  const queuedPrompt = buildActiveQueuePromptHindi(q2)!;
  assert.ok(queuedPrompt.length <= 95, `Queued prompt too long (${queuedPrompt.length}): ${queuedPrompt}`);
  assert.equal(/₹/.test(queuedPrompt), false, "Queued prompt must NOT recite ₹ prices");
  console.log(`  ✅ Queued Card 1 (${queuedPrompt.length}c): ${queuedPrompt}`);

  // 2. Size selected -> add-on prompt
  const sid1 = "micro-size";
  resetPart1SessionMemory(sid1);
  const sizeRes = applyPart1PostProcessing({
    menuContext: menu,
    response: {
      replyTextHindi: "Large select ho gaya",
      displayText: "Large select ho gaya",
      mood: "speaking",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 50,
    },
    request: {
      sessionId: sid1,
      transcript: "Large size",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: q2,
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
  });
  assert.ok(sizeRes.response.replyTextHindi.length <= 95);
  assert.equal(/₹/.test(sizeRes.response.replyTextHindi), false);
  assert.ok(/ज़्यादातर/.test(sizeRes.response.replyTextHindi), "Should suggest popular toppings cleanly");
  console.log(`  ✅ Size -> Add-On (${sizeRes.response.replyTextHindi.length}c): ${sizeRes.response.replyTextHindi}`);

  // 3. Add-ons applied + advance to Card 2
  const addOnRes = applyPart1PostProcessing({
    menuContext: menu,
    response: sizeRes.response,
    request: {
      sessionId: sid1,
      transcript: "Paneer pineapple mushroom add kar do",
      inputSource: "voice",
      history: [],
      cartSnapshot: [],
      customizationQueue: sizeRes.customizationQueue,
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
  });
  assert.ok(addOnRes.response.replyTextHindi.length <= 95);
  assert.equal(/₹|Paneer|Pineapple|Mushroom|Maharaja/i.test(addOnRes.response.replyTextHindi), false);
  console.log(`  ✅ Card 1 -> Card 2 (${addOnRes.response.replyTextHindi.length}c): ${addOnRes.response.replyTextHindi}`);

  // 4. Cart cleared
  assert.ok(CLEAR_CART_REPLY_HINDI.length <= 95);
  assert.equal(/₹/.test(CLEAR_CART_REPLY_HINDI), false);
  console.log(`  ✅ Clear cart (${CLEAR_CART_REPLY_HINDI.length}c): ${CLEAR_CART_REPLY_HINDI}`);

  // 5. Checkout prompts (Order Type, Delivery Payment, Pickup Payment, Dine-In)
  const cart = [
    {
      cartItemId: "c1",
      menuItemId: "p1",
      name: "Punjabi Paneer Masala Pizza With Coke",
      variantId: "p1-lg",
      variantName: "Large",
      addOns: [],
      quantity: 1,
      unitPrice: 710,
      totalPrice: 710,
    },
  ];
  const stepA = evaluateDeterministicCheckout({
    transcript: "checkout kar do",
    checkoutFlow: createInitialCheckoutFlow(),
    cartSnapshot: cart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  assert.ok(stepA.replyTextHindi.length <= 95);
  assert.equal(/₹/.test(stepA.replyTextHindi), false);
  console.log(`  ✅ Checkout Order Type (${stepA.replyTextHindi.length}c): ${stepA.replyTextHindi}`);

  const delPay = buildCheckoutPaymentPrompt("DELIVERY").replyHindi;
  const pkPay = buildCheckoutPaymentPrompt("PICKUP").replyHindi;
  const diPay = buildCheckoutPaymentPrompt("DINE_IN").replyHindi;
  for (const [label, txt] of [
    ["Delivery Pay", delPay],
    ["Pickup Pay", pkPay],
    ["Dine-In Pay", diPay],
  ] as const) {
    assert.ok(txt.length <= 95, `${label} too long (${txt.length}): ${txt}`);
    assert.equal(/₹/.test(txt), false);
    console.log(`  ✅ ${label} (${txt.length}c): ${txt}`);
  }

  // 6. Anti-verbosity compressor strips unrequested parenthetical price & topping dumps
  const verbose =
    "जी, Large Punjabi Paneer Masala (Paneer, Pineapple, Mushroom के साथ) (₹1010) कार्ट में जुड़ गया है! नया कुल ₹1010 है।";
  const comp = compressSpokenReply({
    text: verbose,
    transcript: "Large aur toppings add kar do",
  });
  assert.equal(comp.compressed, true);
  assert.ok(comp.text.length <= 115, `Compressed too long (${comp.text.length}): ${comp.text}`);
  assert.equal(/₹|Paneer, Pineapple/.test(comp.text), false, `Unrequested dump remained: ${comp.text}`);
  console.log(`  ✅ Compressor stripped dumps (${verbose.length}c -> ${comp.text.length}c): ${comp.text}`);

  // 7. Explicit price query & FINAL_SUMMARY PRESERVE exact authoritative ₹ prices!
  assert.equal(userAskedForDetails("Large kitne ka hai?"), true);
  assert.equal(userAskedForDetails("Total bill kitna hua?"), true);
  const priceReply = compressSpokenReply({
    text: "Large ₹710 का है।",
    transcript: "Large kitne ka hai?",
  });
  assert.ok(priceReply.text.includes("₹710"));
  console.log(`  ✅ Price query keeps exact price (${priceReply.text.length}c): ${priceReply.text}`);

  const summary = evaluateDeterministicCheckout({
    transcript: "UPI on Delivery",
    checkoutFlow: {
      inCheckout: true,
      orderType: "DELIVERY",
      orderTypeConfirmed: true,
      customerInfoCollected: true,
      paymentMethod: null,
      paymentMethodConfirmed: false,
      hasSeenSummary: false,
    },
    cartSnapshot: cart,
    customizationQueue: [],
    customerContext: {
      name: "Aryan",
      phone: "9876543210",
      deliveryAddress: "Sector 15, Faridabad",
      hasDeliveryGps: true,
    },
  })!;
  assert.equal(summary.state, "FINAL_SUMMARY");
  assert.ok(summary.replyTextHindi.includes("₹746")); // 710 + Math.round(710 * 0.05 = 35.5 -> 36) = 746
  assert.ok(summary.replyTextHindi.length <= 160);
  console.log(`  ✅ FINAL_SUMMARY keeps exact total (${summary.replyTextHindi.length}c): ${summary.replyTextHindi}`);

  // 8. Explicit online payment question preserves exact payment-honesty reply!
  assert.equal(userAskedForDetails("Online payment ho sakta hai?"), true);
  const payHonesty = compressSpokenReply({
    text: PAYMENT_HONESTY_REPLY,
    transcript: "Online payment ho sakta hai?",
  });
  assert.equal(payHonesty.text, PAYMENT_HONESTY_REPLY);
  console.log(`  ✅ Online payment honesty preserved (${payHonesty.text.length}c)`);

  // Dummy type usage check
  const _check: MascotChatResponse | null = null;
  void _check;

  console.log("\nALL MICRO-REPLIES TESTS PASSED!\n");
}

main();
process.exit(0);
