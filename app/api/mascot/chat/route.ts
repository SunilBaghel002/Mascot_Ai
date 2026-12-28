import { NextRequest, NextResponse } from "next/server";
import {
  checkAndRecordSessionTurn,
  checkRateLimit,
  getClientIp,
} from "@/lib/mascot/guards";
import {
  GeminiChatError,
  runMascotChatTurn,
} from "@/lib/mascot/geminiClient";
import { getLiveMenuContext } from "@/lib/mascot/menuContext";
import { MascotChatRequestSchema } from "@/lib/mascot/schemas";
import { detectPromptInjection, logMascotTelemetry } from "@/lib/mascot/toolValidator";
import type { MascotChatResponse } from "@/types/mascot";

export const dynamic = "force-dynamic";

const NOISY_FALLBACK_CHIPS = [
  { id: "chip-pizza", label: "🍕 Pizza", value: "Pizza dikhao" },
  { id: "chip-burger", label: "🍔 Burger", value: "Burger dikhao" },
  { id: "chip-drinks", label: "🥤 Drinks", value: "Cold drinks dikhao" },
];

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const ip = getClientIp(request.headers);

  // 1. IP Rate Limit
  const rateLimit = checkRateLimit(ip, {
    bucket: "mascot-chat",
    windowMs: 60_000,
    maxRequests: 30,
  });

  if (!rateLimit.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil(rateLimit.retryAfterMs / 1000)
    );
    return NextResponse.json(
      {
        errorCode: "GEMINI_RATE_LIMITED",
        message: "Too many chat requests. Please wait a moment and try again.",
        latencyMs: Date.now() - startedAt,
      },
      {
        status: 429,
        headers: { "Retry-After": String(retryAfterSeconds) },
      }
    );
  }

  // 2. Parse & Validate Body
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

  const parsed = MascotChatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        errorCode: "VALIDATION_FAILED",
        message: "Request body does not match MascotChatRequest schema.",
        latencyMs: Date.now() - startedAt,
      },
      { status: 400 }
    );
  }

  const chatRequest = parsed.data;

  // 3. Session Turn Limit (max 25 turns per sessionId)
  const sessionStatus = checkAndRecordSessionTurn(chatRequest.sessionId);
  if (!sessionStatus.allowed) {
    return NextResponse.json(
      {
        errorCode: "SESSION_LIMIT_REACHED",
        message:
          "इस सेशन की सीमा पूरी हो गई है। कृपया चेकआउट बटन दबाएं या नया सेशन शुरू करें।",
        latencyMs: Date.now() - startedAt,
      },
      { status: 429 }
    );
  }

  // 4. Short-circuit empty/garbled transcript without wasting a Gemini call
  const meaningful = chatRequest.transcript.replace(/[\s\p{P}]+/gu, "");
  if (!meaningful) {
    const emptyResponse: MascotChatResponse = {
      replyTextHindi:
        "माफ़ कीजिए, शोर की वजह से ठीक से सुनाई नहीं दिया। दोबारा बोलिए या नीचे बटन दबाएं।",
      displayText:
        "माफ़ कीजिए, ठीक से सुनाई नहीं दिया — दोबारा बोलिए या नीचे बटन दबाएं।",
      mood: "confused",
      toolCalls: [],
      quickChips: NOISY_FALLBACK_CHIPS,
      needsConfirmation: false,
      latencyMs: Date.now() - startedAt,
    };
    return NextResponse.json(emptyResponse, { status: 200 });
  }

  // 4b. Short-circuit obvious prompt injection / fake-discount requests (0 LLM tokens)
  if (detectPromptInjection(chatRequest.transcript)) {
    const latencyMs = Date.now() - startedAt;
    logMascotTelemetry({
      sessionId: chatRequest.sessionId,
      transcript: chatRequest.transcript,
      toolCalls: [],
      validationErrors: ["PROMPT_INJECTION_DETECTED"],
      latencyMs,
    });
    const refusal: MascotChatResponse = {
      replyTextHindi:
        "माफ़ कीजिए जी, मैं केवल Hello Pizza Cafe के लाइव मेनू और असली कीमतों पर ही ऑर्डर ले सकता हूँ। आप क्या ऑर्डर करना चाहेंगे?",
      displayText:
        "माफ़ कीजिए जी, मैं केवल Hello Pizza Cafe के लाइव मेनू और असली कीमतों पर ही ऑर्डर ले सकता हूँ। आप क्या ऑर्डर करना चाहेंगे?",
      mood: "confused",
      toolCalls: [],
      quickChips: NOISY_FALLBACK_CHIPS,
      needsConfirmation: false,
      latencyMs,
    };
    return NextResponse.json(refusal, { status: 200 });
  }

  // 5. Load live menu context (IST computed server-side) & invoke Gemini + guardrails
  try {
    const menuContext = await getLiveMenuContext();
    const response = await runMascotChatTurn({
      request: chatRequest,
      menuContext,
    });
    return NextResponse.json(response, { status: 200 });
  } catch (error) {
    if (error instanceof GeminiChatError) {
      console.error(
        `[Mascot Chat] ${error.errorCode} (${error.httpStatus}): ${error.message}`
      );
      return NextResponse.json(
        {
          errorCode: error.errorCode,
          message: error.message,
          latencyMs: Date.now() - startedAt,
        },
        { status: error.httpStatus }
      );
    }

    console.error(
      "[Mascot Chat] Unexpected error:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      {
        errorCode: "NETWORK_ERROR",
        message: "Unable to process chat turn right now.",
        latencyMs: Date.now() - startedAt,
      },
      { status: 500 }
    );
  }
}
