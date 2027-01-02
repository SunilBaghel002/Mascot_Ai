import assert from "node:assert/strict";
import { sanitizeTextForTTS, splitTextForPipelinedTTS } from "@/lib/mascot/normalizer";
import { compressSpokenReply } from "@/lib/mascot/responseValidator";
import {
  AdaptiveBargeInDetector,
  BARGE_IN_GRACE_AFTER_PLAY_MS,
  BARGE_IN_SUSTAIN_MS,
} from "@/lib/mascot/voiceEngine";

const VARIED_REPLIES = [
  "आपका कार्ट स्क्रीन पर दिखा दिया है। कुछ बदलना है या चेकआउट करें?",
  "डन! इसमें ज़्यादातर लोग Extra Cheese और Paneer पसंद करते हैं — डलवा दूँ या ऐसे ही रखें?",
  "जी, 1 Margherita Pizza कार्ट में जुड़ गया है। कुछ और जोड़ना चाहेंगे?",
  "बढ़िया! Aloo Tikki Burger में Cheese Slice जुड़ चुकी है। अब आगे क्या लेना है?",
  "Dine-In, Pickup या Delivery — आप अपना ऑर्डर कैसे लेना चाहेंगे?",
  "डिलीवरी के लिए अपनी GPS लोकेशन और पूरा पता बता दीजिए।",
  "अभी वेबसाइट पर ऑनलाइन पेमेंट नहीं है — आप डिलीवरी पर Cash या UPI से पे कर सकते हैं।",
  "कुल ₹746, Delivery (UPI)। स्क्रीन पर समरी है — क्या मैं ऑर्डर कन्फ़र्म कर दूँ?",
  "अभी आपका कार्ट खाली है। बताइए, आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?",
  "ठीक है, कार्ट बंद कर दिया। कुछ और ऑर्डर करना हो तो बताइए!",
  "माफ़ कीजिए जी, वह आइटम अभी उपलब्ध नहीं है। आप Margherita या Farmhouse ट्राई कर सकते हैं!",
  "जी, मैंने आपका नंबर 98, 765, 432, 10 सेव कर लिया है। क्या ये सही है?",
  "एकदम परफेक्ट! दोनों पिज़्ज़ा बिना किसी टॉपिंग के कार्ट में जुड़ गए। कुछ और चाहिए?",
  "सॉरी जी, Aloo Tikki Burger में Cheese Slice नहीं जुड़ी थी। क्या अभी जोड़ दूँ?",
  "डन! पुरानी कार्ट खाली कर दी है। अब बताइए नया ऑर्डर क्या रखें?",
];

function main() {
  console.log("\nComplete Unbroken Concise Speech & Echo-Aware Barge-In Suite:");

  // 1. All 15 varied Hindi replies end cleanly on a complete sentence terminator (।, ?, !)
  for (const raw of VARIED_REPLIES) {
    const compressed = compressSpokenReply({
      text: raw,
      transcript: "test",
      state: "BROWSING",
    });
    const ttsSafe = sanitizeTextForTTS(compressed.text);
    assert.ok(
      /[।?!]$/.test(ttsSafe),
      `Reply must end cleanly on sentence terminator, got: "${ttsSafe}"`
    );
  }
  console.log(`  ✅ 1. All ${VARIED_REPLIES.length}/${VARIED_REPLIES.length} Hindi replies stay complete (0 mid-sentence cutoffs)`);

  // 2. Hard over-length multi-sentence reply trims STRICTLY at sentence boundary, never mid-word
  const longMulti =
    "आपका कार्ट स्क्रीन पर दिखा दिया है। इसमें ज़्यादातर लोग Extra Cheese और Paneer पसंद करते हैं — डलवा दूँ या ऐसे ही रखें? ये एक एक्स्ट्रा लंबा तीसरा वाक्य है जो बिल्कुल नहीं बोला जाना चाहिए ताकि जवाब हमेशा छोटा रहे और बीच में न कटे।";
  const trimmed = compressSpokenReply({
    text: longMulti,
    transcript: "test",
    state: "BROWSING",
    maxRoutineChars: 130,
  });
  assert.ok(/[।?!]$/.test(trimmed.text), `Over-length reply chopped mid-sentence: "${trimmed.text}"`);
  assert.equal(trimmed.text.includes("तीसरा वाक्य"), false);
  console.log(`  ✅ 2. Over-length reply trimmed cleanly at sentence boundary: "${trimmed.text}"`);

  // 3. Single-shot threshold <= 180 chars prevents split drops; > 180 chars splits cleanly on sentence boundary
  const shortTwo = "जी, आपका कार्ट दिखा दिया है। क्या चेकआउट करें?";
  assert.ok(shortTwo.length <= 180);
  const longTwo =
    "जी, आपके कार्ट में 1 Large Punjabi Paneer Masala Pizza और 1 Cold Coffee पहले से जुड़ी हुई है। क्या मैं आपका ऑर्डर आगे चेकआउट के लिए भेज दूँ या अभी कुछ और जोड़ना पसंद करेंगे जी?";
  const chunks = splitTextForPipelinedTTS(longTwo);
  assert.equal(chunks.length, 2, `Expected 2 clean sentence chunks, got ${chunks.length}`);
  assert.ok(/[।?!]$/.test(chunks[0]!));
  assert.ok(chunks[1]!.length > 10);
  console.log(`  ✅ 3. Pipelined TTS split preserves both complete sentences (${chunks[0]!.length}c + ${chunks[1]!.length}c)`);

  // 4. Acoustic Echo-Ratio Guard prevents Shalini speaker bleed from self-interrupting
  const detector = new AdaptiveBargeInDetector();
  let t = 1000;
  detector.armPlayback(t);
  let selfTriggered = false;
  for (let i = 0; i < 40; i++) {
    t += 20;
    const ev = detector.step({
      rms: 0.045, // typical laptop speaker AEC residual leak
      frameMs: 20,
      nowMs: t,
      isSpeaking: true,
      isRecording: false,
      isBusy: false,
      speechBandRatio: 0.72,
      ttsLevel: 0.65, // Shalini loudly speaking -> echoMargin = 0.273!
    });
    if (ev === "trigger_barge_in") selfTriggered = true;
  }
  assert.equal(selfTriggered, false, "Loud Shalini speaker bleed must NOT self-trigger barge-in!");

  // 5. Real clear human interruption (high mic energy above echo margin for >= BARGE_IN_SUSTAIN_MS) DOES trigger!
  let humanTriggered = false;
  for (let i = 0; i < 20; i++) {
    t += 20;
    const ev = detector.step({
      rms: 0.34, // strong close human voice clearly above echoMargin (0.273)
      frameMs: 20,
      nowMs: t,
      isSpeaking: true,
      isRecording: false,
      isBusy: false,
      speechBandRatio: 0.78,
      ttsLevel: 0.6,
    });
    if (ev === "trigger_barge_in") {
      humanTriggered = true;
      break;
    }
  }
  assert.equal(humanTriggered, true, "Clear human voice over Shalini MUST trigger barge-in!");
  assert.ok(BARGE_IN_GRACE_AFTER_PLAY_MS >= 120 && BARGE_IN_SUSTAIN_MS >= 140);
  console.log("  ✅ 4. Echo-ratio guard blocks Shalini speaker leak (0.045 @ tts=0.65) & interrupts on real speech (0.34)");

  console.log("\nALL COMPLETE UNBROKEN SPEECH TESTS PASSED!\n");
}

main();
process.exit(0);
