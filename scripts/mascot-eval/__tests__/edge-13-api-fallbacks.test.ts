import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as sttPost } from "@/app/api/mascot/stt/route";
import { POST as ttsPost } from "@/app/api/mascot/tts/route";
import { GeminiChatError, runMascotChatTurn } from "@/lib/mascot/geminiClient";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import { buildOfflineFallbackPayload } from "@/lib/mascot/sarvamClient";
import synonyms from "@/lib/mascot/synonyms.json";

const EMPTY_MENU: LiveMenuContext = {
  categories: [],
  offScheduleCategories: [],
  items: [],
  unavailableItems: [],
  synonyms,
  istTimestamp: {
    dateStr: "2026-12-28",
    timeStr: "16:40",
    day: 1,
    hour: 16,
    minute: 40,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 0,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function makeAudibleWav(): Buffer {
  const buf = Buffer.alloc(44 + 8000 * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(8000 * 2, 40);
  buf.writeInt16LE(5000, 44);
  buf.writeInt16LE(-5000, 46);
  return buf;
}

async function callSttMock(
  handler: () => Promise<Response>,
  ipSuffix: string
): Promise<{ status: number; json: Record<string, unknown>; calls: number }> {
  const origFetch = globalThis.fetch;
  const origKey = process.env.SARVAM_API_KEY;
  process.env.SARVAM_API_KEY = "super-secret-never-leak-key";
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return handler();
  }) as typeof fetch;

  try {
    const fd = new FormData();
    fd.append("audio", new Blob([new Uint8Array(makeAudibleWav())], { type: "audio/wav" }), "t.wav");
    fd.append("durationMs", "500");
    const req = new NextRequest("http://localhost:3000/api/mascot/stt", {
      method: "POST",
      body: fd,
      headers: { "x-forwarded-for": `10.13.0.${ipSuffix}` },
    });
    const res = await sttPost(req);
    const json = (await res.json()) as Record<string, unknown>;
    assert.ok(!JSON.stringify(json).includes("super-secret-never-leak-key"), "API key leaked!");
    return { status: res.status, json, calls };
  } finally {
    globalThis.fetch = origFetch;
    if (origKey === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = origKey;
  }
}

async function main(): Promise<void> {
  console.log("\nEdge Case #13 — API Quota (402), Rate Limit (429) & Network Fallbacks Tests:");

  // 1. Sarvam STT 402 -> SARVAM_QUOTA_EXCEEDED, retryable:false, mood:error_offline, 0 retries (1 call)
  const stt402 = await callSttMock(
    async () => new Response(JSON.stringify({ message: "Quota empty" }), { status: 402 }),
    "1"
  );
  assert.equal(stt402.status, 402);
  assert.equal(stt402.json.errorCode, "SARVAM_QUOTA_EXCEEDED");
  assert.equal(stt402.json.retryable, false);
  assert.equal(stt402.json.mood, "error_offline");
  assert.equal(stt402.calls, 1, "402 must NEVER be retried");
  assert.ok(Array.isArray(stt402.json.quickChips) && stt402.json.quickChips.length >= 3);
  console.log("  ✅ Sarvam STT 402 -> SARVAM_QUOTA_EXCEEDED, retryable=false, 0 retries, fallback chips");

  // 2. Sarvam STT timeout -> STT_TIMEOUT (504), retryable:true, 0 retries
  const sttTimeout = await callSttMock(async () => {
    const err = new Error("Aborted");
    err.name = "AbortError";
    throw err;
  }, "2");
  assert.equal(sttTimeout.status, 504);
  assert.equal(sttTimeout.json.errorCode, "STT_TIMEOUT");
  assert.equal(sttTimeout.json.retryable, true);
  assert.equal(sttTimeout.json.mood, "error_offline");
  assert.equal(sttTimeout.calls, 1, "Timeouts must not retry");
  console.log("  ✅ Sarvam STT timeout -> STT_TIMEOUT (504), retryable=true, 0 retries");

  // 3. Sarvam STT 503 -> NETWORK_ERROR (502), retryable:true, 1 retry (2 calls total)
  const stt503 = await callSttMock(
    async () => new Response("Service Unavailable", { status: 503 }),
    "3"
  );
  assert.equal(stt503.status, 502);
  assert.equal(stt503.json.errorCode, "NETWORK_ERROR");
  assert.equal(stt503.json.retryable, true);
  assert.equal(stt503.calls, 2, "Transient 503 should perform exactly 1 retry");
  console.log("  ✅ Sarvam STT 503 -> NETWORK_ERROR (502), retryable=true, exactly 1 retry");

  // 4. Network TypeError: fetch failed -> NETWORK_ERROR (502), 1 retry
  const sttNet = await callSttMock(async () => {
    throw new TypeError("fetch failed");
  }, "4");
  assert.equal(sttNet.status, 502);
  assert.equal(sttNet.json.errorCode, "NETWORK_ERROR");
  assert.equal(sttNet.calls, 2);
  console.log("  ✅ Network 'TypeError: fetch failed' -> NETWORK_ERROR (502), exactly 1 retry");

  // 5. Sarvam TTS 402 -> SARVAM_QUOTA_EXCEEDED, retryable:false, mood:error_offline, 0 retries
  const origFetch = globalThis.fetch;
  const origKey = process.env.SARVAM_API_KEY;
  process.env.SARVAM_API_KEY = "super-secret-tts-key";
  let ttsCalls = 0;
  globalThis.fetch = (async () => {
    ttsCalls++;
    return new Response(JSON.stringify({ error: "No credits" }), { status: 402 });
  }) as typeof fetch;
  try {
    const req = new NextRequest("http://localhost:3000/api/mascot/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.13.0.5" },
      body: JSON.stringify({ text: "नमस्ते जी, आपका स्वागत है।" }),
    });
    const res = await ttsPost(req);
    const json = (await res.json()) as Record<string, unknown>;
    assert.equal(res.status, 402);
    assert.equal(json.errorCode, "SARVAM_QUOTA_EXCEEDED");
    assert.equal(json.retryable, false);
    assert.equal(json.mood, "error_offline");
    assert.equal(ttsCalls, 1);
    assert.ok(!JSON.stringify(json).includes("super-secret-tts-key"));
  } finally {
    globalThis.fetch = origFetch;
    if (origKey === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = origKey;
  }
  console.log("  ✅ Sarvam TTS 402 -> SARVAM_QUOTA_EXCEEDED, retryable=false, 0 retries, no leaks");

  // 6. Gemini 429 -> GEMINI_RATE_LIMITED (0 retries)
  let g429Calls = 0;
  await assert.rejects(
    () =>
      runMascotChatTurn({
        request: {
          sessionId: "e13-g429",
          transcript: "Pizza dikhao",
          history: [],
          cartSnapshot: [],
          customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
        },
        menuContext: EMPTY_MENU,
        generateFn: async () => {
          g429Calls++;
          throw Object.assign(new Error("RESOURCE_EXHAUSTED"), { status: 429 });
        },
      }),
    (err: unknown) => err instanceof GeminiChatError && err.errorCode === "GEMINI_RATE_LIMITED" && err.httpStatus === 429
  );
  assert.equal(g429Calls, 1, "Gemini 429 must NEVER retry");
  console.log("  ✅ Gemini 429 -> GEMINI_RATE_LIMITED (429), 0 retries");

  // 7. Gemini timeout -> NETWORK_ERROR (504, 0 retries)
  let gTimeCalls = 0;
  await assert.rejects(
    () =>
      runMascotChatTurn({
        request: {
          sessionId: "e13-gtime",
          transcript: "Pizza dikhao",
          history: [],
          cartSnapshot: [],
          customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
        },
        menuContext: EMPTY_MENU,
        timeoutMs: 30,
        generateFn: async ({ signal }) => {
          gTimeCalls++;
          await new Promise((_, rej) => {
            signal.addEventListener("abort", () => rej(new Error("aborted")));
          });
          return { replyText: "", toolCalls: [] };
        },
      }),
    (err: unknown) => err instanceof GeminiChatError && err.errorCode === "NETWORK_ERROR" && err.httpStatus === 504
  );
  assert.equal(gTimeCalls, 1, "Gemini timeout must not retry");
  console.log("  ✅ Gemini timeout -> NETWORK_ERROR (504), 0 retries");

  // 8. Fallback payload check
  const fb = buildOfflineFallbackPayload("GEMINI_RATE_LIMITED", 100, "Busy");
  assert.equal(fb.mood, "error_offline");
  assert.equal(fb.retryable, true);
  assert.deepEqual(
    fb.quickChips.map((c) => c.label),
    ["Menu Dekhein", "Cart / Checkout", "Dobara Try Karein"]
  );
  console.log("  ✅ Offline fallback payload includes mood:error_offline + manual touch chips");

  console.log("\nAll Edge Case #13 (API Quota / Rate Limit / Network Drop) tests PASSED!\n");
}

main().catch((err) => {
  console.error("Edge Case #13 tests FAILED:", err);
  process.exit(1);
});
