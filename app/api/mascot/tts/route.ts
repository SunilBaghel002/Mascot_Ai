import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, getClientIp, resolveRouteRateLimit } from "@/lib/mascot/guards";
import {
  getCachedGreeting,
  isCacheableStaticTts,
  setCachedGreeting,
} from "@/lib/mascot/greetingCache";
import { sanitizeTextForTTS } from "@/lib/mascot/normalizer";
import {
  buildOfflineFallbackPayload,
  DEFAULT_MASCOT_SAMPLE_RATE,
  resolveMascotPace,
  resolveMascotPitch,
  resolveMascotSpeaker,
  SarvamSttError,
  synthesizeSpeech,
} from "@/lib/mascot/sarvamClient";
import { logMascotEvent } from "@/lib/mascot/telemetry";

export const dynamic = "force-dynamic";

const TtsRequestSchema = z.object({
  text: z.string().trim().min(1, "text is required").max(2500),
  speaker: z.string().trim().min(1).max(80).optional(),
  pace: z.number().finite().min(0.5).max(2.0).optional(),
  pitch: z.number().finite().min(-0.5).max(0.5).optional(),
});

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const ip = getClientIp(request.headers);

  // 1. IP Rate Limit
  const rateLimit = checkRateLimit(ip, {
    bucket: "mascot-tts",
    windowMs: 60_000,
    maxRequests: resolveRouteRateLimit("mascot-tts", 45),
  });

  if (!rateLimit.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(rateLimit.retryAfterMs / 1000)
    );
    return NextResponse.json(
      {
        errorCode: "GEMINI_RATE_LIMITED",
        message: "Too many voice playback requests. Please wait a moment.",
        latencyMs: Date.now() - startedAt,
      },
      {
        status: 429,
        headers: { "Retry-After": String(retryAfterSeconds) },
      }
    );
  }

  // 2. Parse & Validate Request Body
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        errorCode: "VALIDATION_FAILED",
        message: "Invalid JSON request body.",
        latencyMs: Date.now() - startedAt,
      },
      { status: 400 }
    );
  }

  const parsed = TtsRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        errorCode: "VALIDATION_FAILED",
        message: "Expected JSON with non-empty 'text' (optional 'speaker', 'pace').",
        latencyMs: Date.now() - startedAt,
      },
      { status: 400 }
    );
  }

  // 3. Pre-TTS Sanitization (strips emojis/markdown/UUIDs, formats ₹/phones, caps at 400 chars)
  const sanitizedText = sanitizeTextForTTS(parsed.data.text);
  if (!sanitizedText) {
    return NextResponse.json(
      {
        errorCode: "VALIDATION_FAILED",
        message: "Text is empty after removing formatting and symbols.",
        latencyMs: Date.now() - startedAt,
      },
      { status: 400 }
    );
  }

  // Lock Mascot TTS strictly to Shalini (pitch 0, 16000 Hz MP3) unless explicit env/override provided
  const speaker = resolveMascotSpeaker(parsed.data.speaker);
  const pace = resolveMascotPace(parsed.data.pace);
  const pitch = resolveMascotPitch(parsed.data.pitch);
  const sampleRate = DEFAULT_MASCOT_SAMPLE_RATE;
  const codec = "mp3" as const;
  const cacheEligible = isCacheableStaticTts(sanitizedText);

  // 4. Zero-Cost LRU Cache Lookup (6 IST Greetings + Static Fast-Path Replies)
  if (cacheEligible) {
    const cached = getCachedGreeting(
      sanitizedText,
      speaker,
      pace,
      pitch,
      sampleRate,
      codec
    );
    if (cached) {
      const latencyMs = Date.now() - startedAt;
      logMascotEvent({
        eventType: "tts",
        cacheHit: true,
        latencyMs: { ttsMs: latencyMs, totalMs: latencyMs },
      });
      return new NextResponse(new Uint8Array(cached.audioBuffer), {
        status: 200,
        headers: {
          "Content-Type": cached.contentType,
          "Content-Length": String(cached.audioBuffer.byteLength),
          "Cache-Control": "public, max-age=86400",
          "X-Mascot-Cache": "HIT",
          "X-Mascot-Speaker": speaker,
          "X-Mascot-Pitch": String(pitch),
          "X-Mascot-Sample-Rate": String(sampleRate),
          "X-Mascot-Sanitized-Length": String(sanitizedText.length),
          "X-Mascot-Latency-Ms": String(latencyMs),
          "Server-Timing": `tts;dur=${latencyMs.toFixed(1)}, total;dur=${latencyMs.toFixed(1)}`,
        },
      });
    }
  }

  // 5. Synthesize via Sarvam Bulbul V4 Flash (16 kHz MP3 for speed + iOS Safari)
  try {
    const result = await synthesizeSpeech({
      text: sanitizedText,
      speaker,
      pitch,
      pace,
      sampleRate,
      codec,
    });

    if (cacheEligible) {
      setCachedGreeting(
        sanitizedText,
        speaker,
        pace,
        result.audioBuffer,
        result.contentType,
        pitch,
        sampleRate,
        codec
      );
    }

    logMascotEvent({
      eventType: "tts",
      cacheHit: false,
      latencyMs: { ttsMs: result.latencyMs, totalMs: Date.now() - startedAt },
    });

    return new NextResponse(new Uint8Array(result.audioBuffer), {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "Content-Length": String(result.audioBuffer.byteLength),
        "Cache-Control": cacheEligible ? "public, max-age=86400" : "no-store",
        "X-Mascot-Cache": cacheEligible ? "MISS" : "BYPASS",
        "X-Mascot-Speaker": result.speakerUsed,
        "X-Mascot-Pitch": String(result.pitchUsed),
        "X-Mascot-Sample-Rate": String(result.sampleRateUsed),
        "X-Mascot-Sanitized-Length": String(sanitizedText.length),
        "X-Mascot-Latency-Ms": String(result.latencyMs),
        "Server-Timing": `tts;dur=${result.latencyMs.toFixed(1)}, total;dur=${(Date.now() - startedAt).toFixed(1)}`,
      },
    });
  } catch (error) {
    if (error instanceof SarvamSttError) {
      const latencyMs = Date.now() - startedAt;
      logMascotEvent({
        eventType: "tts",
        errorCode: error.errorCode,
        latencyMs: { ttsMs: latencyMs, totalMs: latencyMs },
      });
      console.error(
        `[Mascot TTS] ${error.errorCode} (${error.httpStatus}): ${error.message}`
      );
      return NextResponse.json(
        buildOfflineFallbackPayload(error.errorCode, latencyMs, error.message),
        { status: error.httpStatus }
      );
    }

    const latencyMs = Date.now() - startedAt;
    logMascotEvent({
      eventType: "tts",
      errorCode: "NETWORK_ERROR",
      latencyMs: { ttsMs: latencyMs, totalMs: latencyMs },
    });
    console.error(
      "[Mascot TTS] Unexpected error:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      buildOfflineFallbackPayload(
        "NETWORK_ERROR",
        latencyMs,
        "Unable to synthesize speech right now."
      ),
      { status: 500 }
    );
  }
}
