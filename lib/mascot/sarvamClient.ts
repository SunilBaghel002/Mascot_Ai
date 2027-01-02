import {
  SarvamAIClient,
  SarvamAIError,
  SarvamAITimeoutError,
  type SarvamAI,
} from "sarvamai";
import { getKeepAliveFetch } from "./httpPool";
import { getLiveMenuContext } from "./menuContext";
import type { MascotErrorCode, MascotQuickChip } from "@/types/mascot";

export const OFFLINE_FALLBACK_CHIPS: MascotQuickChip[] = [
  { id: "fb-menu", label: "Menu Dekhein", value: "Menu dikhao" },
  { id: "fb-cart", label: "Cart / Checkout", value: "Order summary dikhao" },
  { id: "fb-retry", label: "Dobara Try Karein", value: "Dobara try karo" },
];

export interface OfflineFallbackPayload {
  errorCode: MascotErrorCode;
  message: string;
  retryable: boolean;
  mood: "error_offline";
  displayText: string;
  quickChips: MascotQuickChip[];
  latencyMs: number;
}

/**
 * Builds a contract-aligned graceful offline fallback payload so customers
 * can always continue ordering manually via touch buttons on API failures.
 */
export function buildOfflineFallbackPayload(
  errorCode: MascotErrorCode,
  latencyMs: number,
  message: string
): OfflineFallbackPayload {
  const retryable =
    errorCode !== "SARVAM_QUOTA_EXCEEDED" &&
    errorCode !== "VALIDATION_FAILED" &&
    errorCode !== "MIC_PERMISSION_DENIED" &&
    errorCode !== "SESSION_LIMIT_REACHED";

  const displayText =
    errorCode === "SARVAM_QUOTA_EXCEEDED"
      ? "माफ़ कीजिए, अभी वॉइस सेवा अस्थायी रूप से उपलब्ध नहीं है — कृपया नीचे बटन दबाकर आसानी से ऑर्डर करें!"
      : "माफ़ कीजिए, नेटवर्क या वॉइस सेवा में थोड़ी दिक्कत है — आप नीचे बटन से ऑर्डर जारी रख सकते हैं।";

  return {
    errorCode,
    message,
    retryable,
    mood: "error_offline",
    displayText,
    quickChips: OFFLINE_FALLBACK_CHIPS,
    latencyMs,
  };
}

function isTransientNetworkError(error: unknown): boolean {
  if (error instanceof SarvamAIError) {
    if (error.statusCode === 502 || error.statusCode === 503 || error.statusCode === 500) {
      return true;
    }
    if (error.statusCode === undefined) {
      return true;
    }
    return false;
  }
  if (error instanceof Error && /fetch failed|econnreset|enotfound|etimedout|network/i.test(error.message)) {
    return true;
  }
  // Sarvam SDK wraps non-HTTP fetch errors as plain { reason: "unknown", errorMessage: ... } objects
  if (error && typeof error === "object" && "reason" in error && (error as { reason?: string }).reason === "unknown") {
    return true;
  }
  return false;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB
export const MIN_AUDIO_DURATION_MS = 300; // 0.3s
export const MAX_AUDIO_DURATION_MS = 30_000; // 30s
export const STT_TIMEOUT_MS = 10_000; // 10s
export const TTS_TIMEOUT_MS = 10_000; // 10s
export const DEFAULT_TTS_MODEL: SarvamAI.TextToSpeechModel = "bulbul:v4-flash";
// Verified live on bulbul:v4-flash: bare "shalini" returns HTTP 400; "shalini_enhi_companion" accepts pitch=0 & 16000 Hz MP3.
export const DEFAULT_MASCOT_SPEAKER = "shalini_enhi_companion";
export const DEFAULT_MASCOT_PITCH = 0; // Locked zero pitch shift (natural Shalini tone)
export const DEFAULT_MASCOT_PACE = 1.0; // Natural conversational speed
export const DEFAULT_MASCOT_SAMPLE_RATE = 16000 as const; // 16 kHz MP3 (~58% faster than 22.05 kHz, universal iOS Safari support)

export interface MascotVoicePreset {
  id: string;
  label: string;
  description: string;
  recommendedPitch: number;
  recommendedPace: number;
}

export const MASCOT_VOICE_PRESETS: readonly MascotVoicePreset[] = [
  {
    id: "shalini_enhi_companion",
    label: "Shalini (Locked Default)",
    description: "Warm, gentle Hinglish female voice at natural pitch 0",
    recommendedPitch: 0,
    recommendedPace: 1.0,
  },
];
const MAX_KEYTERMS = 50;
const MAX_KEYTERM_LENGTH = 64;

const DEFAULT_STT_KEYTERMS = [
  "Hello Pizza Cafe",
  "Margherita",
  "Farmhouse",
  "Paneer Tikka",
  "Extra Cheese",
  "Cheesy Dip",
  "Garlic Bread",
  "Double Patty",
  "Cold Coffee",
  "Regular",
  "Small",
  "Medium",
  "Large",
  "Dine In",
  "Pickup",
  "Delivery",
  "Veg",
  "Non Veg",
];

export interface NormalizedAudioFormat {
  mimeType: string;
  extension: "webm" | "ogg" | "wav" | "mp4" | "m4a";
}

const MIME_FORMAT_MAP: Record<string, NormalizedAudioFormat> = {
  "audio/webm": { mimeType: "audio/webm", extension: "webm" },
  "video/webm": { mimeType: "audio/webm", extension: "webm" },
  "audio/ogg": { mimeType: "audio/ogg", extension: "ogg" },
  "application/ogg": { mimeType: "audio/ogg", extension: "ogg" },
  "audio/wav": { mimeType: "audio/wav", extension: "wav" },
  "audio/wave": { mimeType: "audio/wav", extension: "wav" },
  "audio/x-wav": { mimeType: "audio/wav", extension: "wav" },
  "audio/mp4": { mimeType: "audio/mp4", extension: "mp4" },
  "audio/m4a": { mimeType: "audio/m4a", extension: "m4a" },
  "audio/x-m4a": { mimeType: "audio/m4a", extension: "m4a" },
};

const EXT_FORMAT_MAP: Record<string, NormalizedAudioFormat> = {
  webm: { mimeType: "audio/webm", extension: "webm" },
  ogg: { mimeType: "audio/ogg", extension: "ogg" },
  opus: { mimeType: "audio/ogg", extension: "ogg" },
  wav: { mimeType: "audio/wav", extension: "wav" },
  mp4: { mimeType: "audio/mp4", extension: "mp4" },
  m4a: { mimeType: "audio/m4a", extension: "m4a" },
};

/**
 * Normalizes audio MIME types (stripping codec parameters like `;codecs=opus`)
 * with safe filename extension fallback when browsers send empty Blob.type.
 */
export function normalizeAudioFormat(
  rawMimeType?: string | null,
  fileName?: string | null
): NormalizedAudioFormat | null {
  const baseMime = (rawMimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (baseMime && baseMime in MIME_FORMAT_MAP) {
    return MIME_FORMAT_MAP[baseMime];
  }

  // Fallback to extension only when MIME is absent or generic octet-stream
  if (!baseMime || baseMime === "application/octet-stream") {
    const ext = (fileName ?? "").split(".").pop()?.trim().toLowerCase() ?? "";
    if (ext && ext in EXT_FORMAT_MAP) {
      return EXT_FORMAT_MAP[ext];
    }
  }

  return null;
}

export class SarvamSttError extends Error {
  readonly errorCode: MascotErrorCode;
  readonly httpStatus: number;

  constructor(errorCode: MascotErrorCode, httpStatus: number, message: string) {
    super(message);
    this.name = "SarvamSttError";
    this.errorCode = errorCode;
    this.httpStatus = httpStatus;
  }
}

export interface TranscribeAudioInput {
  audioBuffer: Buffer;
  format: NormalizedAudioFormat;
  languageCode?: SarvamAI.SpeechToTextLanguage;
  mode?: SarvamAI.Mode;
  model?: SarvamAI.SpeechToTextModel;
  keyterms?: string[];
  durationMs?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  apiKey?: string;
}

/**
 * Deterministic STT hallucination / decoder-loop detector.
 * Catches silent-clip prompt regurgitation, numbered menu dumps, combo "+" dumps,
 * and impossible words-per-second bursts while keeping real multi-item orders intact.
 */
export function detectSttHallucination(
  transcript: string,
  durationMs?: number
): { isHallucination: boolean; reason?: string } {
  const clean = (transcript ?? "").trim();
  if (!clean) return { isHallucination: false };

  // 1. Menu-Combo Plus-Sign Dump Check (>= 3 literal " + " separators)
  const plusMatches = clean.match(/\s\+\s/g);
  if (plusMatches && plusMatches.length >= 3) {
    return { isHallucination: true, reason: "MENU_COMBO_PLUS_DUMP" };
  }

  // 2. Sequential Numbered List Dump Detection (>= 4 incrementing list numbers)
  const listNumbers: number[] = [];
  const numMarkerRegex = /(?:^|[\s,.;])(\d{1,3})\s+[A-Za-z\u0900-\u097F]/g;
  let numMatch: RegExpExecArray | null;
  while ((numMatch = numMarkerRegex.exec(clean)) !== null) {
    const val = Number(numMatch[1]);
    if (Number.isFinite(val)) listNumbers.push(val);
  }
  if (listNumbers.length >= 4) {
    let ascendingRun = 1;
    let maxAscending = 1;
    for (let i = 1; i < listNumbers.length; i++) {
      if (listNumbers[i]! > listNumbers[i - 1]!) {
        ascendingRun += 1;
        if (ascendingRun > maxAscending) maxAscending = ascendingRun;
      } else if (listNumbers[i]! < listNumbers[i - 1]!) {
        ascendingRun = 1;
      }
    }
    if (maxAscending >= 4) {
      return { isHallucination: true, reason: "SEQUENTIAL_LIST_DUMP" };
    }
  }

  // 3. Repetitive Phrase / Loop Detection (any normalized 2-4 word n-gram repeated >= 3 times)
  const words = clean
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  for (const n of [2, 3, 4]) {
    if (words.length < n * 3) continue;
    const counts = new Map<string, number>();
    for (let i = 0; i <= words.length - n; i++) {
      const gram = words.slice(i, i + n).join(" ");
      // Ignore pure numeric repeated pairs like "1 1 1"
      if (/^[\d\s]+$/.test(gram)) continue;
      const next = (counts.get(gram) ?? 0) + 1;
      counts.set(gram, next);
      if (next >= 3) {
        return { isHallucination: true, reason: "REPETITIVE_LOOP" };
      }
    }
  }

  // 4. Impossible Speech Rate Check (wordCount >= 18 and wordsPerSecond > 6.0)
  if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
    const wordsPerSecond = words.length / (durationMs / 1000);
    if (words.length >= 18 && wordsPerSecond > 6.0) {
      return { isHallucination: true, reason: "IMPOSSIBLE_SPEECH_RATE" };
    }
  }

  return { isHallucination: false };
}

export const DEFAULT_MIN_STT_CONFIDENCE = 0.45;
const NOISE_FILLER_REGEX = /^(?:uh+|um+|er+|ah+|hmm+|m+h*m+|ha+h+)$/i;
const ORDER_INTENT_VERB_REGEX =
  /\b(ek|do|teen|char|one|two|three|add|order|give|want|need|chahiye|de\s*do|dila|lao|le\s*lo|bhej|dikhao|hai\s*kya|available)\b|(एक|दो|तीन|चार|चाहिए|दे\s*दो|ऐड|ऑर्डर|दिखाओ|है\s*क्या|लाओ)/i;
const SUSPICIOUS_PACKAGED_KEYTERM_REGEX =
  /^\s*(?:packaged|bottled)\s+[a-z0-9\s]{1,30}\d+\s*(?:ml|l|g|gm|kg)\.?\s*$/i;

export function resolveMinSttConfidence(): number {
  const raw = process.env.MASCOT_MIN_STT_CONFIDENCE?.trim();
  if (!raw) return DEFAULT_MIN_STT_CONFIDENCE;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_MIN_STT_CONFIDENCE;
  return Math.max(0, Math.min(1, parsed));
}

/**
 * Returns true when an STT transcript is empty, punctuation/symbol-only,
 * a lone stray non-digit character, or pure cafe-noise filler ("uh", "umm").
 * Preserves short valid digits (e.g. "1", "2") and words like "जी", "ok", "no".
 */
export function isNoisyOrEmptyTranscript(raw: string): boolean {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return true;

  const meaningful = trimmed.replace(/[\s\p{P}\p{S}]+/gu, "");
  if (!meaningful) return true;

  // Single non-digit character (e.g., stray "a" / "अ" from grinder/pop noise)
  if (meaningful.length === 1 && !/[\d०-९]/.test(meaningful)) {
    return true;
  }

  // Pure filler vocalizations
  if (NOISE_FILLER_REGEX.test(meaningful)) {
    return true;
  }

  return false;
}

export interface TranscribeAudioResult {
  transcript: string;
  empty?: boolean;
  lowConfidence?: boolean;
  languageCode: string;
  confidence?: number;
  latencyMs: number;
  modelUsed: string;
}

function getSarvamApiKey(override?: string): string {
  const key = (override ?? process.env.SARVAM_API_KEY)?.trim();
  if (!key) {
    throw new SarvamSttError(
      "NETWORK_ERROR",
      500,
      "Sarvam API key is not configured on the server."
    );
  }
  return key;
}

const globalForSarvam = globalThis as typeof globalThis & {
  __mascotSarvamClient?: { apiKey: string; client: SarvamAIClient };
};

export function getSingletonSarvamClient(
  apiKey?: string,
  fetchFn?: typeof fetch
): SarvamAIClient {
  const resolvedKey = getSarvamApiKey(apiKey);
  if (fetchFn) {
    // Tests injecting a mock fetch always receive a fresh isolated client
    return new SarvamAIClient({
      apiSubscriptionKey: resolvedKey,
      fetch: fetchFn,
    });
  }
  if (
    globalForSarvam.__mascotSarvamClient &&
    globalForSarvam.__mascotSarvamClient.apiKey === resolvedKey
  ) {
    return globalForSarvam.__mascotSarvamClient.client;
  }
  const client = new SarvamAIClient({
    apiSubscriptionKey: resolvedKey,
    fetch: getKeepAliveFetch(),
  });
  globalForSarvam.__mascotSarvamClient = { apiKey: resolvedKey, client };
  return client;
}

function createSarvamClient(
  apiKey: string,
  fetchFn?: typeof fetch
): SarvamAIClient {
  return getSingletonSarvamClient(apiKey, fetchFn);
}

/**
 * Sanitizes a menu item or category name before adding it as an STT keyterm:
 * strips packaging/volume tokens (e.g. "Packaged Coke 250ml" -> skipped/cleaned)
 * so Saaras v4 never hallucinates long SKU names on faint silence or room noise.
 */
function sanitizeKeyterm(raw?: string | null): string | null {
  if (!raw) return null;
  if (/off[\s-]*hours/i.test(raw)) return null;
  const cleaned = raw
    .replace(/\b(packaged|bottled|canned|chilled|fresh)\b/gi, "")
    .replace(/\b\d+\s*(ml|l|ltr|g|gm|kg|pcs?|pieces?)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || cleaned.length < 3 || cleaned.length > MAX_KEYTERM_LENGTH) return null;
  // Avoid single super-generic words that bias silence/noise toward false item hits
  if (/^(coke|cola|water|tea|ice|veg|dip)$/i.test(cleaned)) return null;
  return cleaned;
}

/**
 * Builds up to 50 deduplicated, noise-safe keyterms (<= 64 chars each) from the live menu
 * + cafe defaults to bias Saaras v4 recognition toward Hello Pizza Cafe items
 * without causing phantom SKU hallucinations on low-energy background audio.
 */
export async function buildCafeSttKeyterms(): Promise<string[]> {
  const terms = new Set<string>();
  const addTerm = (value?: string | null) => {
    const cleaned = sanitizeKeyterm(value);
    if (!cleaned || terms.size >= MAX_KEYTERMS) return;
    terms.add(cleaned);
  };

  // Prefer live DB menu names first, gracefully fall back if DB is unavailable
  try {
    const menu = await getLiveMenuContext();
    addTerm("Hello Pizza Cafe");
    for (const item of menu.items) {
      addTerm(item.name);
      if (terms.size >= MAX_KEYTERMS) break;
    }
    for (const cat of menu.categories) {
      addTerm(cat.name);
      if (terms.size >= MAX_KEYTERMS) break;
    }
  } catch {
    // Non-fatal: continue with static cafe keyterms
  }

  for (const fallbackTerm of DEFAULT_STT_KEYTERMS) {
    addTerm(fallbackTerm);
    if (terms.size >= MAX_KEYTERMS) break;
  }

  return Array.from(terms);
}

function isSilentPcmWav(buffer: Buffer): boolean {
  if (buffer.length < 44) return false;
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    return false;
  }

  let offset = 12;
  let audioFormat = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString("ascii", offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const payloadOffset = offset + 8;

    if (chunkId === "fmt " && payloadOffset + 16 <= buffer.length) {
      audioFormat = buffer.readUInt16LE(payloadOffset);
      bitsPerSample = buffer.readUInt16LE(payloadOffset + 14);
    } else if (chunkId === "data") {
      dataOffset = payloadOffset;
      dataSize = Math.min(chunkSize, buffer.length - payloadOffset);
      break;
    }

    offset = payloadOffset + chunkSize + (chunkSize % 2);
  }

  // Only inspect standard uncompressed 16-bit PCM WAV
  if (audioFormat !== 1 || bitsPerSample !== 16 || dataOffset < 0 || dataSize < 2) {
    return false;
  }

  const sampleCount = Math.floor(dataSize / 2);
  let sumSquares = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sample = buffer.readInt16LE(dataOffset + i * 2) / 32768;
    sumSquares += sample * sample;
  }
  const rms = Math.sqrt(sumSquares / sampleCount);
  return rms < 0.001;
}

function isAbortOrTimeoutError(error: unknown): boolean {
  if (error instanceof SarvamAITimeoutError) return true;
  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "TimeoutError") return true;
    if (/aborted|timed?\s*out/i.test(error.message)) return true;
  }
  return false;
}

function resolveSttModel(override?: SarvamAI.SpeechToTextModel): SarvamAI.SpeechToTextModel {
  if (override) return override;
  const envModel = process.env.SARVAM_STT_MODEL?.trim();
  if (envModel === "saaras:v3" || envModel === "saaras:v4") {
    return envModel;
  }
  return "saaras:v4";
}

function resolveSttMode(override?: SarvamAI.Mode): SarvamAI.Mode {
  if (override) return override;
  const envMode = process.env.SARVAM_STT_MODE?.trim();
  if (
    envMode === "transcribe" ||
    envMode === "translate" ||
    envMode === "verbatim" ||
    envMode === "translit" ||
    envMode === "codemix"
  ) {
    return envMode;
  }
  return "codemix";
}

/**
 * Transcribes a short voice clip (<= 30s, <= 5 MB) via Sarvam Saaras STT
 * with a strict 10-second AbortController timeout and structured error mapping.
 */
export async function transcribeAudio(
  input: TranscribeAudioInput
): Promise<TranscribeAudioResult> {
  const startedAt = Date.now();
  const apiKey = getSarvamApiKey(input.apiKey);
  const model = resolveSttModel(input.model);
  const mode = resolveSttMode(input.mode);
  const languageCode: SarvamAI.SpeechToTextLanguage =
    input.languageCode ?? "hi-IN";
  const timeoutMs = input.timeoutMs ?? STT_TIMEOUT_MS;

  // Guard against STT hallucinating "हाँ।" on pure digital-silence PCM WAV clips
  if (input.format.extension === "wav" && isSilentPcmWav(input.audioBuffer)) {
    return {
      transcript: "",
      empty: true,
      languageCode,
      latencyMs: Date.now() - startedAt,
      modelUsed: model,
    };
  }

  const client = createSarvamClient(apiKey, input.fetchFn);
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Sarvam STT timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const fileName = `audio.${input.format.extension}`;
  const audioFile = new File([new Uint8Array(input.audioBuffer)], fileName, {
    type: input.format.mimeType,
  });

  // FIX 1: Do NOT send menu item lists / keyterms as decoder prompt to Sarvam saaras:v4.
  // Passing large DB menu lists causes classic prompt-regurgitation loops on silence/noise clips!
  const requestPayload: SarvamAI.SpeechToTextTranscriptionRequest = {
    file: audioFile,
    model,
    mode,
    language_code: languageCode,
  };

  try {
    let response: Awaited<ReturnType<typeof client.speechToText.transcribe>>;
    try {
      response = await client.speechToText.transcribe(requestPayload, {
        abortSignal: controller.signal,
        timeoutInSeconds: Math.ceil(timeoutMs / 1000),
        maxRetries: 0,
      });
    } catch (firstErr) {
      // Allow at most 1 quick retry ONLY for transient 5xx/network hiccups (NEVER 402/429/timeout)
      if (!controller.signal.aborted && !isAbortOrTimeoutError(firstErr) && isTransientNetworkError(firstErr)) {
        await sleepMs(200);
        response = await client.speechToText.transcribe(requestPayload, {
          abortSignal: controller.signal,
          timeoutInSeconds: Math.ceil(timeoutMs / 1000),
          maxRetries: 0,
        });
      } else {
        throw firstErr;
      }
    }

    const latencyMs = Date.now() - startedAt;
    const transcript = (response.transcript ?? "").trim();
    const detectedLanguage = response.language_code ?? languageCode;
    const rawResponseRecord = response as unknown as Record<string, unknown>;
    const confidence =
      typeof response.language_probability === "number"
        ? response.language_probability
        : typeof rawResponseRecord.confidence === "number"
          ? rawResponseRecord.confidence
          : undefined;
    const minConfidence = resolveMinSttConfidence();

    if (isNoisyOrEmptyTranscript(transcript)) {
      return {
        transcript: "",
        empty: true,
        languageCode: detectedLanguage,
        ...(confidence !== undefined ? { confidence } : {}),
        latencyMs,
        modelUsed: model,
      };
    }

    // Guard against phantom SKU hallucinations (e.g. "Packaged Coke 250ml" emitted on short noise/silence)
    const isShortNoiseBurst =
      typeof input.durationMs === "number" && input.durationMs < 1300;
    if (
      SUSPICIOUS_PACKAGED_KEYTERM_REGEX.test(transcript) &&
      !ORDER_INTENT_VERB_REGEX.test(transcript) &&
      (isShortNoiseBurst || confidence === undefined || confidence < 0.75)
    ) {
      return {
        transcript: "",
        empty: true,
        lowConfidence: true,
        languageCode: detectedLanguage,
        ...(confidence !== undefined ? { confidence } : {}),
        latencyMs,
        modelUsed: model,
      };
    }

    if (confidence !== undefined && confidence < minConfidence) {
      return {
        transcript: "",
        empty: true,
        lowConfidence: true,
        languageCode: detectedLanguage,
        confidence,
        latencyMs,
        modelUsed: model,
      };
    }

    return {
      transcript,
      languageCode: detectedLanguage,
      ...(confidence !== undefined ? { confidence } : {}),
      latencyMs,
      modelUsed: model,
    };
  } catch (error) {
    if (controller.signal.aborted || isAbortOrTimeoutError(error)) {
      throw new SarvamSttError(
        "STT_TIMEOUT",
        504,
        "Speech recognition timed out. Please try speaking again."
      );
    }

    if (error instanceof SarvamAIError) {
      if (error.statusCode === 402) {
        throw new SarvamSttError(
          "SARVAM_QUOTA_EXCEEDED",
          402,
          "Voice transcription quota has been exhausted."
        );
      }
      if (error.statusCode === 429) {
        throw new SarvamSttError(
          "GEMINI_RATE_LIMITED",
          429,
          "Voice transcription is temporarily busy. Please retry."
        );
      }
      if (error.statusCode === 400 || error.statusCode === 422) {
        throw new SarvamSttError(
          "VALIDATION_FAILED",
          400,
          "Audio could not be processed. Please try recording again."
        );
      }
    }

    throw new SarvamSttError(
      "NETWORK_ERROR",
      502,
      "Unable to reach speech recognition service right now."
    );
  } finally {
    clearTimeout(timer);
  }
}

// ── Text-to-Speech (Bulbul V4 Flash) ──

export interface SynthesizeSpeechInput {
  text: string; // Already sanitized via sanitizeTextForTTS
  speaker?: string;
  pitch?: number;
  pace?: number;
  sampleRate?: 8000 | 16000 | 22050 | 24000;
  model?: SarvamAI.TextToSpeechModel;
  codec?: "mp3" | "wav";
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  apiKey?: string;
}

export interface SynthesizeSpeechResult {
  audioBuffer: Buffer;
  contentType: "audio/mpeg" | "audio/wav";
  speakerUsed: string;
  pitchUsed: number;
  paceUsed: number;
  sampleRateUsed: number;
  modelUsed: SarvamAI.TextToSpeechModel;
  latencyMs: number;
  requestId?: string;
}

export function resolveTtsModel(
  override?: SarvamAI.TextToSpeechModel
): SarvamAI.TextToSpeechModel {
  if (override) return override;
  const envModel = process.env.SARVAM_TTS_MODEL?.trim();
  if (envModel === "bulbul:v3" || envModel === "bulbul:v4-flash") {
    return envModel;
  }
  return DEFAULT_TTS_MODEL;
}

export function resolveMascotSpeaker(override?: string): string {
  const raw =
    override?.trim() || process.env.SARVAM_TTS_SPEAKER?.trim() || "";
  if (!raw) return DEFAULT_MASCOT_SPEAKER;
  // Normalize bare "shalini" to the verified bulbul:v4-flash persona ID
  if (raw.toLowerCase() === "shalini") return "shalini_enhi_companion";
  return raw;
}

export function resolveMascotPitch(override?: number): number {
  if (typeof override === "number" && Number.isFinite(override)) {
    return Math.max(-0.5, Math.min(0.5, Number(override.toFixed(2))));
  }
  const raw = process.env.SARVAM_TTS_PITCH?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return Math.max(-0.5, Math.min(0.5, Number(parsed.toFixed(2))));
    }
  }
  return DEFAULT_MASCOT_PITCH;
}

export function resolveMascotPace(override?: number): number {
  if (typeof override === "number" && Number.isFinite(override)) {
    return Math.max(0.5, Math.min(2.0, Number(override.toFixed(2))));
  }
  const raw = process.env.SARVAM_TTS_PACE?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      return Math.max(0.5, Math.min(2.0, Number(parsed.toFixed(2))));
    }
  }
  return DEFAULT_MASCOT_PACE;
}

/**
 * Synthesizes natural Hindi/Hinglish speech using Sarvam Bulbul V4 Flash.
 * Returns MP3 (`audio/mpeg`) by default for reliable iOS Safari & Android Chrome playback.
 */
export async function synthesizeSpeech(
  input: SynthesizeSpeechInput
): Promise<SynthesizeSpeechResult> {
  const startedAt = Date.now();
  const apiKey = getSarvamApiKey(input.apiKey);
  const model = resolveTtsModel(input.model);
  const speaker = resolveMascotSpeaker(input.speaker);
  const pitch = resolveMascotPitch(input.pitch);
  const pace = resolveMascotPace(input.pace);
  const sampleRate = input.sampleRate ?? DEFAULT_MASCOT_SAMPLE_RATE;
  const codec = input.codec ?? "mp3";
  const contentType: "audio/mpeg" | "audio/wav" =
    codec === "wav" ? "audio/wav" : "audio/mpeg";
  const timeoutMs = input.timeoutMs ?? TTS_TIMEOUT_MS;

  const client = createSarvamClient(apiKey, input.fetchFn);
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Sarvam TTS timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    // Verified live against bulbul:v4-flash: pitch=0, loudness=1.5, and speech_sample_rate=16000 with mp3 are accepted (HTTP 200).
    const ttsReq = {
      text: input.text,
      language_code: "hi-IN" as const,
      model,
      speaker: speaker as SarvamAI.TextToSpeechSpeaker,
      pitch,
      pace,
      loudness: 1.5,
      speech_sample_rate: sampleRate,
      output_audio_codec: codec,
    };
    const ttsOpts = {
      abortSignal: controller.signal,
      timeoutInSeconds: Math.ceil(timeoutMs / 1000),
      maxRetries: 0,
    };
    let response: Awaited<ReturnType<typeof client.textToSpeech.convert>>;
    try {
      response = await client.textToSpeech.convert(ttsReq, ttsOpts);
    } catch (firstErr) {
      if (!controller.signal.aborted && !isAbortOrTimeoutError(firstErr) && isTransientNetworkError(firstErr)) {
        await sleepMs(200);
        response = await client.textToSpeech.convert(ttsReq, ttsOpts);
      } else {
        throw firstErr;
      }
    }

    const base64Audio = response.audios?.[0];
    if (!base64Audio) {
      throw new SarvamSttError(
        "NETWORK_ERROR",
        502,
        "Speech synthesis returned empty audio."
      );
    }

    return {
      audioBuffer: Buffer.from(base64Audio, "base64"),
      contentType,
      speakerUsed: speaker,
      pitchUsed: pitch,
      paceUsed: pace,
      sampleRateUsed: sampleRate,
      modelUsed: model,
      latencyMs: Date.now() - startedAt,
      ...(response.request_id ? { requestId: response.request_id } : {}),
    };
  } catch (error) {
    if (error instanceof SarvamSttError) throw error;

    if (controller.signal.aborted || isAbortOrTimeoutError(error)) {
      throw new SarvamSttError(
        "NETWORK_ERROR",
        504,
        "Speech synthesis timed out. Please try again."
      );
    }

    if (error instanceof SarvamAIError) {
      if (error.statusCode === 402) {
        throw new SarvamSttError(
          "SARVAM_QUOTA_EXCEEDED",
          402,
          "Voice synthesis quota has been exhausted."
        );
      }
      if (error.statusCode === 429) {
        throw new SarvamSttError(
          "GEMINI_RATE_LIMITED",
          429,
          "Voice synthesis is temporarily busy. Please retry."
        );
      }
      if (error.statusCode === 400 || error.statusCode === 422) {
        throw new SarvamSttError(
          "VALIDATION_FAILED",
          400,
          "Unable to synthesize the provided text or voice configuration."
        );
      }
    }

    throw new SarvamSttError(
      "NETWORK_ERROR",
      502,
      "Unable to reach speech synthesis service right now."
    );
  } finally {
    clearTimeout(timer);
  }
}
