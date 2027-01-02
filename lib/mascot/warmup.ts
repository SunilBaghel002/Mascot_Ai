import { getISTDateTime } from "@/lib/utils/timeHelper";
import { getSingletonGeminiClient } from "./geminiClient";
import {
  getCachedGreeting,
  getISTGreetingPeriod,
  PRIORITY_WARMUP_TTS_PHRASES,
  setCachedGreeting,
  STANDARD_GREETINGS,
  STATIC_FAST_PATH_TTS_PHRASES,
} from "./greetingCache";
import { getLiveMenuContext } from "./menuContext";
import { sanitizeTextForTTS } from "./normalizer";
import {
  DEFAULT_MASCOT_SAMPLE_RATE,
  getSingletonSarvamClient,
  resolveMascotPace,
  resolveMascotPitch,
  resolveMascotSpeaker,
  synthesizeSpeech,
} from "./sarvamClient";

const WARMUP_CONCURRENCY = 2;

const globalForWarmup = globalThis as typeof globalThis & {
  __mascotWarmupPromise?: Promise<void>;
  __mascotGreetingWarmDone?: boolean;
};

async function warmSinglePhrase(text: string): Promise<void> {
  const sanitized = sanitizeTextForTTS(text);
  if (!sanitized) return;
  const speaker = resolveMascotSpeaker();
  const pitch = resolveMascotPitch();
  const pace = resolveMascotPace();
  const sampleRate = DEFAULT_MASCOT_SAMPLE_RATE;

  if (getCachedGreeting(sanitized, speaker, pace, pitch, sampleRate, "mp3")) {
    return;
  }

  const result = await synthesizeSpeech({
    text: sanitized,
    speaker,
    pitch,
    pace,
    sampleRate,
    codec: "mp3",
  });
  setCachedGreeting(
    sanitized,
    speaker,
    pace,
    result.audioBuffer,
    result.contentType,
    pitch,
    sampleRate,
    "mp3"
  );
}

async function runWithConcurrency(
  phrases: string[],
  concurrency: number
): Promise<void> {
  let nextIdx = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, phrases.length) },
    async () => {
      while (nextIdx < phrases.length) {
        const idx = nextIdx++;
        const phrase = phrases[idx];
        if (phrase) {
          await warmSinglePhrase(phrase).catch(() => {});
        }
      }
    }
  );
  await Promise.all(workers);
}

/**
 * Idempotent non-blocking runtime warmer:
 * 1) Initializes singleton GoogleGenAI & SarvamAIClient (with keep-alive HTTP pool)
 * 2) Pre-warms live PostgreSQL menu SWR cache
 * 3) Stagger-warms current IST slot's 2 Shalini 16kHz MP3 greetings + priority deterministic
 *    phrases + remaining static replies at concurrency = 2 (never hits rate limits).
 */
export function warmMascotRuntime(): Promise<void> {
  if (globalForWarmup.__mascotWarmupPromise) {
    return globalForWarmup.__mascotWarmupPromise;
  }

  const task = (async () => {
    try {
      // 1. Instantiate singleton SDK clients if keys are configured
      if (process.env.GEMINI_API_KEY?.trim()) {
        getSingletonGeminiClient();
      }
      if (process.env.SARVAM_API_KEY?.trim()) {
        getSingletonSarvamClient();
      }

      // 2. Warm live menu context SWR cache
      await getLiveMenuContext().catch(() => {});

      // 3. Pre-warm Shalini 16kHz MP3 static clips in background (skip in tests / missing key)
      const skipTtsWarm =
        !process.env.SARVAM_API_KEY?.trim() ||
        process.env.NODE_ENV === "test" ||
        process.env.MASCOT_SKIP_TTS_WARMUP === "true";

      if (!skipTtsWarm && !globalForWarmup.__mascotGreetingWarmDone) {
        globalForWarmup.__mascotGreetingWarmDone = true;
        const { hour } = getISTDateTime();
        const bucket = getISTGreetingPeriod(hour).period;
        const priorityIdx =
          bucket === "morning" ? [0, 1] : bucket === "afternoon" ? [2, 3] : [4, 5];
        const remainingIdx = [0, 1, 2, 3, 4, 5].filter((i) => !priorityIdx.includes(i));

        const seen = new Set<string>();
        const queue: string[] = [];
        const enqueue = (phrase?: string) => {
          if (!phrase) return;
          const key = phrase.trim().toLowerCase();
          if (seen.has(key)) return;
          seen.add(key);
          queue.push(phrase);
        };

        // Tier 1: Current IST slot greetings (2 clips)
        for (const i of priorityIdx) enqueue(STANDARD_GREETINGS[i]);
        // Tier 2: High-traffic deterministic cart/checkout phrases
        for (const p of PRIORITY_WARMUP_TTS_PHRASES) enqueue(p);
        // Tier 3: Remaining IST greetings & static fast-path replies
        for (const i of remainingIdx) enqueue(STANDARD_GREETINGS[i]);
        for (const p of STATIC_FAST_PATH_TTS_PHRASES) enqueue(p);

        await runWithConcurrency(queue, WARMUP_CONCURRENCY);
      }
    } catch {
      // Non-fatal background warmup
    }
  })();

  globalForWarmup.__mascotWarmupPromise = task;
  return task;
}
