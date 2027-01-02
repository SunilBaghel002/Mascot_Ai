import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { detectSttHallucination } from "@/lib/mascot/sarvamClient";

function main() {
  console.log("\nSTT Hallucination & Silence Gate Regression Suite:");

  // 1. Exact screenshot menu-dump hallucination string -> MUST be flagged!
  const screenshotHallucination =
    "1 Italian thin crushed veggie pizza, 4 Cheese Pizza Burger, 4 Momo Lovers Combo, 10 Brownie Lava Bread, 11 Brownie Sundae, 12 Bombay Club Sandwich, 13 Brownie Lava Bread, 14 Brownie Sundae, 17 Brownie Lava Bread, 18 Brownie Sundae, 19 Brownie Lava Bread, 20 Brownie Sundae.";
  const r1 = detectSttHallucination(screenshotHallucination, 3500);
  assert.equal(r1.isHallucination, true, "Screenshot hallucination MUST be flagged");
  assert.ok(r1.reason, "Must include filteredReason");
  console.log(`  ✅ 1. Exact screenshot menu dump caught (${r1.reason})`);

  // 2. Normal multi-item real voice order -> MUST PASS (NOT falsely flagged)!
  const realOrder =
    "1 Italian thin crust veggie pizza, 1 Maharaja cheese crust with Coke, 1 Farmhouse pizza";
  const r2 = detectSttHallucination(realOrder, 5500);
  assert.equal(r2.isHallucination, false, `Real order must NOT be flagged, got ${r2.reason}`);
  console.log("  ✅ 2. Real multi-item voice order passes cleanly");

  // 3. Impossible speech rate (50 words in 2000ms -> 25 wps) -> caught as IMPOSSIBLE_SPEECH_RATE
  const fiftyWords = Array.from({ length: 50 }, (_, i) => `word${i}`).join(" ");
  const r3 = detectSttHallucination(fiftyWords, 2000);
  assert.equal(r3.isHallucination, true);
  assert.equal(r3.reason, "IMPOSSIBLE_SPEECH_RATE");
  console.log("  ✅ 3. 50 words in 2.0s caught as IMPOSSIBLE_SPEECH_RATE");

  // 4. Combo plus-sign dump -> caught as MENU_COMBO_PLUS_DUMP
  const plusDump = "Veg Wrap + Fries + Coke + Chocolava + Garlic Bread";
  const r4 = detectSttHallucination(plusDump, 4000);
  assert.equal(r4.isHallucination, true);
  assert.equal(r4.reason, "MENU_COMBO_PLUS_DUMP");
  console.log("  ✅ 4. Combo ' + ' dump caught as MENU_COMBO_PLUS_DUMP");

  // 5. Repetitive decoder loop -> caught as REPETITIVE_LOOP
  const loop = "thank you so much thank you so much thank you so much thank you so much";
  const r5 = detectSttHallucination(loop, 3000);
  assert.equal(r5.isHallucination, true);
  assert.equal(r5.reason, "REPETITIVE_LOOP");
  console.log("  ✅ 5. Repetitive n-gram loop caught as REPETITIVE_LOOP");

  // 6. Verify sarvamClient.ts & stt/route.ts do NOT send keyterms/prompt menu dump!
  const sarvamSrc = fs.readFileSync(path.resolve("lib/mascot/sarvamClient.ts"), "utf8");
  const sttRouteSrc = fs.readFileSync(path.resolve("app/api/mascot/stt/route.ts"), "utf8");
  assert.equal(
    /keyterms:\s*input\.keyterms/.test(sarvamSrc),
    false,
    "sarvamClient.ts MUST NOT pass menu keyterms to Sarvam saaras:v4!"
  );
  assert.equal(
    sttRouteSrc.includes("buildCafeSttKeyterms"),
    false,
    "stt/route.ts MUST NOT call buildCafeSttKeyterms()!"
  );
  assert.ok(sttRouteSrc.includes("detectSttHallucination"), "stt/route.ts must run detectSttHallucination");
  console.log("  ✅ 6. Confirmed zero menu list prompt/keyterms sent to Sarvam STT");

  // 7. Verify frontend silence/voiced-frame/echo gating constants exist (via voiceEngine.ts)
  const voiceEngineSrc = fs.readFileSync(path.resolve("lib/mascot/voiceEngine.ts"), "utf8");
  assert.match(voiceEngineSrc, /MIN_VALID_SPEECH_PEAK_RMS\s*=\s*(0\.015|0\.018|0\.025)/, "voiceEngine.ts missing peak RMS gate");
  assert.match(voiceEngineSrc, /MIN_VOICED_FRAME_MS\s*=\s*(140|180)/, "voiceEngine.ts missing voicedFrameMs gate");
  assert.ok(voiceEngineSrc.includes("POST_TTS_ECHO_COOLDOWN_MS = 220"), "voiceEngine.ts missing echo cooldown");
  assert.match(voiceEngineSrc, /BARGE_IN_SUSTAIN_MS\s*=\s*(140|160|180|220)/, "voiceEngine.ts missing echo-safe barge-in sustain (>=140ms)");
  for (const [label, file] of [
    ["useMascotSession.ts", "lib/mascot-bridge/useMascotSession.ts"],
    ["mascot-agent-test/page.tsx", "app/mascot-agent-test/page.tsx"],
  ] as const) {
    const src = fs.readFileSync(path.resolve(file), "utf8");
    assert.ok(src.includes("MIN_VALID_SPEECH_PEAK_RMS"), `${label} missing peak RMS gate`);
    assert.ok(src.includes("MIN_VOICED_FRAME_MS"), `${label} missing voicedFrameMs gate`);
    assert.ok(src.includes("POST_TTS_ECHO_COOLDOWN_MS"), `${label} missing echo cooldown`);
    assert.match(src, /BARGE_IN_SUSTAIN_MS\s*=\s*(140|180|220)/, `${label} missing echo-safe barge-in sustain (>=140ms)`);
  }
  console.log("  ✅ 7. Frontend silence/voiced-frame/echo gating verified on both voice surfaces");

  console.log("\nALL STT HALLUCINATION GUARD TESTS PASSED!\n");
}

main();
process.exit(0);
