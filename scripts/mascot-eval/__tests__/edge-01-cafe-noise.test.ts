import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as sttPost } from "@/app/api/mascot/stt/route";
import { POST as chatPost } from "@/app/api/mascot/chat/route";
import {
  buildCafeSttKeyterms,
  isNoisyOrEmptyTranscript,
  resolveMinSttConfidence,
} from "@/lib/mascot/sarvamClient";

const EXPECTED_RECOVERY =
  "माफ़ कीजिए, शोर की वजह से ठीक से सुनाई नहीं दिया — दोबारा बोलिए या नीचे बटन दबाएं।";

function makeAudibleWav(durationMs = 600, sampleRate = 8000): Buffer {
  const numSamples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  // Non-silent amplitude so silence short-circuit does not bypass mocked Sarvam response
  buf.writeInt16LE(5000, 44);
  buf.writeInt16LE(-5000, 46);
  return buf;
}

async function runSttWithMock(
  mockPayload: Record<string, unknown>,
  ipSuffix: string
): Promise<{ status: number; json: Record<string, unknown>; headers: Headers }> {
  const origFetch = globalThis.fetch;
  const origKey = process.env.SARVAM_API_KEY;
  const origTelemetryMode = process.env.MASCOT_TELEMETRY_MODE;
  process.env.SARVAM_API_KEY = "mock-stt-key-edge-01";
  process.env.MASCOT_TELEMETRY_MODE = "stdout";

  const logs: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args.map(String).join(" "));
  };

  globalThis.fetch = (async () =>
    new Response(JSON.stringify(mockPayload), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;

  try {
    const wav = makeAudibleWav(600);
    const fd = new FormData();
    fd.append("audio", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "noise.wav");
    fd.append("durationMs", "600");

    const req = new NextRequest("http://localhost:3000/api/mascot/stt", {
      method: "POST",
      body: fd,
      headers: { "x-forwarded-for": `10.1.0.${ipSuffix}` },
    });
    const res = await sttPost(req);
    const json = (await res.json()) as Record<string, unknown>;

    // Verify telemetry emitted eventType:"stt", emptyTranscript when empty, and ZERO audio bytes
    const sttLogLine = logs.find((l) => l.includes('"eventType":"stt"'));
    assert.ok(sttLogLine, "Expected telemetry log line with eventType:'stt'");
    assert.ok(!sttLogLine!.includes("RIFF"), "Telemetry must never contain raw audio bytes");
    if (json.empty === true) {
      assert.ok(
        sttLogLine!.includes('"emptyTranscript":true'),
        `Expected emptyTranscript:true in telemetry, got: ${sttLogLine}`
      );
    }

    return { status: res.status, json, headers: res.headers };
  } finally {
    console.log = origLog;
    globalThis.fetch = origFetch;
    if (origKey === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = origKey;
    if (origTelemetryMode === undefined) delete process.env.MASCOT_TELEMETRY_MODE;
    else process.env.MASCOT_TELEMETRY_MODE = origTelemetryMode;
  }
}

async function main(): Promise<void> {
  console.log("\nEdge Case #1 — Background Cafe Noise Tests:");

  // Unit checks for noise classifier
  assert.equal(isNoisyOrEmptyTranscript(""), true);
  assert.equal(isNoisyOrEmptyTranscript("   \n  "), true);
  assert.equal(isNoisyOrEmptyTranscript("..."), true);
  assert.equal(isNoisyOrEmptyTranscript(", , ! ?"), true);
  assert.equal(isNoisyOrEmptyTranscript("a"), true);
  assert.equal(isNoisyOrEmptyTranscript("ummm"), true);
  assert.equal(isNoisyOrEmptyTranscript("2"), false, "Digits must remain valid");
  assert.equal(isNoisyOrEmptyTranscript("ok"), false, "'ok' must remain valid");
  assert.equal(isNoisyOrEmptyTranscript("जी"), false, "'जी' must remain valid");
  assert.equal(isNoisyOrEmptyTranscript("Pizza dikhao"), false);
  assert.equal(resolveMinSttConfidence(), 0.45);
  const keyterms = await buildCafeSttKeyterms();
  assert.equal(
    keyterms.some((t) => /packaged|250ml|off[\s-]*hours/i.test(t)),
    false,
    "STT keyterms must exclude packaging/volume SKU tokens that cause phantom hits"
  );
  console.log("  ✅ Noise transcript classifier, threshold (0.45) & clean keyterms verified");

  // (a0) Phantom keyterm hallucination ("Packaged Coke 250ml") with no order verb on low confidence
  const resPhantom = await runSttWithMock(
    { transcript: "Packaged Coke 250ml", language_code: "en-IN", language_probability: 0.6 },
    "1b"
  );
  assert.equal(resPhantom.status, 200);
  assert.equal(resPhantom.json.transcript, "");
  assert.equal(resPhantom.json.empty, true);
  assert.equal(resPhantom.json.lowConfidence, true);
  console.log("  ✅ (a0) Phantom 'Packaged Coke 250ml' hallucination rejected as lowConfidence");

  // (a) Empty transcript from Sarvam STT
  const resEmpty = await runSttWithMock(
    { transcript: "   ", language_code: "hi-IN", language_probability: 0.8 },
    "1"
  );
  assert.equal(resEmpty.status, 200);
  assert.equal(resEmpty.json.transcript, "");
  assert.equal(resEmpty.json.empty, true);
  console.log("  ✅ (a) Empty whitespace STT transcript -> empty:true + telemetry");

  // (b) Punctuation-only "..." from Sarvam STT
  const resPunct = await runSttWithMock(
    { transcript: "...", language_code: "hi-IN", language_probability: 0.9 },
    "2"
  );
  assert.equal(resPunct.status, 200);
  assert.equal(resPunct.json.transcript, "");
  assert.equal(resPunct.json.empty, true);
  console.log("  ✅ (b) Punctuation-only '...' STT transcript -> empty:true + telemetry");

  // (c) Low-confidence mocked Sarvam payload
  const resLowConf = await runSttWithMock(
    { transcript: "Margherita", language_code: "hi-IN", language_probability: 0.12 },
    "3"
  );
  assert.equal(resLowConf.status, 200);
  assert.equal(resLowConf.json.transcript, "");
  assert.equal(resLowConf.json.empty, true);
  assert.equal(resLowConf.json.lowConfidence, true);
  assert.equal(resLowConf.headers.get("X-Mascot-Low-Confidence"), "true");
  console.log("  ✅ (c) Low-confidence (0.12 < 0.35) -> empty:true, lowConfidence:true");

  // (d) Valid transcript with high confidence passes through cleanly
  const resGood = await runSttWithMock(
    { transcript: "Pizza dikhao", language_code: "hi-IN", language_probability: 0.92 },
    "4"
  );
  assert.equal(resGood.status, 200);
  assert.equal(resGood.json.transcript, "Pizza dikhao");
  assert.equal(resGood.json.empty, undefined);
  console.log("  ✅ (d) High-confidence valid speech passes through untouched");

  // (e) Empty & noise transcripts sent directly to POST /api/mascot/chat -> zero Gemini call!
  const origFetch = globalThis.fetch;
  let upstreamCalls = 0;
  globalThis.fetch = (async () => {
    upstreamCalls++;
    throw new Error("Gemini/upstream must NEVER be called for empty/noise transcripts!");
  }) as typeof fetch;

  try {
    for (const [idx, noise] of ["", "...", "   ", "ummm"].entries()) {
      const req = new NextRequest("http://localhost:3000/api/mascot/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": `10.1.0.5${idx}`,
        },
        body: JSON.stringify({
          sessionId: `edge01-chat-${idx}-${Date.now()}`,
          transcript: noise,
          history: [],
          cartSnapshot: [],
          customerContext: {
            hasDeliveryGps: false,
            currentPage: "/menu",
            hasSeenSummary: false,
          },
        }),
      });
      const res = await chatPost(req);
      const body = (await res.json()) as {
        replyTextHindi: string;
        displayText: string;
        mood: string;
        toolCalls: unknown[];
        quickChips: unknown[];
      };
      assert.equal(res.status, 200);
      assert.equal(body.mood, "confused");
      assert.equal(body.replyTextHindi, EXPECTED_RECOVERY);
      assert.equal(body.displayText, EXPECTED_RECOVERY);
      assert.deepEqual(body.toolCalls, []);
      assert.ok(body.quickChips.length >= 2 && body.quickChips.length <= 4);
    }
    assert.equal(upstreamCalls, 0, "Zero Gemini calls must be made");
    console.log("  ✅ (e) Direct chat empty/noise transcripts -> confused + exact Hindi + 0 Gemini calls");
  } finally {
    globalThis.fetch = origFetch;
  }

  console.log("\nAll Edge Case #1 (Background Cafe Noise) tests PASSED!\n");
}

main().catch((err) => {
  console.error("Edge Case #1 tests FAILED:", err);
  process.exit(1);
});
