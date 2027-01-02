import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const envPath = path.join(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  for (const raw of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

async function main() {
  console.log("\n=== MASTER CONSOLIDATION & SYNC VERIFICATION SUITE ===\n");

  const { getLiveMenuContext, formatMenuForPrompt } = await import("@/lib/mascot/menuContext");
  const { findBestMenuItemForName, catchDroppedMultiItems } = await import("@/lib/mascot/multiItemCatcher");
  const { buildMultiCategoryPickers } = await import("@/lib/mascot/categoryPickers");
  const { resolveNextActiveStage } = await import("@/lib/mascot/stageManager");
  const { enforceVisualVoiceTruth } = await import("@/lib/mascot/responseValidator");
  const {
    VAD_SHORT_SILENCE_STOP_MS,
    VAD_NORMAL_SILENCE_STOP_MS,
    VAD_EXTENDED_SILENCE_STOP_MS,
    BARGE_IN_SUSTAIN_MS,
    MIN_VALID_SPEECH_PEAK_RMS,
    MIN_VOICED_FRAME_MS,
  } = await import("@/lib/mascot/voiceEngine");
  const {
    createInitialCheckoutFlow,
    evaluateDeterministicCheckout,
    isViewCartIntent,
  } = await import("@/lib/mascot/checkoutFlow");
  const { isClearCartCommand, isDeclineConfirmation } = await import("@/lib/mascot/clearAndCheckout");
  const {
    DEFAULT_MASCOT_SPEAKER,
    DEFAULT_MASCOT_PITCH,
    DEFAULT_MASCOT_SAMPLE_RATE,
  } = await import("@/lib/mascot/sarvamClient");

  const menu = await getLiveMenuContext();

  // 1. Exact User Bug: "मुझे बर्गर और फ्राइज़ करने हैं" -> ZERO auto-added burgers! Shows Burgers & Fries pickers!
  assert.equal(findBestMenuItemForName("burger", menu), null, "Generic 'burger' MUST NOT match any item!");
  assert.equal(findBestMenuItemForName("बर्गर", menu), null, "Generic 'बर्गर' MUST NOT match any item!");
  assert.equal(findBestMenuItemForName("fries", menu), null, "Generic 'fries' MUST NOT match any item!");

  const caught = catchDroppedMultiItems({
    transcript: "मुझे बर्गर और फ्राइज़ करने हैं",
    toolCalls: [],
    customizationQueue: [],
    cartSnapshot: [],
    menuContext: menu,
    currentReplyHindi: "",
    currentDisplayText: "",
  });
  assert.equal(
    caught.toolCalls.filter((t) => t.name === "addToCart" || t.name === "openItemOptions").length,
    0,
    "multiItemCatcher MUST NOT auto-add burgers on generic 'मुझे बर्गर और फ्राइज़ करने हैं'!"
  );
  assert.equal(caught.customizationQueue.length, 0, "customizationQueue MUST stay empty on generic category request!");

  const pickerRes = buildMultiCategoryPickers({
    transcript: "मुझे बर्गर और फ्राइज़ करने हैं",
    toolCalls: [],
    existingPickers: [],
    menuContext: menu,
    currentReplyHindi: "",
    currentDisplayText: "",
    hasBeverageOrDessertInCart: false,
  });
  assert.deepEqual(pickerRes.categoryPickers.map((p) => p.title), ["Burgers", "Fries"]);
  assert.equal(
    resolveNextActiveStage({ categoryPickers: pickerRes.categoryPickers, customizationQueue: [] }, { type: "none" }).type,
    "category_pickers"
  );
  assert.ok(pickerRes.replyTextHindi.includes("बर्गर") && pickerRes.replyTextHindi.includes("फ्राइज़"));

  // Follow-up: "पहला बर्गर और Peri Peri Fries कर दो"
  const follow = buildMultiCategoryPickers({
    transcript: "पहला बर्गर और Peri Peri Fries कर दो",
    toolCalls: [],
    existingPickers: pickerRes.categoryPickers,
    menuContext: menu,
    currentReplyHindi: "",
    currentDisplayText: "",
  });
  assert.equal(follow.categoryPickers.length, 0, "Both 'पहला बर्गर' AND 'Peri Peri Fries' MUST resolve in one turn!");
  console.log("  ✅ 1. 'मुझे बर्गर और फ्राइज़ करने हैं' -> 0 auto-added burgers, shows Burgers & Fries pickers cleanly!");

  // 2. Patient End-of-Turn Listening (NO 480ms cutoff!)
  assert.ok(VAD_NORMAL_SILENCE_STOP_MS >= 1150, `Expected >= 1150ms, got ${VAD_NORMAL_SILENCE_STOP_MS}`);
  assert.ok(VAD_SHORT_SILENCE_STOP_MS >= 800, `Expected >= 800ms, got ${VAD_SHORT_SILENCE_STOP_MS}`);
  assert.ok(VAD_EXTENDED_SILENCE_STOP_MS >= 1300, `Expected >= 1300ms, got ${VAD_EXTENDED_SILENCE_STOP_MS}`);
  assert.equal(BARGE_IN_SUSTAIN_MS, 160);
  assert.equal(MIN_VALID_SPEECH_PEAK_RMS, 0.018);
  assert.equal(MIN_VOICED_FRAME_MS, 180);
  // Simulate 650ms pause mid-sentence: 650 < 1200 -> stays listening, NEVER enters thinking!
  assert.equal(650 >= VAD_NORMAL_SILENCE_STOP_MS, false, "650ms mid-sentence pause MUST stay in listening!");
  console.log(
    `  ✅ 2. Patient EoT VAD verified (short=${VAD_SHORT_SILENCE_STOP_MS}ms, normal=${VAD_NORMAL_SILENCE_STOP_MS}ms, extended=${VAD_EXTENDED_SILENCE_STOP_MS}ms)`
  );

  // 3. Visual-Voice Truth Lock
  const lied = enforceVisualVoiceTruth({
    replyTextHindi: "बर्गर स्क्रीन पर दिख रहे हैं — कौन सा चाहिए?",
    toolCalls: [],
    hasPickers: false,
    hasCustomizationQueue: false,
    inCheckout: false,
  });
  assert.equal(lied.corrected, true, "MUST rewrite false screen claim when no visual payload attached!");
  assert.equal(lied.text.includes("स्क्रीन पर"), false, `Rewritten text still lied: ${lied.text}`);
  const truthful = enforceVisualVoiceTruth({
    replyTextHindi: "बर्गर स्क्रीन पर दिख रहे हैं — कौन सा चाहिए?",
    toolCalls: [],
    hasPickers: true,
  });
  assert.equal(truthful.corrected, false, "MUST preserve claim when pickers are actually open!");
  console.log(`  ✅ 3. Visual-Voice Truth Lock verified (rewrote -> "${lied.text}")`);

  // 4. Readable Menu Context (CATEGORY headers + readable Add-on Group labels, no cryptic flat G1 tokens!)
  const formatted = formatMenuForPrompt(menu);
  assert.ok(formatted.includes("=== CATEGORY ["), "Menu prompt must group items under readable CATEGORY sections!");
  assert.ok(formatted.includes("Price: ₹") || formatted.includes("Sizes:"), "Menu prompt must use readable Price:/Sizes: labels!");
  assert.ok(!formatted.includes("|sz:"), "Cryptic |sz: shorthand should be replaced!");
  console.log(`  ✅ 4. Readable static-prefix menu format verified (${formatted.length} chars)`);

  // 5. Checkout, Cart View, Decline vs Cancel & Voice Config Lock
  assert.equal(isViewCartIntent("कार्ट शो करो", false), true);
  assert.equal(isDeclineConfirmation("नहीं"), true);
  assert.equal(isClearCartCommand("नहीं"), false);
  assert.equal(isClearCartCommand("नहीं, कुछ नहीं चाहिए"), false);
  assert.equal(isClearCartCommand("कार्ट खाली कर दो"), true);

  const di = evaluateDeterministicCheckout({
    transcript: "Delivery",
    checkoutFlow: { ...createInitialCheckoutFlow(), inCheckout: true },
    cartSnapshot: [
      { cartItemId: "ci-1", menuItemId: menu.items[0]!.id, name: menu.items[0]!.name, addOns: [], quantity: 1, unitPrice: 100, totalPrice: 100 },
    ],
    customizationQueue: [],
    customerContext: {
      deliveryAddress: "Haryana, 121004",
      hasDeliveryGps: true,
      coordinates: { lat: 28.34, lng: 77.32 },
    },
  })!;
  assert.equal(di.ruleTag, "cf_step_b_delivery_name", "Auto-GPS MUST skip location prompt!");
  console.log("  ✅ 5. Auto-GPS skip, Cart View, and Decline vs Cancel integrity verified!");

  // 6. Locked Shalini TTS config
  assert.equal(DEFAULT_MASCOT_SPEAKER.toLowerCase().includes("shalini"), true, `Expected Shalini, got ${DEFAULT_MASCOT_SPEAKER}`);
  assert.equal(DEFAULT_MASCOT_PITCH, 0);
  assert.equal(DEFAULT_MASCOT_SAMPLE_RATE, 16000);
  console.log(`  ✅ 6. Locked voice config verified (${DEFAULT_MASCOT_SPEAKER}, pitch=${DEFAULT_MASCOT_PITCH}, ${DEFAULT_MASCOT_SAMPLE_RATE} Hz)`);

  console.log("\nALL 6/6 MASTER CONSOLIDATION & SYNC CHECKS PASSED!\n");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("FAIL:", err);
    process.exit(1);
  });
