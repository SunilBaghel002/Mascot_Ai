import {
  SarvamAIClient,
  SarvamAIError,
  SarvamAITimeoutError,
  type SarvamAI,
} from "sarvamai";
import { getLiveMenuContext } from "./menuContext";
import type { MascotErrorCode } from "@/types/mascot";

export const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5 MB
export const MIN_AUDIO_DURATION_MS = 300; // 0.3s
export const MAX_AUDIO_DURATION_MS = 30_000; // 30s
export const STT_TIMEOUT_MS = 10_000; // 10s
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
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  apiKey?: string;
}

export interface TranscribeAudioResult {
  transcript: string;
  empty?: boolean;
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

function createSarvamClient(
  apiKey: string,
  fetchFn?: typeof fetch
): SarvamAIClient {
  return new SarvamAIClient({
    apiSubscriptionKey: apiKey,
    ...(fetchFn ? { fetch: fetchFn } : {}),
  });
}

/**
 * Builds up to 50 deduplicated keyterms (<= 64 chars each) from the live menu
 * + cafe defaults to bias Saaras v4 recognition toward Hello Pizza Cafe items.
 */
export async function buildCafeSttKeyterms(): Promise<string[]> {
  const terms = new Set<string>();
  const addTerm = (value?: string | null) => {
    if (!value) return;
    const cleaned = value.trim().slice(0, MAX_KEYTERM_LENGTH);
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

  const requestPayload: SarvamAI.SpeechToTextTranscriptionRequest = {
    file: audioFile,
    model,
    mode,
    language_code: languageCode,
    ...(model === "saaras:v4" && input.keyterms && input.keyterms.length > 0
      ? { keyterms: input.keyterms.slice(0, MAX_KEYTERMS) }
      : {}),
  };

  try {
    const response = await client.speechToText.transcribe(requestPayload, {
      abortSignal: controller.signal,
      timeoutInSeconds: Math.ceil(timeoutMs / 1000),
      maxRetries: 0,
    });

    const latencyMs = Date.now() - startedAt;
    const transcript = (response.transcript ?? "").trim();
    const detectedLanguage = response.language_code ?? languageCode;
    const meaningfulText = transcript.replace(/[\s\p{P}]+/gu, "");

    if (!meaningfulText) {
      return {
        transcript: "",
        empty: true,
        languageCode: detectedLanguage,
        latencyMs,
        modelUsed: model,
      };
    }

    return {
      transcript,
      languageCode: detectedLanguage,
      ...(typeof response.language_probability === "number"
        ? { confidence: response.language_probability }
        : {}),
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
