import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as chatPost } from "@/app/api/mascot/chat/route";
import { POST as sttPost } from "@/app/api/mascot/stt/route";
import {
  checkAndRecordSessionTurn,
  checkRateLimit,
  getGuardStoreSizes,
  IDLE_TIMEOUT_SEC,
  INACTIVITY_TIMEOUT_MS,
  MAX_SESSION_TURNS,
  pruneExpiredGuards,
  resetSessionGuard,
} from "@/lib/mascot/guards";
import { MAX_AUDIO_BYTES } from "@/lib/mascot/sarvamClient";

function makeTinyWav(): Buffer {
  const buf = Buffer.alloc(44 + 1600);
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
  buf.writeUInt32LE(1600, 40);
  return buf;
}

async function main(): Promise<void> {
  console.log("\nEdge Case #14 — Cost Limits, 90s Auto-Pause, Audio Cap & Rate Limiting Tests:");

  // (a) Mock clock advancing 91s triggers inactivityPaused=true without crashing or wiping cart
  const origNow = Date.now;
  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;
  try {
    assert.equal(INACTIVITY_TIMEOUT_MS, 90_000);
    assert.equal(IDLE_TIMEOUT_SEC, 90);
    const sidIdle = "e14-idle-session";
    resetSessionGuard(sidIdle);
    const t1 = checkAndRecordSessionTurn(sidIdle);
    assert.equal(t1.inactivityPaused, false);
    assert.equal(t1.idleTimeoutSec, 90);

    fakeNow += 91_000; // advance 91 seconds
    const t2 = checkAndRecordSessionTurn(sidIdle);
    assert.equal(t2.allowed, true);
    assert.equal(t2.inactivityPaused, true);
    assert.equal(t2.isInactive, true);
    assert.equal(t2.idleMs, 91_000);
    resetSessionGuard(sidIdle);
    console.log("  ✅ (a) 91s inactivity triggers inactivityPaused=true & idleTimeoutSec=90 cleanly");

    // (e) Pruning evicts expired IP & session entries
    const pruneSid = "e14-prune-session";
    const pruneIp = "203.0.113.99";
    checkAndRecordSessionTurn(pruneSid);
    checkRateLimit(pruneIp, { bucket: "prune-bucket", windowMs: 60_000, maxRequests: 5 });
    const before = getGuardStoreSizes();
    assert.ok(before.sessionEntries >= 1 && before.rateLimitEntries >= 1);

    fakeNow += 2 * 60 * 60_000; // advance 2 hours
    const after = pruneExpiredGuards(fakeNow);
    assert.equal(after.sessionEntries, 0);
    assert.equal(after.rateLimitEntries, 0);
    console.log("  ✅ (e) pruneExpiredGuards() cleanly evicted expired IP & session entries");
  } finally {
    Date.now = origNow;
  }

  // (b) Turns 1..25 allowed; turn 26 blocked BEFORE Gemini with HTTP 429 & SESSION_LIMIT_REACHED
  const sidCap = `e14-cap-${Date.now()}`;
  resetSessionGuard(sidCap);
  for (let i = 1; i <= MAX_SESSION_TURNS; i++) {
    assert.equal(checkAndRecordSessionTurn(sidCap).allowed, true, `Turn ${i} should pass`);
  }
  const origFetch = globalThis.fetch;
  let geminiCalls = 0;
  globalThis.fetch = (async () => {
    geminiCalls++;
    throw new Error("Gemini must NOT be called after 25 turns!");
  }) as typeof fetch;
  try {
    const req26 = new NextRequest("http://localhost:3000/api/mascot/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "10.14.0.1",
      },
      body: JSON.stringify({
        sessionId: sidCap,
        transcript: "Pizza dikhao",
        history: [],
        cartSnapshot: [],
        customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
      }),
    });
    const res26 = await chatPost(req26);
    const body26 = (await res26.json()) as Record<string, unknown>;
    assert.equal(res26.status, 429);
    assert.equal(body26.errorCode, "SESSION_LIMIT_REACHED");
    assert.equal(body26.mood, "error_offline");
    assert.equal(body26.idleTimeoutSec, 90);
    assert.ok(Array.isArray(body26.quickChips) && body26.quickChips.length >= 2);
    assert.equal(geminiCalls, 0);
    resetSessionGuard(sidCap);
    console.log("  ✅ (b) Turns 1-25 allowed; turn 26 blocked with HTTP 429 SESSION_LIMIT_REACHED (0 Gemini calls)");
  } finally {
    globalThis.fetch = origFetch;
  }

  // (c) 31s audio, 0.1s audio, and 5.1 MB audio rejected with HTTP 400 BEFORE Sarvam
  const badAudios: Array<{ name: string; fd: () => FormData }> = [
    {
      name: "31s audio",
      fd: () => {
        const f = new FormData();
        f.append("audio", new Blob([new Uint8Array(makeTinyWav())], { type: "audio/wav" }), "long.wav");
        f.append("durationMs", "31000");
        return f;
      },
    },
    {
      name: "0.1s audio",
      fd: () => {
        const f = new FormData();
        f.append("audio", new Blob([new Uint8Array(makeTinyWav())], { type: "audio/wav" }), "short.wav");
        f.append("durationMs", "100");
        return f;
      },
    },
    {
      name: "5.1 MB audio",
      fd: () => {
        const f = new FormData();
        f.append("audio", new Blob([new Uint8Array(MAX_AUDIO_BYTES + 100_000)], { type: "audio/webm" }), "huge.webm");
        return f;
      },
    },
  ];

  let sarvamCalls = 0;
  globalThis.fetch = (async () => {
    sarvamCalls++;
    throw new Error("Sarvam must NOT be called for invalid audio!");
  }) as typeof fetch;
  try {
    for (const [idx, c] of badAudios.entries()) {
      const req = new NextRequest("http://localhost:3000/api/mascot/stt", {
        method: "POST",
        body: c.fd(),
        headers: { "x-forwarded-for": `10.14.0.2${idx}` },
      });
      const res = await sttPost(req);
      assert.equal(res.status, 400, `${c.name}: expected 400, got ${res.status}`);
    }
    assert.equal(sarvamCalls, 0);
    console.log("  ✅ (c) 31s / 0.1s / 5.1 MB audio rejected with HTTP 400 (0 Sarvam calls)");
  } finally {
    globalThis.fetch = origFetch;
  }

  // (d) Burst exceeding env-configured IP rate limit returns HTTP 429 + Retry-After
  const origChatRl = process.env.MASCOT_RL_CHAT_MAX;
  process.env.MASCOT_RL_CHAT_MAX = "2";
  try {
    const makeRlReq = () =>
      new NextRequest("http://localhost:3000/api/mascot/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "198.51.100.77",
        },
        body: JSON.stringify({
          sessionId: `e14-rl-${Date.now()}`,
          transcript: "...",
          history: [],
          cartSnapshot: [],
          customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
        }),
      });
    assert.equal((await chatPost(makeRlReq())).status, 200);
    assert.equal((await chatPost(makeRlReq())).status, 200);
    const res3 = await chatPost(makeRlReq());
    assert.equal(res3.status, 429);
    assert.ok(Number(res3.headers.get("Retry-After")) >= 1);
    const body3 = (await res3.json()) as Record<string, unknown>;
    assert.equal(body3.errorCode, "GEMINI_RATE_LIMITED");
    console.log("  ✅ (d) Burst exceeding IP rate limit returns HTTP 429 + Retry-After header");
  } finally {
    if (origChatRl === undefined) delete process.env.MASCOT_RL_CHAT_MAX;
    else process.env.MASCOT_RL_CHAT_MAX = origChatRl;
  }

  console.log("\nAll Edge Case #14 (Cost Limits & Rate Limiting) tests PASSED!\n");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Edge Case #14 tests FAILED:", err);
    process.exit(1);
  });
