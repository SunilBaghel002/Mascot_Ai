import { NextRequest, NextResponse } from "next/server";
import { POST as chatRoutePost } from "@/app/api/mascot/chat/route";
import { checkRateLimit, getClientIp, resolveRouteRateLimit } from "@/lib/mascot/guards";
import {
  getCachedGreeting,
  isCacheableStaticTts,
  setCachedGreeting,
} from "@/lib/mascot/greetingCache";
import { sanitizeTextForTTS, splitTextForPipelinedTTS } from "@/lib/mascot/normalizer";
import { createPerfTimer } from "@/lib/mascot/perfTimer";
import {
  buildOfflineFallbackPayload,
  DEFAULT_MASCOT_SAMPLE_RATE,
  detectSttHallucination,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_DURATION_MS,
  MIN_AUDIO_DURATION_MS,
  normalizeAudioFormat,
  resolveMascotPace,
  resolveMascotPitch,
  resolveMascotSpeaker,
  SarvamSttError,
  synthesizeSpeech,
  transcribeAudio,
} from "@/lib/mascot/sarvamClient";
import { logMascotEvent } from "@/lib/mascot/telemetry";
import type { MascotChatResponse } from "@/types/mascot";

export const dynamic = "force-dynamic";

const SINGLE_CLIP_TTS_MAX_CHARS = 180;

const FORWARDED_CHAT_HEADERS = [
  "x-mascot-state",
  "x-mascot-has-seen-summary",
  "x-mascot-payment-method",
  "x-mascot-dry-run",
  "x-mascot-confirmation-token",
  "x-mascot-request-customer-modal",
  "x-mascot-customer-fields",
  "x-mascot-validation-error",
  "x-mascot-rules-applied",
  "x-mascot-idle-timeout-sec",
  "x-mascot-turns-remaining",
] as const;

function parseDurationMs(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return Number.NaN;
  return parsed;
}

function encodeNdjsonLine(event: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(event)}\n`);
}

async function synthesizeOrGetCachedChunk(rawText: string): Promise<{
  audioBuffer: Buffer;
  contentType: string;
  cacheHit: boolean;
  ttsMs: number;
} | null> {
  const sanitized = sanitizeTextForTTS(rawText);
  if (!sanitized) return null;

  const speaker = resolveMascotSpeaker();
  const pitch = resolveMascotPitch();
  const pace = resolveMascotPace();
  const sampleRate = DEFAULT_MASCOT_SAMPLE_RATE;
  const codec = "mp3" as const;
  const cacheEligible = isCacheableStaticTts(sanitized);

  if (cacheEligible) {
    const started = performance.now();
    const cached = getCachedGreeting(sanitized, speaker, pace, pitch, sampleRate, codec);
    if (cached) {
      return {
        audioBuffer: cached.audioBuffer,
        contentType: cached.contentType,
        cacheHit: true,
        ttsMs: Math.round((performance.now() - started) * 10) / 10,
      };
    }
  }

  const result = await synthesizeSpeech({
    text: sanitized,
    speaker,
    pitch,
    pace,
    sampleRate,
    codec,
  });

  if (cacheEligible) {
    setCachedGreeting(
      sanitized,
      speaker,
      pace,
      result.audioBuffer,
      result.contentType,
      pitch,
      sampleRate,
      codec
    );
  }

  return {
    audioBuffer: result.audioBuffer,
    contentType: result.contentType,
    cacheHit: false,
    ttsMs: result.latencyMs,
  };
}

/**
 * Single-hop streaming voice pipeline endpoint:
 *   multipart/form-data (audio, durationMs?, metadata JSON)
 *   -> NDJSON stream:
 *      1. {"type":"transcript", ...} OR {"type":"empty", ...} (stops immediately!)
 *      2. {"type":"chat", "status", "headers", "payload", "chatMs"} (UI/3D updates instantly!)
 *      3. {"type":"audio", "chunkIndex", "isFinal", "mimeType", "base64", "cacheHit", "ttsMs"}
 *      4. {"type":"done", "timings"}
 *      (or {"type":"error", "status", "payload"})
 *
 * Reuses the exact `/api/mascot/chat` POST handler in-process (zero logic duplication,
 * zero extra loopback hop, full preservation of every guardrail & header).
 */
export async function POST(request: NextRequest) {
  const timer = createPerfTimer();
  const startedAt = Date.now();
  const ip = getClientIp(request.headers);

  // 1. IP Rate Limit (shared bucket budget tailored for single-hop voice turns)
  const rateLimit = checkRateLimit(ip, {
    bucket: "mascot-voice-turn",
    windowMs: 60_000,
    maxRequests: resolveRouteRateLimit("mascot-voice-turn", 30),
  });
  if (!rateLimit.allowed) {
    const retryAfterSeconds = Math.max(1, Math.ceil(rateLimit.retryAfterMs / 1000));
    return NextResponse.json(
      {
        errorCode: "GEMINI_RATE_LIMITED",
        message: "Too many voice requests. Please wait a moment and try again.",
      },
      {
        status: 429,
        headers: { "Retry-After": String(retryAfterSeconds) },
      }
    );
  }

  // 2. Parse & validate multipart/form-data eagerly before opening stream
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      {
        errorCode: "VALIDATION_FAILED",
        message: "Expected multipart/form-data with 'audio' and 'metadata' fields.",
      },
      { status: 400 }
    );
  }

  const audioEntry = formData.get("audio");
  if (!audioEntry || typeof audioEntry === "string") {
    return NextResponse.json(
      {
        errorCode: "VALIDATION_FAILED",
        message: "Missing required 'audio' file in form data.",
      },
      { status: 400 }
    );
  }
  if (audioEntry.size === 0) {
    return NextResponse.json(
      { errorCode: "EMPTY_AUDIO", message: "Uploaded audio clip is empty." },
      { status: 400 }
    );
  }
  if (audioEntry.size > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      { errorCode: "AUDIO_TOO_LONG", message: "Audio file exceeds the 5 MB maximum limit." },
      { status: 400 }
    );
  }

  const fileName =
    "name" in audioEntry && typeof audioEntry.name === "string"
      ? audioEntry.name
      : undefined;
  const format = normalizeAudioFormat(audioEntry.type, fileName);
  if (!format) {
    return NextResponse.json(
      {
        errorCode: "VALIDATION_FAILED",
        message: "Unsupported audio format. Accepted formats: webm, ogg, wav, mp4, m4a.",
      },
      { status: 400 }
    );
  }

  const durationMs = parseDurationMs(formData.get("durationMs"));
  if (durationMs !== null) {
    if (Number.isNaN(durationMs)) {
      return NextResponse.json(
        { errorCode: "VALIDATION_FAILED", message: "Invalid durationMs value." },
        { status: 400 }
      );
    }
    if (durationMs < MIN_AUDIO_DURATION_MS) {
      return NextResponse.json(
        { errorCode: "EMPTY_AUDIO", message: "Audio clip is too short (minimum 0.3 seconds)." },
        { status: 400 }
      );
    }
    if (durationMs > MAX_AUDIO_DURATION_MS) {
      return NextResponse.json(
        { errorCode: "AUDIO_TOO_LONG", message: "Audio clip exceeds the 30-second maximum limit." },
        { status: 400 }
      );
    }
  }

  let metadataObj: Record<string, unknown>;
  const metadataRaw = formData.get("metadata");
  if (typeof metadataRaw !== "string" || !metadataRaw.trim()) {
    return NextResponse.json(
      { errorCode: "VALIDATION_FAILED", message: "Missing required 'metadata' JSON field." },
      { status: 400 }
    );
  }
  try {
    const parsedMeta = JSON.parse(metadataRaw) as unknown;
    if (!parsedMeta || typeof parsedMeta !== "object" || Array.isArray(parsedMeta)) {
      throw new Error("metadata must be object");
    }
    metadataObj = parsedMeta as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { errorCode: "VALIDATION_FAILED", message: "Invalid 'metadata' JSON payload." },
      { status: 400 }
    );
  }

  const audioBuffer = Buffer.from(await audioEntry.arrayBuffer());

  // 3. Stream NDJSON stages cleanly as soon as each completes
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const safeEnqueue = (event: Record<string, unknown>) => {
        if (closed || request.signal.aborted) return;
        try {
          controller.enqueue(encodeNdjsonLine(event));
        } catch {
          closed = true;
        }
      };
      const safeClose = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      try {
        // ── Stage 1: Sarvam STT (NO menu prompt dump + hallucination guard) ──
        timer.start("stt");
        const sttResult = await transcribeAudio({
          audioBuffer,
          format,
          languageCode: "hi-IN",
          ...(durationMs !== null ? { durationMs } : {}),
        });
        const sttMs = timer.end("stt");

        const hallucination = sttResult.empty
          ? { isHallucination: false }
          : detectSttHallucination(sttResult.transcript, durationMs ?? undefined);

        if (sttResult.empty || hallucination.isHallucination) {
          logMascotEvent({
            eventType: "stt",
            emptyTranscript: true,
            latencyMs: { sttMs: sttResult.latencyMs, totalMs: Date.now() - startedAt },
          });
          safeEnqueue({
            type: "empty",
            empty: true,
            ...(sttResult.lowConfidence ? { lowConfidence: true } : {}),
            ...(hallucination.isHallucination && hallucination.reason
              ? { filteredReason: hallucination.reason }
              : {}),
            languageCode: sttResult.languageCode || "hi-IN",
            sttMs,
            timings: timer.toObject(),
          });
          safeClose();
          return;
        }

        safeEnqueue({
          type: "transcript",
          transcript: sttResult.transcript,
          languageCode: sttResult.languageCode,
          ...(sttResult.confidence !== undefined
            ? { confidence: sttResult.confidence }
            : {}),
          sttMs,
        });

        if (request.signal.aborted) {
          safeClose();
          return;
        }

        // ── Stage 2: In-process /api/mascot/chat execution (zero RTT, zero duplication!) ──
        const forwardHeaders = new Headers({
          "content-type": "application/json",
        });
        const fwdFor = request.headers.get("x-forwarded-for");
        const realIp = request.headers.get("x-real-ip");
        const dryRunHdr = request.headers.get("x-mascot-dry-run");
        if (fwdFor) forwardHeaders.set("x-forwarded-for", fwdFor);
        if (realIp) forwardHeaders.set("x-real-ip", realIp);
        if (dryRunHdr) forwardHeaders.set("x-mascot-dry-run", dryRunHdr);

        const chatBody = {
          ...metadataObj,
          transcript: sttResult.transcript,
          inputSource: "voice",
        };
        const chatUrl = new URL("/api/mascot/chat", request.url);
        const chatReq = new NextRequest(chatUrl, {
          method: "POST",
          headers: forwardHeaders,
          body: JSON.stringify(chatBody),
          signal: request.signal,
        });

        timer.start("chat");
        const chatRes = await chatRoutePost(chatReq);
        const chatData = (await chatRes.json()) as Partial<MascotChatResponse> & {
          errorCode?: string;
          message?: string;
        };
        const chatMs = timer.end("chat");

        const pickedHeaders: Record<string, string> = {};
        for (const h of FORWARDED_CHAT_HEADERS) {
          const val = chatRes.headers.get(h);
          if (val !== null) pickedHeaders[h] = val;
        }

        // Flush chat immediately so 3D mascot mood, cart, and overlay cards react BEFORE TTS finishes!
        safeEnqueue({
          type: "chat",
          status: chatRes.status,
          headers: pickedHeaders,
          payload: chatData,
          chatMs,
        });

        if (!chatRes.ok || request.signal.aborted) {
          safeEnqueue({ type: "done", timings: timer.toObject() });
          safeClose();
          return;
        }

        // ── Stage 3: Parallel Shalini 16 kHz MP3 TTS (single chunk <= 180 chars for 100% cache hit) ──
        const replyHindi = (
          chatData.replyTextHindi ??
          chatData.displayText ??
          ""
        ).trim();

        const skipTts = metadataObj.skipTts === true || !replyHindi;
        if (!skipTts && !request.signal.aborted) {
          const rawChunks = splitTextForPipelinedTTS(replyHindi);
          const chunks =
            replyHindi.length <= SINGLE_CLIP_TTS_MAX_CHARS || (rawChunks[0]?.length ?? 0) < 18
              ? [replyHindi]
              : rawChunks.slice(0, 2);

          timer.start("tts");
          const chunkPromises = chunks.map((chunk) =>
            synthesizeOrGetCachedChunk(chunk).catch((ttsErr) => {
              console.warn(
                "[Mascot VoiceTurn TTS] Non-fatal synthesis error:",
                ttsErr instanceof Error ? ttsErr.message : "Unknown error"
              );
              return null;
            })
          );

          for (let i = 0; i < chunkPromises.length; i++) {
            if (request.signal.aborted) break;
            const synth = await chunkPromises[i];
            if (!synth) continue;
            if (i === 0) {
              timer.record("tts_first", synth.ttsMs);
            }
            safeEnqueue({
              type: "audio",
              chunkIndex: i,
              isFinal: i === chunkPromises.length - 1,
              mimeType: synth.contentType,
              base64: synth.audioBuffer.toString("base64"),
              cacheHit: synth.cacheHit,
              ttsMs: synth.ttsMs,
            });
          }
          timer.end("tts");
        }

        safeEnqueue({
          type: "done",
          timings: timer.toObject(),
        });
      } catch (error) {
        if (error instanceof SarvamSttError) {
          const latencyMs = Date.now() - startedAt;
          logMascotEvent({
            eventType: "stt",
            errorCode: error.errorCode,
            latencyMs: { sttMs: latencyMs, totalMs: latencyMs },
          });
          safeEnqueue({
            type: "error",
            status: error.httpStatus,
            payload: buildOfflineFallbackPayload(error.errorCode, latencyMs, error.message),
          });
        } else if (!request.signal.aborted) {
          const latencyMs = Date.now() - startedAt;
          console.error(
            "[Mascot VoiceTurn] Unexpected error:",
            error instanceof Error ? error.message : "Unknown error"
          );
          safeEnqueue({
            type: "error",
            status: 500,
            payload: buildOfflineFallbackPayload(
              "NETWORK_ERROR",
              latencyMs,
              "Unable to process voice turn right now."
            ),
          });
        }
      } finally {
        safeClose();
      }
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
      "Server-Timing": timer.toServerTimingHeader(),
    },
  });
}
