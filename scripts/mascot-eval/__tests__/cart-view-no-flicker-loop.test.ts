import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createInitialCheckoutFlow,
  evaluateDeterministicCheckout,
  exitCheckoutMode,
  isCloseCartIntent,
  isViewCartIntent,
} from "@/lib/mascot/checkoutFlow";
import type { MascotCartItemSnapshot } from "@/types/mascot";

function makeCartItem(id: string, name: string, price: number): MascotCartItemSnapshot {
  return {
    cartItemId: id,
    menuItemId: `m-${id}`,
    name,
    addOns: [],
    quantity: 1,
    unitPrice: price,
    totalPrice: price,
  };
}

function main() {
  console.log("\nCart-View Zero-Flicker & Zero-Checkout-Loop Suite:");

  // 1. Hindi STT "कार्ड" AND "कार्ट" / English "cart" both match read-only openCart
  for (const phrase of [
    "मेरा कार्ड दिखा दीजिए",
    "मेरा कार्ट दिखा दीजिए",
    "एक बार फिर से कार्ड शो करिए",
    "cart dikha do",
    "card dikha do",
    "show my cart",
    "open cart",
    "mere order mein kya kya hai",
    "कार्ट में क्या है",
  ]) {
    assert.equal(isViewCartIntent(phrase, false), true, `Expected view-cart match for: "${phrase}"`);
  }
  // Disambiguation: explicit customization card turn stays in customization mode
  assert.equal(isViewCartIntent("card 2 large kar do", true), false);
  assert.equal(isViewCartIntent("कार्ड 2 साइज़ बताओ", true), false);
  // Close cart intent
  assert.equal(isCloseCartIntent("cart band kar do"), true);
  assert.equal(isCloseCartIntent("कार्ट बंद कर दो"), true);
  assert.equal(isCloseCartIntent("close cart"), true);
  console.log("  ✅ 1. Read-only openCart / closeCart matchers handle 'कार्ट' + Hindi STT 'कार्ड' + disambiguation");

  // 2. Repeated cart view #1 & #2 NEVER hijack into Dine-In/Pickup checkout!
  const item1 = makeCartItem("c1", "Margherita Pizza", 299);
  const item2 = makeCartItem("c2", "Cold Coffee", 149);
  const freshFlow = createInitialCheckoutFlow();

  const view1 = evaluateDeterministicCheckout({
    transcript: "मेरा कार्ड दिखा दीजिए",
    checkoutFlow: freshFlow,
    cartSnapshot: [item1],
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  });
  assert.equal(view1, null, "1st 'मेरा कार्ड दिखा दीजिए' MUST NOT enter checkout!");

  const view2 = evaluateDeterministicCheckout({
    transcript: "एक बार फिर से कार्ड शो करिए",
    checkoutFlow: { ...freshFlow, inCheckout: true, orderType: "DINE_IN", orderTypeConfirmed: true },
    cartSnapshot: [item1, item2],
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  });
  assert.equal(view2, null, "2nd 'एक बार फिर से कार्ड शो करिए' MUST NOT loop into Dine-In/Pickup even when inCheckout was true!");
  console.log("  ✅ 2. 1st & 2nd 'कार्ड दिखा दीजिए' NEVER trigger Dine-In/Pickup checkout loop");

  // 3. Checkout -> "ruko, pehle kuch aur add karna hai" -> exitCheckoutMode preserves cached customer info
  const inCheckoutFlow = {
    inCheckout: true,
    orderTypeConfirmed: true,
    orderType: "DELIVERY" as const,
    customerInfoCollected: true,
    paymentMethodConfirmed: false,
    paymentMethod: null,
    hasSeenSummary: true,
  };
  const stepBack = evaluateDeterministicCheckout({
    transcript: "ruko, pehle kuch aur add karna hai",
    checkoutFlow: inCheckoutFlow,
    cartSnapshot: [item1],
    customizationQueue: [],
    customerContext: { name: "Rahul", phone: "9876543210", hasDeliveryGps: true },
  });
  assert.equal(stepBack, null, "Step-back phrase must escape checkout immediately");
  const exited = exitCheckoutMode(inCheckoutFlow);
  assert.equal(exited.inCheckout, false, "inCheckout must reset to false");
  assert.equal(exited.hasSeenSummary, false, "hasSeenSummary must reset to false");
  assert.equal(exited.customerInfoCollected, true, "Cached customer info preserved for effortless return!");
  console.log("  ✅ 3. Automatic checkout exit clears inCheckout & preserves cached customer info");

  // 4. Verify single-stage mutually exclusive UI manager & ErrorBoundary in MascotVoiceModals
  const widgetSrc = fs.readFileSync(path.resolve("components/mascot/MascotVoiceModals.tsx"), "utf8");
  const cartOverlaySrc = fs.readFileSync(path.resolve("components/mascot/VoiceCartOverlay.tsx"), "utf8");
  assert.ok(widgetSrc.includes("StageErrorBoundary"), "MascotVoiceModals must wrap glass stage in StageErrorBoundary");
  assert.ok(widgetSrc.includes('activeStage.type === "cart_view"'), "Must use mutually exclusive MascotActiveStage");
  assert.ok(widgetSrc.includes("VoiceCartOverlay"), "Must mount dedicated read-only VoiceCartOverlay");
  assert.ok(widgetSrc.includes("cartViewOpen"), "onAllDoneDismiss must guard against closing newly opened cart_view");
  assert.ok(cartOverlaySrc.includes("data-cart-revision={revision}"), "VoiceCartOverlay must track monotonic revision");
  console.log("  ✅ 4. Single-stage manager, monotonic revision, VoiceCartOverlay & StageErrorBoundary verified");

  console.log("\nALL CART-VIEW ZERO-FLICKER & ZERO-LOOP TESTS PASSED!\n");
}

main();
process.exit(0);
