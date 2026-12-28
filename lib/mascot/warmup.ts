import { getISTDateTime } from "@/lib/utils/timeHelper";
import { getSingletonGeminiClient } from "./geminiClient";
import {
  getCachedGreeting,
  getISTGreetingPeriod,
  setCachedGreeting,
  STANDARD_GREETINGS,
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

const globalForWarmup = globalThis as typeof globalThis & {
  __mascotWarmupPromise?: Promise<void>;
  __mascotGreetingWarmDone?: boolean;
};

async function warmSingleGreeting(text: string): Promise<void> {
  const sanitized = sanitizeTextForTTS(text);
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

/**
 * Idempotent non-blocking runtime warmer:
 * 1) Initializes singleton GoogleGenAI & SarvamAIClient instances
 * 2) Pre-warms live PostgreSQL menu + IST schedule + CloudDiscountRule cache
 * 3) Lazily pre-warms current IST slot's 2 Shalini 16kHz MP3 greetings first, then remaining 4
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

      // 2. Warm live menu context cache (60s TTL)
      await getLiveMenuContext().catch(() => {});

      // 3. Pre-warm Shalini 16kHz MP3 greeting clips in background (skip in test runs / missing key)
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

        // Priority: current IST slot's 2 clips
        for (const i of priorityIdx) {
          const phrase = STANDARD_GREETINGS[i];
          if (phrase) await warmSingleGreeting(phrase).catch(() => {});
        }
        // Remaining 4 clips sequentially with low pressure (never triggers rate limits)
        for (const i of remainingIdx) {
          const phrase = STANDARD_GREETINGS[i];
          if (phrase) await warmSingleGreeting(phrase).catch(() => {});
        }
      }
    } catch {
      // Non-fatal background warmup
    }
  })();

  globalForWarmup.__mascotWarmupPromise = task;
  return task;
}
