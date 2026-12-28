import assert from "node:assert/strict";
import { splitTextForPipelinedTTS } from "@/lib/mascot/normalizer";

function main() {
  console.log("\nSentence Split (Pipelined TTS) Tests:");

  // 1. Splits 2-sentence Devanagari cleanly on danda ।
  const s1 = splitTextForPipelinedTTS(
    "जी, ये रहे हमारे पिज़्ज़ा! कौन सा चुनना चाहेंगे?"
  );
  assert.deepEqual(s1, ["जी, ये रहे हमारे पिज़्ज़ा!", "कौन सा चुनना चाहेंगे?"]);

  const s2 = splitTextForPipelinedTTS(
    "बिल्कुल जी, 1 Margherita कार्ट में जुड़ गया है। कुछ और चाहिए या checkout करें?"
  );
  assert.deepEqual(s2, [
    "बिल्कुल जी, 1 Margherita कार्ट में जुड़ गया है।",
    "कुछ और चाहिए या checkout करें?",
  ]);

  // 2. Single sentence stays as 1 chunk
  const single = splitTextForPipelinedTTS("जी, आपका कार्ट खाली है!");
  assert.deepEqual(single, ["जी, आपका कार्ट खाली है!"]);

  // 3. NEVER splits decimals or grouped phone numbers
  const price = splitTextForPipelinedTTS("कुल बिल ₹449.50 रुपये है जी।");
  assert.deepEqual(price, ["कुल बिल ₹449.50 रुपये है जी।"]);

  const phone = splitTextForPipelinedTTS(
    "आपका नंबर 98, 765, 432, 10 सेव है। क्या ये सही है?"
  );
  assert.deepEqual(phone, [
    "आपका नंबर 98, 765, 432, 10 सेव है।",
    "क्या ये सही है?",
  ]);

  // 4. Caps at max 2 chunks even if 3 sentences exist
  const three = splitTextForPipelinedTTS("पहला वाक्य। दूसरा वाक्य। तीसरा वाक्य।");
  assert.equal(three.length, 2);
  assert.equal(three[0], "पहला वाक्य।");
  assert.equal(three[1], "दूसरा वाक्य। तीसरा वाक्य।");

  // 5. Empty input
  assert.deepEqual(splitTextForPipelinedTTS("   "), []);

  console.log("  ✅ Devanagari danda, ?, ! splitting verified");
  console.log("  ✅ Decimal (₹449.50) & grouped phone (98, 765, 432, 10) protection verified");
  console.log("  ✅ Max 2-chunk cap verified");
  console.log("\nAll Sentence Split tests PASSED!\n");
}

main();
