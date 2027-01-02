import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import type { LiveMenuContext, MenuContextItem } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

// Load .env.local cleanly for live /api/mascot/chat tests without printing secrets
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

function makeItem(overrides: Partial<MenuContextItem> & Pick<MenuContextItem, "id" | "name" | "categorySlug" | "basePrice">): MenuContextItem {
  return {
    categoryId: overrides.categorySlug,
    isVeg: true,
    isBestSeller: false,
    displayPrice: overrides.basePrice,
    originalDisplayPrice: overrides.basePrice,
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

function makeMenuFixture(items: MenuContextItem[]): LiveMenuContext {
  return {
    categories: [
      { id: "pizzas", name: "Pizzas", slug: "pizzas" },
      { id: "burgers", name: "Burgers", slug: "burgers" },
      { id: "combos", name: "Combos", slug: "combos" },
      { id: "beverages", name: "Beverages", slug: "beverages" },
      { id: "sides", name: "Sides", slug: "sides" },
    ],
    offScheduleCategories: [],
    items,
    unavailableItems: [],
    unavailableVariants: [],
    synonyms,
    istTimestamp: { dateStr: "2027-01-02", timeStr: "12:00", day: 6, hour: 12, minute: 0, greeting: "Good Afternoon" },
    estimatedTokens: 300,
    cacheHit: true,
    cachedAt: "2027-01-02T06:30:00.000Z",
    expiresAt: "2027-01-02T06:31:00.000Z",
    updatedAt: "2027-01-02T06:30:00.000Z",
  };
}

async function main() {
  const {
    extractMentionedMenuItems,
    matchComboPhraseFirst,
    splitOrderClauses,
  } = await import("@/lib/mascot/multiItemCatcher");
  const { assertNoSilentSubstitution } = await import("@/lib/mascot/substitutionGuard");
  const {
    isClearCartCommand,
    isDeclineConfirmation,
    isExplicitCancelOrder,
  } = await import("@/lib/mascot/clearAndCheckout");
  const {
    createInitialCheckoutFlow,
    evaluateDeterministicCheckout,
  } = await import("@/lib/mascot/checkoutFlow");
  const {
    extractCustomerDetailsFromSpeech,
    hasValidCoordinates,
  } = await import("@/lib/mascot/normalizer");
  const {
    computeCartHash,
    invalidateSessionConfirmationTokens,
    isIssuedConfirmationTokenValid,
    isSessionOrderCancelled,
    issueConfirmationToken,
    markSessionOrderCancelled,
  } = await import("@/lib/mascot/guards");
  const { createEmptyWorkingMemory } = await import("@/lib/mascot/workingMemory");
  const {
    AdaptiveBargeInDetector,
    BARGE_IN_GRACE_AFTER_PLAY_MS,
    BARGE_IN_SUSTAIN_MS,
    MIN_VALID_SPEECH_PEAK_RMS,
    THINKING_INTERRUPT_SUSTAIN_MS,
  } = await import("@/lib/mascot/voiceEngine");

  console.log("\nDynamic UX & Safety Fixes Suite (All 6 Live Bugs):");

  // ── TEST 1: Combo-First Matching & Zero Dropped Fries ──
  {
    const fullComboMenu = makeMenuFixture([
      makeItem({ id: "b-1", name: "Aloo Tikki Burger", categorySlug: "burgers", basePrice: 65 }),
      makeItem({ id: "c-1", name: "Coke 250ml", categorySlug: "beverages", basePrice: 40 }),
      makeItem({ id: "f-1", name: "French Fries", categorySlug: "sides", basePrice: 90 }),
      makeItem({ id: "combo-1", name: "Burger with Coke with Fries Combo", categorySlug: "combos", basePrice: 179 }),
    ]);

    // Never split blindly on "with"
    const clauses = splitOrderClauses("2 Burger with Coke with Fries");
    assert.equal(clauses.length, 1, `Must NOT split on 'with' — got ${JSON.stringify(clauses)}`);

    const comboHit = matchComboPhraseFirst("2 Burger with Coke with Fries", fullComboMenu);
    assert.ok(comboHit, "Expected exact combo match for '2 Burger with Coke with Fries'");
    assert.equal(comboHit.item.id, "combo-1");
    assert.equal(comboHit.quantity, 2);

    const extracted = extractMentionedMenuItems("2 Burger with Coke with Fries", fullComboMenu);
    assert.equal(extracted.length, 1, "Exact combo must NOT be split into separate items");
    assert.equal(extracted[0]!.item.id, "combo-1");
    assert.equal(extracted[0]!.quantity, 2);

    // Partial combo (Burger + Coke only) MUST NOT silently drop Fries!
    const partialComboMenu = makeMenuFixture([
      makeItem({ id: "b-1", name: "Aloo Tikki Burger", categorySlug: "burgers", basePrice: 65 }),
      makeItem({ id: "c-1", name: "Coke 250ml", categorySlug: "beverages", basePrice: 40 }),
      makeItem({ id: "f-1", name: "French Fries", categorySlug: "sides", basePrice: 90 }),
      makeItem({ id: "combo-bc", name: "Burger + Coke Combo", categorySlug: "combos", basePrice: 99 }),
    ]);
    const extractedPartial = extractMentionedMenuItems("2 Burger with Coke, Fries", partialComboMenu);
    const hasFries = extractedPartial.some((e) => e.item.id === "f-1");
    assert.equal(hasFries, true, "Fries MUST NEVER be silently dropped on partial combo match!");
    console.log("  ✅ 1. Combo-first matching preserves '2 Burger with Coke with Fries' & never drops Fries");
  }

  // ── TEST 2: Zero Silent Substitution ("1 Burger, 1 Margherita, 1 Coke" -> NEVER add Farmhouse!) ──
  {
    const noMargheritaMenu = makeMenuFixture([
      makeItem({ id: "b-1", name: "Aloo Tikki Burger", categorySlug: "burgers", basePrice: 65 }),
      makeItem({ id: "c-1", name: "Coke 250ml", categorySlug: "beverages", basePrice: 40 }),
      makeItem({ id: "p-fh", name: "Farmhouse Pizza", categorySlug: "pizzas", basePrice: 249, requiresCustomization: true }),
    ]);

    const guarded = assertNoSilentSubstitution({
      transcript: "1 Burger, 1 Margherita, 1 Coke",
      toolCalls: [
        { name: "addToCart", args: { menuItemId: "b-1", itemName: "Aloo Tikki Burger", quantity: 1, authoritativeUnitPrice: 65 } },
        { name: "addToCart", args: { menuItemId: "p-fh", itemName: "Farmhouse Pizza", quantity: 1, authoritativeUnitPrice: 249 } },
        { name: "addToCart", args: { menuItemId: "c-1", itemName: "Coke 250ml", quantity: 1, authoritativeUnitPrice: 40 } },
      ],
      customizationQueue: [],
      workingMemory: createEmptyWorkingMemory(),
      menuContext: noMargheritaMenu,
      currentReplyHindi: "Burger, Farmhouse Pizza aur Coke add kar diye!",
      currentDisplayText: "Burger, Farmhouse Pizza aur Coke add kar diye!",
    });

    assert.equal(guarded.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "p-fh"), false, "Farmhouse Pizza MUST be HARD-BLOCKED!");
    assert.equal(guarded.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "b-1"), true, "Valid Burger MUST stay!");
    assert.equal(guarded.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "c-1"), true, "Valid Coke MUST stay!");
    assert.ok(guarded.workingMemory.pendingOffer, "Must save pendingOffer for Farmhouse Pizza!");
    assert.equal(guarded.workingMemory.pendingOffer?.suggestedItem.itemName, "Farmhouse Pizza");
    assert.ok(guarded.replyTextHindi.includes("Margherita") && guarded.replyTextHindi.includes("Farmhouse Pizza"));

    // User approves offer on next turn -> cleanly adds Farmhouse Pizza!
    const accepted = assertNoSilentSubstitution({
      transcript: "हाँ कर दो",
      toolCalls: [],
      customizationQueue: [],
      workingMemory: guarded.workingMemory,
      menuContext: noMargheritaMenu,
      currentReplyHindi: "जी जोड़ रहा हूँ!",
      currentDisplayText: "जी जोड़ रहा हूँ!",
    });
    assert.equal(accepted.acceptedOffer, true);
    assert.equal(accepted.workingMemory.pendingOffer, null);
    assert.equal(accepted.toolCalls.some((t) => t.name === "openItemOptions" && t.args.menuItemId === "p-fh"), true);
    console.log("  ✅ 2. Zero silent substitution blocks unrequested Farmhouse & accepts explicit 'हाँ कर दो'");
  }

  // ── TEST 3: "नहीं" at Confirmation Keeps Cart + Ironclad Post-Cancel Confirmation Lock ──
  {
    assert.equal(isDeclineConfirmation("नहीं"), true);
    assert.equal(isDeclineConfirmation("abhi nahi"), true);
    assert.equal(isDeclineConfirmation("ruko"), true);
    assert.equal(isClearCartCommand("नहीं"), false, "Bare 'नहीं' MUST NEVER trigger clearCart!");
    assert.equal(isExplicitCancelOrder("नहीं"), false, "Bare 'नहीं' MUST NEVER cancel order!");
    assert.equal(isExplicitCancelOrder("order cancel kar do"), true);

    const { POST: chatPost } = await import("@/app/api/mascot/chat/route");
    const sessionId = `decline-cancel-${Date.now()}`;
    const twoItems = [
      { cartItemId: "ci-1", menuItemId: "m-1", name: "Burger", addOns: [], quantity: 1, unitPrice: 65, totalPrice: 65 },
      { cartItemId: "ci-2", menuItemId: "m-2", name: "Coke", addOns: [], quantity: 1, unitPrice: 40, totalPrice: 40 },
    ];
    const h = computeCartHash(twoItems, { orderType: "DINE_IN" });
    const issuedToken = issueConfirmationToken(sessionId, h);

    // Say "नहीं" at FINAL_SUMMARY -> cart intact, token burned, NO clearCart!
    const decRes = await chatPost(
      new NextRequest("http://localhost:3000/api/mascot/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId,
          transcript: "नहीं",
          inputSource: "voice",
          history: [],
          cartSnapshot: twoItems,
          confirmationToken: issuedToken,
          checkoutFlow: {
            inCheckout: true,
            orderTypeConfirmed: true,
            orderType: "DINE_IN",
            customerInfoCollected: true,
            paymentMethodConfirmed: true,
            paymentMethod: "COUNTER_CASH_OR_UPI",
            hasSeenSummary: true,
          },
          customerContext: {
            name: "Vanshaj",
            orderType: "DINE_IN",
            hasDeliveryGps: false,
            hasSeenSummary: true,
            currentPage: "/menu",
          },
        }),
      })
    );
    assert.equal(decRes.status, 200);
    const decJson = await decRes.json();
    assert.equal(decJson.toolCalls.some((t: { name: string }) => t.name === "clearCart"), false, "Saying 'नहीं' MUST NOT emit clearCart!");
    assert.equal(decJson.checkoutFlow?.hasSeenSummary, false);
    assert.equal(isIssuedConfirmationTokenValid(issuedToken, sessionId, h), false, "Decline MUST burn active confirmationToken!");

    // Explicitly cancel order
    const cancelRes = await chatPost(
      new NextRequest("http://localhost:3000/api/mascot/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId,
          transcript: "Order cancel kar do",
          inputSource: "voice",
          history: [],
          cartSnapshot: twoItems,
          customerContext: { hasDeliveryGps: false, hasSeenSummary: false, currentPage: "/menu" },
        }),
      })
    );
    const cancelJson = await cancelRes.json();
    assert.equal(cancelJson.toolCalls[0]?.name, "clearCart");
    assert.equal(isSessionOrderCancelled(sessionId), true);

    // Later say "confirm kar do" while cart is EMPTY -> HARD-BLOCKED! Zero order created!
    const ghostRes = await chatPost(
      new NextRequest("http://localhost:3000/api/mascot/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId,
          transcript: "confirm kar do",
          inputSource: "voice",
          history: [],
          cartSnapshot: [],
          customerContext: { hasDeliveryGps: false, hasSeenSummary: false, currentPage: "/menu" },
        }),
      })
    );
    const ghostJson = await ghostRes.json();
    assert.equal(ghostJson.toolCalls.some((t: { name: string }) => t.name === "submitOrderToPOS"), false);
    assert.equal(ghostJson.dryRunOrderNumber, undefined, "Post-cancel confirm MUST NOT create TEST- order!");
    assert.ok(ghostJson.replyTextHindi.includes("कैंसिल"));
    invalidateSessionConfirmationTokens(sessionId);
    markSessionOrderCancelled(sessionId, false);
    console.log("  ✅ 3. 'नहीं' preserves cart & burns token; post-cancel 'confirm kar do' HARD-BLOCKED");
  }

  // ── TEST 4: Smart Auto-GPS Skip + Strict Order + Combined Name & Phone Extraction ──
  {
    assert.equal(hasValidCoordinates({ lat: 28.34, lng: 77.32 }), true);
    assert.equal(hasValidCoordinates({ lat: 0, lng: 0 }), false);

    // Combined Name + ASCII phone
    const ext1 = extractCustomerDetailsFromSpeech("मेरा नाम वंशज है, नंबर 9876543210");
    assert.equal(ext1.name, "वंशज");
    assert.equal(ext1.phone, "9876543210");

    // Combined Name + Hindi spoken digits
    const ext2 = extractCustomerDetailsFromSpeech(
      "मेरा नाम वंशज शर्मा है, नौ आठ सात छह पांच चार तीन दो एक शून्य"
    );
    assert.equal(ext2.name, "वंशज शर्मा");
    assert.equal(ext2.phone, "9876543210");

    // Comma separated
    const ext3 = extractCustomerDetailsFromSpeech("Vanshaj, 9876543210");
    assert.equal(ext3.name, "Vanshaj");
    assert.equal(ext3.phone, "9876543210");

    // Delivery WITH auto-tracked website GPS + address -> SKIPS location ask & asks NAME directly!
    const sampleCart = [{ cartItemId: "ci-1", menuItemId: "b-1", name: "Burger", addOns: [], quantity: 1, unitPrice: 65, totalPrice: 65 }];
    const autoGpsRes = evaluateDeterministicCheckout({
      transcript: "Delivery",
      checkoutFlow: { ...createInitialCheckoutFlow(), inCheckout: true },
      cartSnapshot: sampleCart,
      customizationQueue: [],
      customerContext: {
        deliveryAddress: "Sector 15, Ballabhgarh",
        hasDeliveryGps: true,
        coordinates: { lat: 28.342, lng: 77.325 },
      },
    })!;
    assert.equal(autoGpsRes.ruleTag, "cf_step_b_delivery_name", "Auto-GPS present MUST skip location prompt!");
    assert.equal(autoGpsRes.toolCalls.some((t) => t.name === "requestDeliveryLocation"), false);

    // Delivery WITHOUT GPS -> asks for Location FIRST
    const noGpsRes = evaluateDeterministicCheckout({
      transcript: "Delivery",
      checkoutFlow: { ...createInitialCheckoutFlow(), inCheckout: true },
      cartSnapshot: sampleCart,
      customizationQueue: [],
      customerContext: { hasDeliveryGps: false },
    })!;
    assert.equal(noGpsRes.ruleTag, "cf_step_b_delivery_gps");

    // Combined Name + Phone in 1 breath -> BOTH saved, skips straight to Payment Method!
    const bothRes = evaluateDeterministicCheckout({
      transcript: "मेरा नाम वंशज है, नंबर 9876543210",
      checkoutFlow: autoGpsRes.checkoutFlow,
      cartSnapshot: sampleCart,
      customizationQueue: [],
      customerContext: {
        deliveryAddress: "Sector 15, Ballabhgarh",
        hasDeliveryGps: true,
        coordinates: { lat: 28.342, lng: 77.325 },
      },
    })!;
    assert.equal(bothRes.ruleTag, "cf_step_c_final_summary", "Must save BOTH name & phone and go straight to summary (zero forced Cash/UPI ask)!");
    assert.ok(bothRes.replyTextHindi.includes("ऑनलाइन पेमेंट चालू नहीं है") && bothRes.replyTextHindi.includes("डिलीवरी पर पेमेंट"));
    const infoCall = bothRes.toolCalls.find((t) => t.name === "setCustomerInfo");
    assert.ok(infoCall && infoCall.name === "setCustomerInfo");
    assert.equal(infoCall.args.name, "वंशज");
    assert.equal(infoCall.args.phone, "9876543210");
    console.log("  ✅ 4. Auto-GPS skips location, empty asks location, Name+Phone saved in 1 turn");
  }

  // ── TEST 5: Speaking + Thinking Barge-In & Soft Speech Threshold ──
  {
    assert.equal(BARGE_IN_GRACE_AFTER_PLAY_MS, 180);
    assert.equal(BARGE_IN_SUSTAIN_MS, 160);
    assert.equal(THINKING_INTERRUPT_SUSTAIN_MS, 220);
    assert.ok(MIN_VALID_SPEECH_PEAK_RMS <= 0.02, "Soft speech peak RMS must capture quiet 'हाँ'/'Vanshaj'");

    const detector = new AdaptiveBargeInDetector();
    // (a) Thinking interrupt ignores faint room noise (0.032) so /voice-turn NEVER self-aborts!
    let faintAborted = false;
    for (let i = 1; i <= 15; i++) {
      const ev = detector.step({
        rms: 0.032,
        frameMs: 20,
        nowMs: 1000 + i * 20,
        isSpeaking: false,
        isRecording: false,
        isBusy: true,
        speechBandRatio: 0.8,
      });
      if (ev === "trigger_thinking_interrupt") faintAborted = true;
    }
    assert.equal(faintAborted, false, "Faint room noise MUST NOT abort in-flight /voice-turn!");

    // (b) Deliberate human speech (0.075 for >= 220ms) DOES trigger thinking interrupt!
    let thinkFired = false;
    for (let i = 1; i <= 13; i++) {
      const ev = detector.step({
        rms: 0.075,
        frameMs: 20,
        nowMs: 2000 + i * 20,
        isSpeaking: false,
        isRecording: false,
        isBusy: true,
        speechBandRatio: 0.8,
      });
      if (ev === "trigger_thinking_interrupt") {
        thinkFired = true;
        break;
      }
    }
    assert.equal(thinkFired, true, "Deliberate speech while bot is thinking MUST trigger trigger_thinking_interrupt!");

    // (c) Self-calibrated AEC bleed: quiet laptop AEC bleed (0.012) allows crisp interrupt at 0.055!
    const t0 = 5000;
    detector.armPlayback(t0);
    for (let i = 1; i <= 9; i++) {
      detector.step({ rms: 0.012, frameMs: 20, nowMs: t0 + i * 20, isSpeaking: true, isRecording: false, isBusy: false, ttsLevel: 0.5 });
    }
    let softInterruptFired = false;
    for (let i = 1; i <= 11; i++) {
      const ev = detector.step({
        rms: 0.055,
        frameMs: 20,
        nowMs: t0 + 180 + i * 20,
        isSpeaking: true,
        isRecording: false,
        isBusy: false,
        speechBandRatio: 0.8,
        ttsLevel: 0.5,
      });
      if (ev === "trigger_barge_in") {
        softInterruptFired = true;
        break;
      }
    }
    assert.equal(softInterruptFired, true, "Responsive AEC-calibrated barge-in must interrupt on clear 0.055 speech!");
    console.log("  ✅ 5. Thinking interrupt ignores room noise (0.032) & fires on real speech (0.075); speaking barge-in verified");
  }

  // ── TEST 6: Screenshot Bug — "दबा दिया" MUST NEVER be saved into Full Name! ──
  {
    for (const phrase of ["दबा दिया", "बटन दबा दिया", "कर दिया", "हो गया", "allow कर दिया", "pressed", "done"]) {
      const res = extractCustomerDetailsFromSpeech(phrase, { awaitingName: true });
      assert.equal(res.name, null, `"${phrase}" MUST NEVER be extracted as a customer name!`);
    }

    // With GPS already captured ("Haryana, 121004") + user says "दबा दिया" -> acknowledges GPS & asks Name!
    const sampleCart = [{ cartItemId: "ci-1", menuItemId: "b-1", name: "Burger", addOns: [], quantity: 1, unitPrice: 65, totalPrice: 65 }];
    const ackRes = evaluateDeterministicCheckout({
      transcript: "दबा दिया",
      lastAssistantText: "डिलीवरी के लिए अपनी लोकेशन बता दीजिए, या स्क्रीन पर GPS बटन दबा दीजिए।",
      checkoutFlow: {
        ...createInitialCheckoutFlow(),
        inCheckout: true,
        orderTypeConfirmed: true,
        orderType: "DELIVERY",
      },
      cartSnapshot: sampleCart,
      customizationQueue: [],
      customerContext: {
        deliveryAddress: "Haryana, 121004",
        hasDeliveryGps: true,
        coordinates: { lat: 28.34, lng: 77.32 },
      },
    })!;
    assert.ok(ackRes);
    assert.equal(ackRes.toolCalls.some((t) => t.name === "setCustomerInfo"), false, "MUST NOT write 'दबा दिया' into setCustomerInfo!");
    assert.ok(ackRes.replyTextHindi.includes("Haryana, 121004") && ackRes.replyTextHindi.includes("नाम"));

    // Even WITHOUT lastAssistantText saying "नाम", bare "Vanshaj" must wait until bot actually asked for Name
    const notYetAsked = extractCustomerDetailsFromSpeech("दबा दिया", { awaitingName: false });
    assert.equal(notYetAsked.name, null);
    console.log("  ✅ 6. 'दबा दिया' / action replies never become Full Name; GPS ack asks Name cleanly");
  }

  // ── TEST 7: Screenshot Bug — Generic "burger" / "fries" NEVER says "unavailable, only Aloo Tikki" ──
  {
    const { ensureBroadCategoryShowsAllOptions } = await import("@/lib/mascot/substitutionGuard");
    const multiBurgerMenu = makeMenuFixture([
      makeItem({ id: "b-1", name: "Aloo Tikki Burger", categorySlug: "classic-burgers", basePrice: 65 }),
      makeItem({ id: "b-2", name: "Paneer Tikka Burger", categorySlug: "classic-burgers", basePrice: 119 }),
      makeItem({ id: "b-3", name: "Crispy Veg Burger", categorySlug: "classic-burgers", basePrice: 99 }),
      makeItem({ id: "f-1", name: "Classic French Fries", categorySlug: "sides", basePrice: 89 }),
      makeItem({ id: "c-1", name: "Coke 250ml", categorySlug: "beverages", basePrice: 40 }),
    ]);

    const res = ensureBroadCategoryShowsAllOptions({
      transcript: "1 burger, 1 french fries aur 1 coke",
      toolCalls: [
        { name: "addToCart", args: { menuItemId: "f-1", itemName: "Classic French Fries", quantity: 1, authoritativeUnitPrice: 89 } },
        { name: "addToCart", args: { menuItemId: "c-1", itemName: "Coke 250ml", quantity: 1, authoritativeUnitPrice: 40 } },
        { name: "filterMenu", args: { categorySlug: "burger", categoryName: "All Burgers" } },
      ],
      menuContext: multiBurgerMenu,
      currentReplyHindi: "बर्गर उपलब्ध नहीं है, केवल आलू टिक्की बर्गर उपलब्ध है।",
      currentDisplayText: "बर्गर उपलब्ध नहीं है, केवल आलू टिक्की बर्गर उपलब्ध है।",
    });

    assert.equal(res.replyTextHindi.includes("उपलब्ध नहीं"), false, "MUST NOT say burger is unavailable!");
    assert.equal(res.replyTextHindi.includes("कई तरह के"), true, "Must explain multiple burger varieties are shown on screen!");
    assert.equal(res.toolCalls.some((t) => t.name === "filterMenu" && t.args.categorySlug === "burger"), true);
    assert.equal(res.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "f-1"), true, "French Fries must stay added!");
    assert.equal(res.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "c-1"), true, "Coke must stay added!");
    console.log("  ✅ 7. Generic 'burger' shows all burgers on screen (never says 'unavailable, only Aloo Tikki')");
  }

  console.log("\nALL 7/7 DYNAMIC UX & SAFETY FIX TESTS PASSED!\n");
  process.exit(0);
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
