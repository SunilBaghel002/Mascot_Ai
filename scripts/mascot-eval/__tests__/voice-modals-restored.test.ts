import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import type { MascotCartItemSnapshot, MascotCustomizationQueueItem } from "@/types/mascot";

// Load .env.local cleanly for live /api/mascot/chat DB-backed test without printing secrets
const envPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1]!;
    let val = m[2]!.trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

const sampleCart: MascotCartItemSnapshot[] = [
  {
    cartItemId: "ci-1",
    menuItemId: "m-1",
    name: "Farmhouse Pizza",
    variantId: "v-l",
    variantName: "Large",
    addOns: [{ id: "a-1", name: "Extra Cheese", price: 70, quantity: 2 }],
    quantity: 1,
    unitPrice: 450,
    totalPrice: 590,
  },
];

async function main() {
  const { POST: chatPost } = await import("@/app/api/mascot/chat/route");
  const {
    createInitialCheckoutFlow,
    evaluateDeterministicCheckout,
    isViewCartIntent,
  } = await import("@/lib/mascot/checkoutFlow");
  const { resolveNextActiveStage } = await import("@/lib/mascot/stageManager");
  type MascotActiveStage = import("@/lib/mascot/stageManager").MascotActiveStage;

  console.log("\nGlassmorphism Cart & Checkout Details Restoration Suite:");

  // 1. All Hindi/Hinglish/English view-cart phrases match cleanly (incl. "कार्ट शो करो" & STT "कार्ड")
  for (const phrase of [
    "कार्ट शो करो",
    "कार्ड दिखा दीजिए",
    "कार्ड शो करो",
    "कार्ट दिखाओ",
    "cart show karo",
    "cart dikhao",
    "cart dikha do",
    "mera cart dikhao",
    "show my cart",
    "open cart",
    "cart mein kya hai",
    "एक बार फिर कार्ट शो करो",
  ]) {
    assert.equal(isViewCartIntent(phrase, false), true, `Expected isViewCartIntent=true for "${phrase}"`);
  }
  console.log("  ✅ 1. View-cart intent matches all 12 Hindi/Hinglish/English phrases (incl. 'कार्ट शो करो' & STT 'कार्ड')");

  // 2. Repeated POST /api/mascot/chat "कार्ट शो करो" -> openCart, state VIEWING_CART, inCheckout=false, revision bumps 1 -> 2
  const sessionId = `modal-restore-${Date.now()}`;
  const makeChatReq = (transcript: string, cartSnapshot: MascotCartItemSnapshot[]) =>
    new NextRequest("http://localhost:3000/api/mascot/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sessionId,
        transcript,
        inputSource: "voice",
        history: [],
        cartSnapshot,
        customerContext: {
          currentPage: "/menu",
          hasSeenSummary: false,
          hasDeliveryGps: false,
        },
      }),
    });

  const cRes1 = await chatPost(makeChatReq("कार्ट शो करो", sampleCart));
  assert.equal(cRes1.status, 200);
  const cJson1 = await cRes1.json();
  assert.equal(cJson1.state, "VIEWING_CART");
  assert.equal(cRes1.headers.get("x-mascot-state"), "VIEWING_CART");
  assert.equal(cJson1.checkoutFlow?.inCheckout, false);
  assert.equal(cJson1.toolCalls?.[0]?.name, "openCart");

  let stage: MascotActiveStage = resolveNextActiveStage(cJson1, { type: "none" });
  assert.equal(stage.type, "cart_view");
  assert.equal(stage.revision, 1);

  // Add a 2nd item and ask again -> revision increments cleanly to 2, ZERO Dine-In/Pickup loop!
  const twoItemCart: MascotCartItemSnapshot[] = [
    ...sampleCart,
    {
      cartItemId: "ci-2",
      menuItemId: "m-2",
      name: "Cold Coffee",
      addOns: [],
      quantity: 1,
      unitPrice: 120,
      totalPrice: 120,
    },
  ];
  const cRes2 = await chatPost(makeChatReq("एक बार फिर कार्ट शो करो", twoItemCart));
  assert.equal(cRes2.status, 200);
  const cJson2 = await cRes2.json();
  assert.equal(cJson2.state, "VIEWING_CART");
  assert.equal(cJson2.checkoutFlow?.inCheckout, false);
  assert.equal(cJson2.toolCalls?.[0]?.name, "openCart");
  stage = resolveNextActiveStage(cJson2, stage);
  assert.equal(stage.type, "cart_view");
  assert.equal(stage.revision, 2);
  console.log("  ✅ 2. Repeated 'कार्ट शो करो' via /api/mascot/chat emits VIEWING_CART + openCart (rev 1 -> 2, zero loop)");

  // 3. Completed green customization card NEVER shadows Cart or Checkout Details modal
  const completedCard: MascotCustomizationQueueItem = {
    queueItemId: "q-done-1",
    menuItemId: "m-1",
    itemName: "Farmhouse Pizza",
    itemQuantity: 1,
    selectedVariantId: "v-l",
    selectedVariantName: "Large",
    status: "completed",
    needsVariant: false,
    needsAddOnCheck: false,
    selectedAddOns: [],
    availableVariants: [],
    availableAddOnsForCurrentVariant: [],
    authoritativeUnitPrice: 450,
    authoritativeLineTotal: 450,
  };
  const stageOverCompleted = resolveNextActiveStage(
    {
      state: "VIEWING_CART",
      toolCalls: [{ name: "openCart", args: { highlightLatest: true } }],
      customizationQueue: [completedCard],
    },
    { type: "voice_cards", openedAt: 100 }
  );
  assert.equal(stageOverCompleted.type, "cart_view", "Completed card MUST NOT shadow openCart!");
  console.log("  ✅ 3. Completed green customization card never shadows Cart or Checkout modal");

  // 4. Checkout Details Modal — DELIVERY branch (order_type -> customer_info -> payment -> order_summary)
  let flow = createInitialCheckoutFlow();
  const s1 = evaluateDeterministicCheckout({
    transcript: "checkout karo",
    checkoutFlow: flow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  assert.equal(s1.requestCustomerModal, true);
  stage = resolveNextActiveStage(s1, { type: "none" });
  assert.equal(stage.type, "checkout_details");
  assert.equal(stage.step, "order_type");

  const s2 = evaluateDeterministicCheckout({
    transcript: "Delivery",
    checkoutFlow: s1.checkoutFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  assert.equal(s2.requestCustomerModal, true);
  stage = resolveNextActiveStage(s2, stage);
  assert.equal(stage.type, "checkout_details");
  assert.equal(stage.step, "customer_info");

  const s3 = evaluateDeterministicCheckout({
    transcript: "Mera naam Rahul hai, 9876543210",
    checkoutFlow: s2.checkoutFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: {
      name: "Rahul",
      phone: "9876543210",
      deliveryAddress: "Sector 15, Faridabad",
      hasDeliveryGps: true,
    },
  })!;
  assert.equal(s3.checkoutFlow.paymentMethodConfirmed, true, "Delivery must auto-confirm pay on delivery (zero forced Cash/UPI ask)!");
  assert.ok(s3.replyTextHindi.includes("ऑनलाइन पेमेंट चालू नहीं है") && s3.replyTextHindi.includes("डिलीवरी पर पेमेंट"));
  stage = resolveNextActiveStage(s3, stage);
  assert.equal(stage.type, "order_summary");
  console.log("  ✅ 4. DELIVERY transitions cleanly straight to order_summary (zero forced Cash/UPI prompt)");

  // 5. Checkout Details Modal — DINE_IN & PICKUP branches (zero forced Cash/UPI prompt!)
  const di1 = evaluateDeterministicCheckout({
    transcript: "checkout",
    checkoutFlow: createInitialCheckoutFlow(),
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  const di2 = evaluateDeterministicCheckout({
    transcript: "Dine-In",
    checkoutFlow: di1.checkoutFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  assert.equal(resolveNextActiveStage(di2, { type: "none" }).type, "checkout_details");
  assert.ok(di2.replyTextHindi.includes("पेमेंट काउंटर पर कर दीजिएगा"));
  const di3 = evaluateDeterministicCheckout({
    transcript: "Mera naam Aman hai",
    checkoutFlow: di2.checkoutFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { name: "Aman", hasDeliveryGps: false },
  })!;
  assert.equal(resolveNextActiveStage(di3, { type: "none" }).type, "order_summary");
  assert.ok(di3.replyTextHindi.includes("पेमेंट काउंटर पर कर दीजिएगा"));

  // Pickup without details -> asks Name & Phone cleanly (and mentions counter payment!)
  const pkAsk = evaluateDeterministicCheckout({
    transcript: "पिक अप",
    checkoutFlow: di1.checkoutFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  assert.equal(pkAsk.checkoutFlow.orderType, "PICKUP");
  assert.equal(pkAsk.checkoutFlow.paymentMethodConfirmed, true);
  assert.equal(resolveNextActiveStage(pkAsk, { type: "none" }).type, "checkout_details");
  assert.ok(pkAsk.replyTextHindi.includes("काउंटर पर कर दीजिएगा"));

  // Pickup with Name + Phone -> goes straight to order_summary (NO stuck payment step!)
  const pkDone = evaluateDeterministicCheckout({
    transcript: "Mera naam Priya hai, 9876543210",
    checkoutFlow: pkAsk.checkoutFlow,
    cartSnapshot: sampleCart,
    customizationQueue: [],
    customerContext: { name: "Priya", phone: "9876543210", hasDeliveryGps: false },
  })!;
  assert.equal(resolveNextActiveStage(pkDone, { type: "checkout_details", step: "customer_info", openedAt: 1, revision: 1 }).type, "order_summary");
  assert.ok(pkDone.replyTextHindi.includes("पिकअप के टाइम पेमेंट काउंटर पर कर दीजिएगा"));
  console.log("  ✅ 5. DINE_IN & PICKUP (incl. 'पिक अप') advance cleanly straight to order_summary with counter payment note");

  // 6. clearCart & closeCart immediately collapse modal to { type: "none" }
  assert.equal(
    resolveNextActiveStage({ toolCalls: [{ name: "clearCart", args: {} }] }, stage).type,
    "none"
  );
  assert.equal(
    resolveNextActiveStage({ toolCalls: [{ name: "closeCart", args: {} }] }, stage).type,
    "none"
  );
  console.log("  ✅ 6. clearCart & closeCart collapse stage cleanly to 'none'");

  // 7. Architectural & Typing-Guard Audit across Bunny UI files
  const widgetSrc = fs.readFileSync(path.resolve("components/mascot/MascotVoiceModals.tsx"), "utf8");
  const overlaySrc = fs.readFileSync(path.resolve("components/mascot/MascotOverlay.tsx"), "utf8");
  const cartSrc = fs.readFileSync(path.resolve("components/mascot/VoiceCartOverlay.tsx"), "utf8");
  const detailsSrc = fs.readFileSync(path.resolve("components/mascot/VoiceCheckoutDetailsOverlay.tsx"), "utf8");
  const sessionSrc = fs.readFileSync(path.resolve("lib/mascot-bridge/useMascotSession.ts"), "utf8");

  assert.ok(widgetSrc.includes("resolveNextActiveStage"), "MascotVoiceModals must use pure resolveNextActiveStage");
  assert.ok(widgetSrc.includes("VoiceCartOverlay"), "MascotVoiceModals must mount VoiceCartOverlay");
  assert.ok(widgetSrc.includes("VoiceCheckoutDetailsOverlay"), "MascotVoiceModals must mount VoiceCheckoutDetailsOverlay");
  assert.ok(widgetSrc.includes("z-[80]") && widgetSrc.includes("z-[85]") && overlaySrc.includes("z-[90]"), "Must preserve z-[80]/z-[85]/z-[90] stack");
  assert.ok(widgetSrc.includes("md:right-[420px]"), "Desktop stage must clear 380px Bunny chat drawer by 420px");
  assert.ok(overlaySrc.includes("MascotChatHistory"), "Bunny MascotOverlay must support chat drawer history");
  assert.ok(cartSrc.includes("Proceed to Checkout") && cartSrc.includes("Clear Cart"), "Cart modal must offer Clear Cart & Proceed to Checkout");
  assert.ok(detailsSrc.includes("GPS Location Captured") && detailsSrc.includes("Detect My Location"), "Checkout modal must show GPS status & detect button");
  assert.ok(detailsSrc.includes("onFieldFocusChange"), "Checkout modal must wire typing guard focus/blur callbacks");
  assert.ok(sessionSrc.includes("setTypingFieldActive") && sessionSrc.includes("typingFieldActiveRef"), "useMascotSession must guard keyboard clacks while typing");
  console.log("  ✅ 7. Architectural layering (z-[80]/z-[85]/z-[90]), Bunny chat drawer, and typing guard verified");

  console.log("\nALL 7 VOICE MODAL RESTORATION CHECKS PASSED!\n");
  process.exit(0);
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
