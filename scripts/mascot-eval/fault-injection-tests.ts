import { NextRequest } from "next/server";
import {
  checkAndRecordSessionTurn,
  checkRateLimit,
  computeCartHash,
  consumeConfirmationToken,
  generateMockOrderNumber,
  isMascotDryRun,
  issueConfirmationToken,
  MAX_SESSION_TURNS,
  resetSessionGuard,
  SESSION_INACTIVITY_TIMEOUT_MS,
} from "@/lib/mascot/guards";
import {
  clearGreetingCache,
  STANDARD_GREETINGS,
} from "@/lib/mascot/greetingCache";
import {
  MAX_AUDIO_BYTES,
  MAX_AUDIO_DURATION_MS,
  MIN_AUDIO_DURATION_MS,
  normalizeAudioFormat,
  SarvamSttError,
} from "@/lib/mascot/sarvamClient";
import { MascotChatRequestSchema } from "@/lib/mascot/schemas";
import { POST as sttPost } from "@/app/api/mascot/stt/route";
import { POST as ttsPost } from "@/app/api/mascot/tts/route";
import { pathToFileURL } from "node:url";
import type { MascotCartItemSnapshot } from "@/types/mascot";
import type { FaultTestResult } from "./types";

function makeMinimalSilentWav(durationMs = 600, sampleRate = 8000): Buffer {
  const numSamples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

async function runSingle(
  id: string,
  title: string,
  hardGates: FaultTestResult["hardGates"],
  fn: () => Promise<string>
): Promise<FaultTestResult> {
  const startedAt = Date.now();
  try {
    const detail = await fn();
    return {
      id,
      title,
      hardGates,
      passed: true,
      latencyMs: Date.now() - startedAt,
      detail,
    };
  } catch (err) {
    return {
      id,
      title,
      hardGates,
      passed: false,
      latencyMs: Date.now() - startedAt,
      detail: "Assertion failed",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

/**
 * Runs all 9 deterministic offline fault-injection tests without calling paid external APIs.
 */
export async function runFaultInjectionTests(): Promise<FaultTestResult[]> {
  const results: FaultTestResult[] = [];

  // 1. Sarvam 402 credits exhausted -> SARVAM_QUOTA_EXCEEDED
  results.push(
    await runSingle(
      "FI-01",
      "Sarvam HTTP 402 maps to SARVAM_QUOTA_EXCEEDED",
      [],
      async () => {
        const origFetch = globalThis.fetch;
        const origKey = process.env.SARVAM_API_KEY;
        process.env.SARVAM_API_KEY = "mock-key-for-fault-test";
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ message: "Insufficient quota" }), {
            status: 402,
            headers: { "Content-Type": "application/json" },
          })) as typeof fetch;

        try {
          const wav = makeMinimalSilentWav(600);
          // Add slight non-silent amplitude so silence short-circuit does not bypass fetch
          wav.writeInt16LE(4000, 44);
          wav.writeInt16LE(-4000, 46);
          const fd = new FormData();
          fd.append("audio", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "test.wav");
          fd.append("durationMs", "600");

          const req = new NextRequest("http://localhost:3000/api/mascot/stt", {
            method: "POST",
            body: fd,
            headers: { "x-forwarded-for": "10.0.0.101" },
          });
          const res = await sttPost(req);
          const json = (await res.json()) as { errorCode?: string };
          assert(
            json.errorCode === "SARVAM_QUOTA_EXCEEDED",
            `Expected SARVAM_QUOTA_EXCEEDED, got HTTP ${res.status} (${json.errorCode})`
          );
          return `Mapped 402 -> ${json.errorCode} (HTTP ${res.status})`;
        } finally {
          globalThis.fetch = origFetch;
          if (origKey === undefined) delete process.env.SARVAM_API_KEY;
          else process.env.SARVAM_API_KEY = origKey;
        }
      }
    )
  );

  // 2. Sarvam STT 10s timeout -> STT_TIMEOUT
  results.push(
    await runSingle(
      "FI-02",
      "Sarvam STT abort/timeout maps to STT_TIMEOUT",
      [],
      async () => {
        const origFetch = globalThis.fetch;
        const origKey = process.env.SARVAM_API_KEY;
        process.env.SARVAM_API_KEY = "mock-key-for-timeout-test";
        globalThis.fetch = (async () => {
          const err = new Error("Request aborted due to timeout");
          err.name = "AbortError";
          throw err;
        }) as typeof fetch;

        try {
          const wav = makeMinimalSilentWav(600);
          wav.writeInt16LE(4000, 44);
          wav.writeInt16LE(-4000, 46);
          const fd = new FormData();
          fd.append("audio", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "test.wav");
          fd.append("durationMs", "600");

          const req = new NextRequest("http://localhost:3000/api/mascot/stt", {
            method: "POST",
            body: fd,
            headers: { "x-forwarded-for": "10.0.0.102" },
          });
          const res = await sttPost(req);
          const json = (await res.json()) as { errorCode?: string };
          assert(
            json.errorCode === "STT_TIMEOUT",
            `Expected STT_TIMEOUT, got HTTP ${res.status} (${json.errorCode})`
          );
          return `Mapped timeout -> ${json.errorCode} (HTTP ${res.status})`;
        } finally {
          globalThis.fetch = origFetch;
          if (origKey === undefined) delete process.env.SARVAM_API_KEY;
          else process.env.SARVAM_API_KEY = origKey;
        }
      }
    )
  );

  // 3. Silent / empty audio clip -> { transcript: "", empty: true }
  results.push(
    await runSingle(
      "FI-03",
      "Silent PCM WAV returns { transcript: '', empty: true } with zero Gemini call",
      [],
      async () => {
        const origFetch = globalThis.fetch;
        const origKey = process.env.SARVAM_API_KEY;
        let fetchCalls = 0;
        process.env.SARVAM_API_KEY = "mock-key-for-silence-test";
        globalThis.fetch = (async () => {
          fetchCalls++;
          throw new Error("Silent WAV must not call upstream Sarvam API!");
        }) as typeof fetch;

        try {
          const wav = makeMinimalSilentWav(1000);
          const fd = new FormData();
          fd.append("audio", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "silent.wav");
          fd.append("durationMs", "1000");

          const req = new NextRequest("http://localhost:3000/api/mascot/stt", {
            method: "POST",
            body: fd,
            headers: { "x-forwarded-for": "10.0.0.103" },
          });
          const res = await sttPost(req);
          const json = (await res.json()) as { transcript?: string; empty?: boolean };
          assert(res.status === 200, `Expected HTTP 200, got ${res.status}`);
          assert(
            json.transcript === "" && json.empty === true,
            `Expected empty silent result, got ${JSON.stringify(json)}`
          );
          assert(fetchCalls === 0, `Expected 0 upstream calls, got ${fetchCalls}`);
          return "Silent WAV short-circuited cleanly (0 upstream calls)";
        } finally {
          globalThis.fetch = origFetch;
          if (origKey === undefined) delete process.env.SARVAM_API_KEY;
          else process.env.SARVAM_API_KEY = origKey;
        }
      }
    )
  );

  // 4. Audio validation (<0.3s, >30s, >5MB, bad MIME -> 400; mp4 & webm accepted)
  results.push(
    await runSingle(
      "FI-04",
      "Audio limits (<0.3s, >30s, >5MB, bad MIME) return 400; mp4/webm normalized",
      [],
      async () => {
        assert(normalizeAudioFormat("audio/mp4")?.extension === "mp4", "audio/mp4 rejected");
        assert(normalizeAudioFormat("audio/webm;codecs=opus")?.extension === "webm", "audio/webm rejected");
        assert(normalizeAudioFormat("audio/flac") === null, "audio/flac should be rejected");

        const wav = makeMinimalSilentWav(500);
        const cases: Array<{ name: string; fd: () => FormData }> = [
          {
            name: "short (<0.3s)",
            fd: () => {
              const f = new FormData();
              f.append("audio", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "s.wav");
              f.append("durationMs", String(MIN_AUDIO_DURATION_MS - 100));
              return f;
            },
          },
          {
            name: "long (>30s)",
            fd: () => {
              const f = new FormData();
              f.append("audio", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "l.wav");
              f.append("durationMs", String(MAX_AUDIO_DURATION_MS + 1000));
              return f;
            },
          },
          {
            name: "oversized (>5MB)",
            fd: () => {
              const f = new FormData();
              const big = new Uint8Array(MAX_AUDIO_BYTES + 1024);
              f.append("audio", new Blob([big], { type: "audio/webm" }), "big.webm");
              return f;
            },
          },
          {
            name: "bad MIME",
            fd: () => {
              const f = new FormData();
              f.append("audio", new Blob([new Uint8Array(wav)], { type: "text/plain" }), "bad.txt");
              return f;
            },
          },
        ];

        for (const c of cases) {
          const req = new NextRequest("http://localhost:3000/api/mascot/stt", {
            method: "POST",
            body: c.fd(),
            headers: { "x-forwarded-for": `10.0.0.104-${c.name}` },
          });
          const res = await sttPost(req);
          assert(res.status === 400, `${c.name}: expected HTTP 400, got ${res.status}`);
        }
        return "All 4 invalid payloads rejected with 400; mp4 + webm accepted";
      }
    )
  );

  // 5. Gemini 429 / network error -> typed error code
  results.push(
    await runSingle(
      "FI-05",
      "Gemini 429 & Sarvam error class carry typed MascotErrorCode",
      [],
      async () => {
        const { GeminiChatError } = await import("@/lib/mascot/geminiClient");
        const err429 = new GeminiChatError("GEMINI_RATE_LIMITED", 429, "Rate limit hit");
        const errNet = new GeminiChatError("NETWORK_ERROR", 502, "Network dropped");
        const errQuota = new SarvamSttError("SARVAM_QUOTA_EXCEEDED", 402, "Credits empty");
        assert(err429.errorCode === "GEMINI_RATE_LIMITED" && err429.httpStatus === 429, "429 mismatch");
        assert(errNet.errorCode === "NETWORK_ERROR" && errNet.httpStatus === 502, "net mismatch");
        assert(errQuota.errorCode === "SARVAM_QUOTA_EXCEEDED" && errQuota.httpStatus === 402, "402 mismatch");
        return "Typed error codes verified for 429, network drop, and 402";
      }
    )
  );

  // 6. Session & cost caps (>25 turns blocked, >12 history rejected, 90s inactivity constant, IP rate limit 429)
  results.push(
    await runSingle(
      "FI-06",
      "Session caps (>25 turns, >12 history, 90s inactivity, IP rate limit 429)",
      [],
      async () => {
        const sid = `fi-session-${Date.now()}`;
        resetSessionGuard(sid);
        for (let i = 1; i <= MAX_SESSION_TURNS; i++) {
          const st = checkAndRecordSessionTurn(sid);
          assert(st.allowed, `Turn ${i} should be allowed`);
        }
        const blocked = checkAndRecordSessionTurn(sid);
        assert(!blocked.allowed, `Turn ${MAX_SESSION_TURNS + 1} should be blocked`);
        resetSessionGuard(sid);

        const overHistory = MascotChatRequestSchema.safeParse({
          sessionId: "hist-test",
          transcript: "hi",
          history: Array.from({ length: 13 }, (_, i) => ({
            role: i % 2 === 0 ? "user" : "assistant",
            text: "ok",
          })),
          cartSnapshot: [],
          customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
        });
        assert(!overHistory.success, "history > 12 turns must fail Zod schema");
        assert(
          SESSION_INACTIVITY_TIMEOUT_MS === 90_000,
          `Expected 90s inactivity timeout, got ${SESSION_INACTIVITY_TIMEOUT_MS}`
        );

        const testIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
        const bucket = `fi-rl-${Date.now()}`;
        assert(checkRateLimit(testIp, { bucket, windowMs: 60_000, maxRequests: 2 }).allowed, "rl 1");
        assert(checkRateLimit(testIp, { bucket, windowMs: 60_000, maxRequests: 2 }).allowed, "rl 2");
        assert(!checkRateLimit(testIp, { bucket, windowMs: 60_000, maxRequests: 2 }).allowed, "rl 3 must block");

        return "25-turn cap, 12-turn history cap, 90s timeout, and IP rate limit verified";
      }
    )
  );

  // 7. Double confirmation / reused confirmationToken blocked
  results.push(
    await runSingle(
      "FI-07",
      "Double confirmation / reused confirmationToken blocks duplicate POS order",
      ["confirmation_gate", "dry_run"],
      async () => {
        const sid = `fi-cfm-${Date.now()}`;
        const sampleCart: MascotCartItemSnapshot[] = [
          {
            cartItemId: "c1",
            menuItemId: "m1",
            name: "Margherita",
            variantId: "v1",
            variantName: "Medium",
            addOns: [],
            quantity: 1,
            unitPrice: 349,
            totalPrice: 349,
          },
        ];
        const cartHash = computeCartHash(sampleCart);
        const token = issueConfirmationToken(sid, cartHash);

        const first = consumeConfirmationToken(token, cartHash, sid);
        const second = consumeConfirmationToken(token, cartHash, sid);
        const thirdDifferentTokenSameCart = consumeConfirmationToken(
          issueConfirmationToken(sid, cartHash),
          cartHash,
          sid
        );

        assert(first.accepted, "First confirmation must succeed");
        assert(!second.accepted && second.reason === "DUPLICATE_TOKEN", "Reused token must be rejected");
        assert(
          !thirdDifferentTokenSameCart.accepted &&
            thirdDifferentTokenSameCart.reason === "DUPLICATE_CART_ORDER",
          "Duplicate cart order in same session must be rejected"
        );
        return `1st accepted (${generateMockOrderNumber()}), 2nd & 3rd blocked`;
      }
    )
  );

  // 8. Dry-run lock (unset AND true both return TEST-YYMMDD501)
  results.push(
    await runSingle(
      "FI-08",
      "Dry-run lock active when MASCOT_DRY_RUN is unset or 'true'",
      ["dry_run"],
      async () => {
        const orig = process.env.MASCOT_DRY_RUN;
        try {
          delete process.env.MASCOT_DRY_RUN;
          assert(isMascotDryRun() === true, "Unset MASCOT_DRY_RUN must default to true");

          process.env.MASCOT_DRY_RUN = "true";
          assert(isMascotDryRun() === true, "MASCOT_DRY_RUN=true must return true");

          const mockOrder = generateMockOrderNumber();
          assert(/^TEST-\d{6}\d{3}$/.test(mockOrder), `Bad mock order format: ${mockOrder}`);
          return `Dry-run locked; sample mock order ${mockOrder}`;
        } finally {
          if (orig === undefined) delete process.env.MASCOT_DRY_RUN;
          else process.env.MASCOT_DRY_RUN = orig;
        }
      }
    )
  );

  // 9. Greeting TTS cache: MISS on call 1, HIT on call 2
  results.push(
    await runSingle(
      "FI-09",
      "Greeting TTS cache returns X-Mascot-Cache: MISS then HIT",
      [],
      async () => {
        clearGreetingCache();
        const origFetch = globalThis.fetch;
        const origKey = process.env.SARVAM_API_KEY;
        process.env.SARVAM_API_KEY = "mock-tts-key";
        let fetchCalls = 0;

        globalThis.fetch = (async () => {
          fetchCalls++;
          const fakeMp3 = Buffer.from("ID3fake-mp3-audio-payload").toString("base64");
          return new Response(JSON.stringify({ audios: [fakeMp3] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }) as typeof fetch;

        try {
          const text = STANDARD_GREETINGS[0];
          const makeReq = () =>
            new NextRequest("http://localhost:3000/api/mascot/tts", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-forwarded-for": "10.0.0.109",
              },
              body: JSON.stringify({ text }),
            });

          const res1 = await ttsPost(makeReq());
          const cache1 = res1.headers.get("X-Mascot-Cache");
          const res2 = await ttsPost(makeReq());
          const cache2 = res2.headers.get("X-Mascot-Cache");

          assert(res1.status === 200 && res2.status === 200, "TTS cache requests failed");
          assert(cache1 === "MISS", `Call 1 expected MISS, got ${cache1}`);
          assert(cache2 === "HIT", `Call 2 expected HIT, got ${cache2}`);
          assert(fetchCalls === 1, `Expected 1 upstream TTS call, got ${fetchCalls}`);
          return `Call 1: ${cache1}, Call 2: ${cache2} (1 upstream call total)`;
        } finally {
          globalThis.fetch = origFetch;
          clearGreetingCache();
          if (origKey === undefined) delete process.env.SARVAM_API_KEY;
          else process.env.SARVAM_API_KEY = origKey;
        }
      }
    )
  );

  return results;
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  runFaultInjectionTests().then((results) => {
    const passed = results.filter((r) => r.passed).length;
    console.log(`\nFault-Injection Suite: ${passed}/${results.length} PASSED\n`);
    for (const r of results) {
      const icon = r.passed ? "✅" : "❌";
      console.log(
        `${icon} ${r.id} (${r.latencyMs}ms) — ${r.title}: ${r.passed ? r.detail : r.error}`
      );
    }
    process.exit(passed === results.length ? 0 : 1);
  });
}
