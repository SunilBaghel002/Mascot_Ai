import assert from "node:assert/strict";
import {
  AdaptiveBargeInDetector,
  BARGE_IN_GRACE_AFTER_PLAY_MS,
  BARGE_IN_SUSTAIN_MS,
  computeSpeechBandEnergyRatio,
  downsampleTo16kHz,
  encodePcm16kHzWav,
  PcmPreRollRingBuffer,
  POST_TTS_ECHO_COOLDOWN_MS,
  PRE_ROLL_SAMPLES,
  TurnCancellationGuard,
  VOICE_SAMPLE_RATE,
} from "@/lib/mascot/voiceEngine";

function main() {
  console.log("\nVoice Barge-In & Pre-Roll WAV Engine Tests:");

  // 1. PCM Float32 -> 16 kHz mono WAV header & length accuracy
  const samples = new Float32Array(VOICE_SAMPLE_RATE); // 1.0 second @ 16 kHz
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.sin((2 * Math.PI * 440 * i) / VOICE_SAMPLE_RATE) * 0.5;
  }
  const wav = encodePcm16kHzWav(samples, VOICE_SAMPLE_RATE);
  const view = new DataView(wav);
  const ascii = (start: number, len: number) =>
    String.fromCharCode(...new Uint8Array(wav, start, len));
  assert.equal(ascii(0, 4), "RIFF");
  assert.equal(ascii(8, 4), "WAVE");
  assert.equal(ascii(12, 4), "fmt ");
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // Mono
  assert.equal(view.getUint32(24, true), 16_000);
  assert.equal(view.getUint16(34, true), 16); // 16-bit
  assert.equal(ascii(36, 4), "data");
  assert.equal(view.getUint32(40, true), samples.length * 2);
  assert.equal(wav.byteLength, 44 + samples.length * 2);
  console.log(`  ✅ 1. 16 kHz mono WAV encoder valid (${wav.byteLength} bytes for 1.0s)`);

  // 2. Downsampler 48 kHz -> 16 kHz
  const src48 = new Float32Array(4800).fill(0.25);
  const dst16 = downsampleTo16kHz(src48, 48_000);
  assert.equal(dst16.length, 1600);
  assert.ok(Math.abs(dst16[0]! - 0.25) < 1e-4);
  console.log("  ✅ 2. 48 kHz -> 16 kHz downsampling exact");

  // 3. Rolling 450 ms pre-roll ring buffer preserves oldest -> newest without clipping
  const ring = new PcmPreRollRingBuffer(PRE_ROLL_SAMPLES); // 7,200 samples
  const firstChunk = new Float32Array(5000).map((_, i) => i);
  const secondChunk = new Float32Array(4000).map((_, i) => 5000 + i);
  ring.push(firstChunk);
  ring.push(secondChunk);
  const snap = ring.snapshot();
  assert.equal(snap.length, PRE_ROLL_SAMPLES);
  assert.equal(snap[0], 1800, "Oldest surviving sample must be 1800 (9000 - 7200)");
  assert.equal(snap[snap.length - 1], 8999, "Newest sample must be 8999");
  console.log(`  ✅ 3. Rolling 450 ms ring buffer preserves leading frames (${snap.length} samples)`);

  // 4. Adaptive barge-in detector: ignores onset grace pop, triggers after 140ms sustain, 0ms cooldown!
  const detector = new AdaptiveBargeInDetector();
  const t0 = 10_000;
  detector.armPlayback(t0);
  // During 120ms grace period -> MUST NOT trigger even on loud pop
  assert.equal(
    detector.step({
      rms: 0.12,
      frameMs: 20,
      nowMs: t0 + BARGE_IN_GRACE_AFTER_PLAY_MS - 10,
      isSpeaking: true,
      isRecording: false,
      isBusy: false,
      speechBandRatio: 0.9,
    }),
    "none"
  );
  // After grace period -> 11 × 20ms = 220ms echo-safe sustain triggers barge-in cleanly!
  let fired = false;
  for (let i = 1; i <= 12; i++) {
    const ev = detector.step({
      rms: 0.05,
      frameMs: 20,
      nowMs: t0 + BARGE_IN_GRACE_AFTER_PLAY_MS + i * 20,
      isSpeaking: true,
      isRecording: false,
      isBusy: false,
      speechBandRatio: 0.85,
    });
    if (ev === "trigger_barge_in") {
      fired = true;
      break;
    }
  }
  assert.equal(fired, true, `Expected barge-in trigger after ${BARGE_IN_SUSTAIN_MS}ms sustain`);

  // Non-speech sharp desk tap (low speechBandRatio) must NOT trigger barge-in
  detector.armPlayback(t0 + 2000);
  let tapFired = false;
  for (let i = 1; i <= 10; i++) {
    const ev = detector.step({
      rms: 0.1,
      frameMs: 20,
      nowMs: t0 + 2000 + BARGE_IN_GRACE_AFTER_PLAY_MS + i * 20,
      isSpeaking: true,
      isRecording: false,
      isBusy: false,
      speechBandRatio: 0.1,
    });
    if (ev === "trigger_barge_in") tapFired = true;
  }
  assert.equal(tapFired, false, "Low speech-band click must NOT false-trigger barge-in");

  // Natural playback end enforces 220ms room-tail cooldown
  detector.markNaturalPlaybackEnd(20_000);
  assert.equal(
    detector.step({
      rms: 0.05,
      frameMs: 20,
      nowMs: 20_000 + POST_TTS_ECHO_COOLDOWN_MS - 40,
      isSpeaking: false,
      isRecording: false,
      isBusy: false,
    }),
    "none"
  );
  console.log("  ✅ 4. Adaptive barge-in (120ms grace, 140ms sustain, speech-band check, 220ms tail cooldown)");

  // 5. Speech-band energy ratio helper (bins 10..70 = 468..3281 Hz @ 48kHz/1024)
  const speechBins = new Uint8Array(512).fill(0);
  for (let i = 10; i <= 70; i++) speechBins[i] = 200; // inside 300-3400Hz @ 48kHz/1024
  assert.ok(computeSpeechBandEnergyRatio(speechBins, 48_000, 1024) > 0.9);
  const hissBins = new Uint8Array(512).fill(0);
  for (let i = 300; i < 512; i++) hissBins[i] = 200; // high-freq hiss
  assert.ok(computeSpeechBandEnergyRatio(hissBins, 48_000, 1024) < 0.05);
  console.log("  ✅ 5. Speech-band energy ratio separates voice from hiss/clicks");

  // 6. TurnCancellationGuard & user-protection invariant
  const guard = new TurnCancellationGuard();
  const turnN = guard.startNewTurn();
  assert.equal(guard.canPlayTts(turnN), true);

  // Interrupt bumps generation ID -> stale Sentence-2 TTS from turn N is strictly blocked!
  const turnNPlus1 = guard.interrupt();
  assert.ok(turnNPlus1 > turnN);
  assert.equal(guard.canPlayTts(turnN), false, "Stale turn N TTS MUST NEVER play after interrupt");
  assert.equal(guard.isCurrentTurn(turnN), false);

  // Never play TTS while user is actively speaking!
  guard.setPhase("user_speaking");
  assert.equal(guard.canPlayTts(turnNPlus1), false, "TTS MUST NOT interrupt user_speaking");
  guard.setPhase("thinking");
  assert.equal(guard.canPlayTts(turnNPlus1), true);
  console.log("  ✅ 6. TurnCancellationGuard blocks stale turns & protects user_speaking");

  console.log("\nALL VOICE BARGE-IN & PRE-ROLL WAV TESTS PASSED!\n");
}

main();
process.exit(0);
