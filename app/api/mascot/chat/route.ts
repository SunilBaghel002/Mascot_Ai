import { NextRequest, NextResponse } from "next/server";
import {
  checkAndRecordSessionTurn,
  checkRateLimit,
  computeCartHash,
  getClientIp,
  issueConfirmationToken,
} from "@/lib/mascot/guards";
import {
  GeminiChatError,
  runMascotChatTurn,
} from "@/lib/mascot/geminiClient";
import { getLiveMenuContext } from "@/lib/mascot/menuContext";
import {
  enforceConversationalRules,
  isPaymentQuestion,
  PAYMENT_HONESTY_REPLY,
} from "@/lib/mascot/responseValidator";
import { MascotChatRequestSchema } from "@/lib/mascot/schemas";
import {
  evaluateStateTransition,
  getSessionMachineState,
  setSessionMachineState,
} from "@/lib/mascot/stateMachine";
import { detectPromptInjection, logMascotTelemetry } from "@/lib/mascot/toolValidator";
import { logMascotEvent } from "@/lib/mascot/telemetry";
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
  const cartItemCount = chatRequest.cartSnapshot.reduce(
    (sum, item) => sum + item.quantity,
    0
  );
  const cartTotal = Math.round(
    chatRequest.cartSnapshot.reduce((sum, item) => sum + item.totalPrice, 0) * 100
  ) / 100;

  // 3. Session Turn Limit (max 25 turns per sessionId)
  const sessionStatus = checkAndRecordSessionTurn(chatRequest.sessionId);
  if (!sessionStatus.allowed) {
    const latencyMs = Date.now() - startedAt;
    logMascotEvent({
      eventType: "chat_turn",
      sessionId: chatRequest.sessionId,
      turnNumber: sessionStatus.turnsUsed,
      errorCode: "SESSION_LIMIT_REACHED",
      cartItemCount,
      cartTotal,
      latencyMs: { chatMs: latencyMs, totalMs: latencyMs },
    });
    return NextResponse.json(
      {
        errorCode: "SESSION_LIMIT_REACHED",
        message:
          "इस सेशन की सीमा पूरी हो गई है। कृपया चेकआउट बटन दबाएं या नया सेशन शुरू करें।",
        latencyMs,
      },
      { status: 429 }
    );
  }

  // 4. Short-circuit empty/garbled transcript without wasting a Gemini call
  const meaningful = chatRequest.transcript.replace(/[\s\p{P}]+/gu, "");
  if (!meaningful) {
    const latencyMs = Date.now() - startedAt;
    const emptyResponse: MascotChatResponse = {
      replyTextHindi:
        "माफ़ कीजिए, शोर की वजह से ठीक से सुनाई नहीं दिया। दोबारा बोलिए या नीचे बटन दबाएं।",
      displayText:
        "माफ़ कीजिए, ठीक से सुनाई नहीं दिया — दोबारा बोलिए या नीचे बटन दबाएं।",
      mood: "confused",
      toolCalls: [],
      quickChips: NOISY_FALLBACK_CHIPS,
      needsConfirmation: false,
      latencyMs,
    };
    logMascotEvent({
      eventType: "chat_turn",
      sessionId: chatRequest.sessionId,
      turnNumber: sessionStatus.turnsUsed,
      transcript: chatRequest.transcript,
      toolCalls: [],
      mood: emptyResponse.mood,
      emptyTranscript: true,
      cartItemCount,
      cartTotal,
      latencyMs: { chatMs: latencyMs, totalMs: latencyMs },
    });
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
    logMascotEvent({
      eventType: "chat_turn",
      sessionId: chatRequest.sessionId,
      turnNumber: sessionStatus.turnsUsed,
      transcript: chatRequest.transcript,
      toolCalls: [],
      validationErrors: ["PROMPT_INJECTION_DETECTED"],
      mood: refusal.mood,
      cartItemCount,
      cartTotal,
      latencyMs: { chatMs: latencyMs, totalMs: latencyMs },
    });
    return NextResponse.json(refusal, { status: 200 });
  }

  // 4c. Rule 6 — Payment Honesty short-circuit (0 LLM tokens, verbatim reply)
  if (isPaymentQuestion(chatRequest.transcript)) {
    const latencyMs = Date.now() - startedAt;
    const paymentResponse: MascotChatResponse = {
      replyTextHindi: PAYMENT_HONESTY_REPLY,
      displayText: PAYMENT_HONESTY_REPLY,
      mood: "speaking",
      toolCalls: [],
      quickChips:
        chatRequest.cartSnapshot.length > 0
          ? [
              { id: "pay-confirm", label: "✅ Order Summary", value: "Order summary dikhao" },
              { id: "pay-dinein", label: "🍽️ Dine-In", value: "Dine-In kar do" },
              { id: "pay-pickup", label: "🥡 Self Pickup", value: "Self Pickup kar do" },
            ]
          : NOISY_FALLBACK_CHIPS,
      needsConfirmation: false,
      latencyMs,
    };
    logMascotEvent({
      eventType: "chat_turn",
      sessionId: chatRequest.sessionId,
      turnNumber: sessionStatus.turnsUsed,
      transcript: chatRequest.transcript,
      toolCalls: [],
      mood: paymentResponse.mood,
      cartItemCount,
      cartTotal,
      latencyMs: { chatMs: latencyMs, totalMs: latencyMs },
    });
    return NextResponse.json(paymentResponse, {
      status: 200,
      headers: { "X-Mascot-Rules-Applied": "rule6_payment_honesty" },
    });
  }

  // 5. Load live menu context + enforce server-side Conversation State Machine + Rules 1-7
  try {
    const menuContext = await getLiveMenuContext();
    const machineRecord = getSessionMachineState(chatRequest.sessionId);

    // Server state wins if an edit loop reset hasSeenSummary = false
    const effectiveRequest = {
      ...chatRequest,
      customerContext: {
        ...chatRequest.customerContext,
        hasSeenSummary:
          machineRecord.hasSeenSummary &&
          chatRequest.customerContext.hasSeenSummary,
      },
    };

    const rawResponse = await runMascotChatTurn({
      request: effectiveRequest,
      menuContext,
      currentState: machineRecord.state,
    });

    const transition = evaluateStateTransition({
      previousState: machineRecord.state,
      previousHasSeenSummary: machineRecord.hasSeenSummary,
      activeItemId: machineRecord.activeItemId,
      pendingAddOnNames: machineRecord.pendingAddOnNames,
      preferredPayment: machineRecord.preferredPayment,
      request: effectiveRequest,
      response: rawResponse,
      menuContext,
    });

    const ruleResult = enforceConversationalRules({
      request: effectiveRequest,
      response: transition.response,
      menuContext,
    });

    setSessionMachineState(chatRequest.sessionId, {
      state: transition.nextState,
      hasSeenSummary: transition.hasSeenSummary,
      activeItemId: transition.activeItemId,
      activeItemName: transition.activeItemName,
      pendingAddOnNames: transition.pendingAddOnNames,
      preferredPayment: transition.preferredPayment,
    });

    const issuedToken =
      transition.nextState === "FINAL_SUMMARY"
        ? issueConfirmationToken(
            chatRequest.sessionId,
            computeCartHash(chatRequest.cartSnapshot)
          )
        : undefined;

    const totalChatMs = Date.now() - startedAt;
    logMascotEvent({
      eventType: "chat_turn",
      sessionId: chatRequest.sessionId,
      turnNumber: sessionStatus.turnsUsed,
      stateBefore: transition.previousState,
      stateAfter: transition.nextState,
      transcript: chatRequest.transcript,
      toolCalls: ruleResult.response.toolCalls,
      validationErrors: ruleResult.rulesApplied,
      mood: ruleResult.response.mood,
      cartItemCount,
      cartTotal,
      latencyMs: { chatMs: totalChatMs, totalMs: totalChatMs },
    });

    return NextResponse.json(ruleResult.response, {
      status: 200,
      headers: {
        "X-Mascot-State": transition.nextState,
        "X-Mascot-Prev-State": transition.previousState,
        "X-Mascot-Has-Seen-Summary": String(transition.hasSeenSummary),
        ...(issuedToken ? { "X-Mascot-Confirmation-Token": issuedToken } : {}),
        ...(transition.preferredPayment
          ? { "X-Mascot-Payment-Method": transition.preferredPayment }
          : {}),
        ...(ruleResult.rulesApplied.length > 0
          ? { "X-Mascot-Rules-Applied": ruleResult.rulesApplied.join(",") }
          : {}),
      },
    });
  } catch (error) {
    if (error instanceof GeminiChatError) {
      const latencyMs = Date.now() - startedAt;
      logMascotEvent({
        eventType: "chat_turn",
        sessionId: chatRequest.sessionId,
        turnNumber: sessionStatus.turnsUsed,
        errorCode: error.errorCode,
        cartItemCount,
        cartTotal,
        latencyMs: { chatMs: latencyMs, totalMs: latencyMs },
      });
      console.error(
        `[Mascot Chat] ${error.errorCode} (${error.httpStatus}): ${error.message}`
      );
      return NextResponse.json(
        {
          errorCode: error.errorCode,
          message: error.message,
          latencyMs,
        },
        { status: error.httpStatus }
      );
    }

    const latencyMs = Date.now() - startedAt;
    logMascotEvent({
      eventType: "chat_turn",
      sessionId: chatRequest.sessionId,
      turnNumber: sessionStatus.turnsUsed,
      errorCode: "NETWORK_ERROR",
      cartItemCount,
      cartTotal,
      latencyMs: { chatMs: latencyMs, totalMs: latencyMs },
    });
    console.error(
      "[Mascot Chat] Unexpected error:",
      error instanceof Error ? error.message : "Unknown error"
    );
    return NextResponse.json(
      {
        errorCode: "NETWORK_ERROR",
        message: "Unable to process chat turn right now.",
        latencyMs,
      },
      { status: 500 }
    );
  }
}
