import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, getClientIp, resolveRouteRateLimit } from "@/lib/mascot/guards";
import {
  buildOfflineFallbackPayload,
  detectSttHallucination,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_DURATION_MS,
  MIN_AUDIO_DURATION_MS,
  normalizeAudioFormat,
  SarvamSttError,
  transcribeAudio,
} from "@/lib/mascot/sarvamClient";
import { logMascotEvent } from "@/lib/mascot/telemetry";

export const dynamic = "force-dynamic";

function parseDurationMs(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return Number.NaN;
  return parsed;
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const ip = getClientIp(request.headers);
  const rateLimit = checkRateLimit(ip, {
    bucket: "mascot-stt",
    windowMs: 60_000,
    maxRequests: resolveRouteRateLimit("mascot-stt", 30),
  });

  if (!rateLimit.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(rateLimit.retryAfterMs / 1000)
    );
    return NextResponse.json(
      {
        errorCode: "GEMINI_RATE_LIMITED",
        message: "Too many voice requests. Please wait a moment and try again.",
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(retryAfterSeconds),
        },
      }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      {
        errorCode: "VALIDATION_FAILED",
        message: "Expected multipart/form-data with an 'audio' file field.",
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
      {
        errorCode: "EMPTY_AUDIO",
        message: "Uploaded audio clip is empty.",
      },
      { status: 400 }
    );
  }

  if (audioEntry.size > MAX_AUDIO_BYTES) {
    return NextResponse.json(
      {
        errorCode: "AUDIO_TOO_LONG",
        message: "Audio file exceeds the 5 MB maximum limit.",
      },
      { status: 400 }
    );
  }

  const fileName = "name" in audioEntry && typeof audioEntry.name === "string"
    ? audioEntry.name
    : undefined;
  const format = normalizeAudioFormat(audioEntry.type, fileName);
  if (!format) {
    return NextResponse.json(
      {
        errorCode: "VALIDATION_FAILED",
        message:
          "Unsupported audio format. Accepted formats: webm, ogg, wav, mp4, m4a.",
      },
      { status: 400 }
    );
  }

  const durationMs = parseDurationMs(formData.get("durationMs"));
  if (durationMs !== null) {
    if (Number.isNaN(durationMs)) {
      return NextResponse.json(
        {
          errorCode: "VALIDATION_FAILED",
          message: "Invalid durationMs value.",
        },
        { status: 400 }
      );
    }
    if (durationMs < MIN_AUDIO_DURATION_MS) {
      return NextResponse.json(
        {
          errorCode: "EMPTY_AUDIO",
          message: "Audio clip is too short (minimum 0.3 seconds).",
        },
        { status: 400 }
      );
    }
    if (durationMs > MAX_AUDIO_DURATION_MS) {
      return NextResponse.json(
        {
          errorCode: "AUDIO_TOO_LONG",
          message: "Audio clip exceeds the 30-second maximum limit.",
        },
        { status: 400 }
      );
    }
  }

  try {
    const arrayBuffer = await audioEntry.arrayBuffer();
    const audioBuffer = Buffer.from(arrayBuffer);

    // FIX 1: Never pass menu list prompt/keyterms to Sarvam saaras:v4 (prevents decoder loop regurgitation).
    const result = await transcribeAudio({
      audioBuffer,
      format,
      languageCode: "hi-IN",
      ...(durationMs !== null ? { durationMs } : {}),
    });

    // FIX 2: Deterministic STT Hallucination & Loop Guard before returning anything to client/Gemini.
    const hallucination = result.empty
      ? { isHallucination: false }
      : detectSttHallucination(result.transcript, durationMs ?? undefined);

    if (result.empty || hallucination.isHallucination) {
      logMascotEvent({
        eventType: "stt",
        emptyTranscript: true,
        latencyMs: { sttMs: result.latencyMs, totalMs: Date.now() - startedAt },
      });
      return NextResponse.json(
        {
          transcript: "",
          empty: true,
          ...(result.lowConfidence ? { lowConfidence: true } : {}),
          ...(hallucination.isHallucination && hallucination.reason
            ? { filteredReason: hallucination.reason }
            : {}),
          languageCode: result.languageCode || "hi-IN",
          latencyMs: result.latencyMs,
        },
        {
          status: 200,
          headers: result.lowConfidence
            ? { "X-Mascot-Low-Confidence": "true" }
            : hallucination.isHallucination && hallucination.reason
              ? { "X-Mascot-Stt-Filtered": hallucination.reason }
              : undefined,
        }
      );
    }

    logMascotEvent({
      eventType: "stt",
      emptyTranscript: false,
      latencyMs: { sttMs: result.latencyMs, totalMs: Date.now() - startedAt },
    });

      return NextResponse.json(
        {
          transcript: result.transcript,
          languageCode: result.languageCode,
          ...(result.confidence !== undefined
            ? { confidence: result.confidence }
            : {}),
          latencyMs: result.latencyMs,
        },
        {
          status: 200,
          headers: {
            "Server-Timing": `stt;dur=${result.latencyMs.toFixed(1)}, total;dur=${(Date.now() - startedAt).toFixed(1)}`,
          },
        }
      );
  } catch (error) {
    if (error instanceof SarvamSttError) {
      const latencyMs = Date.now() - startedAt;
      logMascotEvent({
        eventType: "stt",
        errorCode: error.errorCode,
        latencyMs: { sttMs: latencyMs, totalMs: latencyMs },
      });
      console.error(
        `[Mascot STT] ${error.errorCode} (${error.httpStatus}): ${error.message}`
      );
      return NextResponse.json(
        buildOfflineFallbackPayload(error.errorCode, latencyMs, error.message),
        { status: error.httpStatus }
      );
    }

    const latencyMs = Date.now() - startedAt;
    logMascotEvent({
      eventType: "stt",
      errorCode: "NETWORK_ERROR",
      latencyMs: { sttMs: latencyMs, totalMs: latencyMs },
    });
    console.error(
      "[Mascot STT] Unexpected error:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      buildOfflineFallbackPayload(
        "NETWORK_ERROR",
        latencyMs,
        "Failed to transcribe audio."
      ),
      { status: 500 }
    );
  }
}
