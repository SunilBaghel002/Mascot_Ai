import { NextRequest, NextResponse } from "next/server";
import {
  checkAndRecordSessionTurn,
  checkRateLimit,
  getClientIp,
  IDLE_TIMEOUT_SEC,
  isEffectiveDryRun,
  recordSessionEnglishTurn,
  resolveRouteRateLimit,
} from "@/lib/mascot/guards";
import {
  GeminiChatError,
  runMascotChatTurn,
} from "@/lib/mascot/geminiClient";
import { sanitizeSavedName } from "@/lib/mascot/greetingCache";
import { tryDeterministicFastPath } from "@/lib/mascot/fastPath";
import { getLiveMenuContext } from "@/lib/mascot/menuContext";
import {
  ABUSIVE_BOUNDARY_REPLY,
  enforceConversationalRules,
  isAbusiveUtterance,
  isOffTopicQuestion,
  isPaymentQuestion,
  isPureEnglishUtterance,
  OFF_TOPIC_REDIRECT_REPLY,
  PAYMENT_HONESTY_REPLY,
} from "@/lib/mascot/responseValidator";
import { buildProposalFromMenuItem } from "@/lib/mascot/cartPlan";
import { cartPlanTurn } from "@/lib/mascot/cartPlanTurn";
import { checkoutTurn } from "@/lib/mascot/checkout";
import { isExtraRemoval } from "@/lib/mascot/extraIntent";
import {
  addonNoun,
  classifyAddonScope,
  isAmbiguousRemovalPronoun,
  isExplicitWholeItemRemoval,
} from "@/lib/mascot/semanticIntent";
import { referencedItems, resolveReference } from "@/lib/mascot/references";
import { MascotChatRequestSchema } from "@/lib/mascot/schemas";
import {
  evaluateStateTransition,
  getSessionMachineState,
  setSessionMachineState,
} from "@/lib/mascot/stateMachine";
import {
  buildOfflineFallbackPayload,
  isNoisyOrEmptyTranscript,
} from "@/lib/mascot/sarvamClient";
import { detectPromptInjection, logMascotTelemetry } from "@/lib/mascot/toolValidator";
import { logMascotEvent } from "@/lib/mascot/telemetry";
import type { MascotChatResponse } from "@/types/mascot";

export const dynamic = "force-dynamic";

const NOISY_FALLBACK_REPLY_HINDI =
  "माफ़ कीजिए, शोर की वजह से ठीक से सुनाई नहीं दिया — दोबारा बोलिए या नीचे बटन दबाएं।";

const NOISY_FALLBACK_CHIPS = [
  { id: "chip-pizza", label: "Pizza Dikhao", value: "Pizza dikhao" },
  { id: "chip-burger", label: "Burger Dikhao", value: "Burger dikhao" },
  { id: "chip-drinks", label: "Drinks Dikhao", value: "Cold drinks dikhao" },
  { id: "chip-checkout", label: "Checkout", value: "Bas itna hi, checkout kar do" },
];

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const ip = getClientIp(request.headers);

  // 1. IP Rate Limit
  const rateLimit = checkRateLimit(ip, {
    bucket: "mascot-chat",
    windowMs: 60_000,
    maxRequests: resolveRouteRateLimit("mascot-chat", 30),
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
  if (chatRequest.journey && !/^mascot-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(chatRequest.sessionId)) {
    return NextResponse.json({ errorCode: "VALIDATION_FAILED", message: "Invalid conversation." }, { status: 400 });
  }
  const effectiveDryRun = isEffectiveDryRun(request.headers);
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
          "इस सेशन की सीमा पूरी हो गई है। कृपया चेकआउट बटन दबाकर अपना ऑर्डर पूरा करें।",
        mood: "error_offline",
        idleTimeoutSec: IDLE_TIMEOUT_SEC,
        quickChips: [
          { id: "sl-checkout", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
          { id: "sl-menu", label: "Menu Dekhein", value: "Menu dikhao" },
        ],
        latencyMs,
      },
      {
        status: 429,
        headers: {
          "X-Mascot-Idle-Timeout-Sec": String(IDLE_TIMEOUT_SEC),
          "X-Mascot-Turns-Remaining": "0",
        },
      }
    );
  }

  // 4. Short-circuit empty/garbled/noise transcript without wasting a Gemini call
  if (isNoisyOrEmptyTranscript(chatRequest.transcript)) {
    const latencyMs = Date.now() - startedAt;
    const emptyResponse: MascotChatResponse = {
      replyTextHindi: NOISY_FALLBACK_REPLY_HINDI,
      displayText: NOISY_FALLBACK_REPLY_HINDI,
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

  // 4a-1. Abusive / profane input short-circuit (0 LLM tokens, masked telemetry, cart untouched)
  if (isAbusiveUtterance(chatRequest.transcript)) {
    const latencyMs = Date.now() - startedAt;
    const abuseResponse: MascotChatResponse = {
      replyTextHindi: ABUSIVE_BOUNDARY_REPLY,
      displayText: ABUSIVE_BOUNDARY_REPLY,
      mood: "speaking",
      toolCalls: [],
      quickChips: NOISY_FALLBACK_CHIPS.slice(0, 3),
      needsConfirmation: false,
      latencyMs,
    };
    logMascotEvent({
      eventType: "chat_turn",
      sessionId: chatRequest.sessionId,
      turnNumber: sessionStatus.turnsUsed,
      transcript: "[ABUSIVE_MASKED]",
      toolCalls: [],
      validationErrors: ["ABUSIVE_INPUT_BLOCKED"],
      mood: abuseResponse.mood,
      cartItemCount,
      cartTotal,
      latencyMs: { chatMs: latencyMs, totalMs: latencyMs },
    });
    return NextResponse.json(abuseResponse, {
      status: 200,
      headers: { "X-Mascot-Rules-Applied": "edge15_abusive_boundary" },
    });
  }

  // 4a-2. Off-topic short-circuit (0 LLM tokens, warm 1-sentence redirect back to food)
  if (isOffTopicQuestion(chatRequest.transcript)) {
    const latencyMs = Date.now() - startedAt;
    const offTopicResponse: MascotChatResponse = {
      replyTextHindi: OFF_TOPIC_REDIRECT_REPLY,
      displayText: OFF_TOPIC_REDIRECT_REPLY,
      mood: "speaking",
      toolCalls: [],
      quickChips: NOISY_FALLBACK_CHIPS.slice(0, 3),
      needsConfirmation: false,
      latencyMs,
    };
    logMascotEvent({
      eventType: "chat_turn",
      sessionId: chatRequest.sessionId,
      turnNumber: sessionStatus.turnsUsed,
      transcript: chatRequest.transcript,
      toolCalls: [],
      validationErrors: ["OFF_TOPIC_REDIRECTED"],
      mood: offTopicResponse.mood,
      cartItemCount,
      cartTotal,
      latencyMs: { chatMs: latencyMs, totalMs: latencyMs },
    });
    return NextResponse.json(offTopicResponse, {
      status: 200,
      headers: { "X-Mascot-Rules-Applied": "edge15_off_topic_redirect" },
    });
  }

  // Track consecutive pure-English turns for 2-turn language adaptation rule
  const consecutiveEnglishTurns = recordSessionEnglishTurn(
    chatRequest.sessionId,
    isPureEnglishUtterance(chatRequest.transcript)
  );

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
    const machineRecord = getSessionMachineState(chatRequest.sessionId);
    const plan = await cartPlanTurn(chatRequest, machineRecord, effectiveDryRun, startedAt);
    if (plan) return plan;
    const checkout = await checkoutTurn(chatRequest, machineRecord, effectiveDryRun, startedAt);
    if (checkout) return checkout;
    const menuContext = await getLiveMenuContext();
    const journey = chatRequest.journey;
    const contextual = resolveReference(chatRequest, menuContext);
    if (contextual && !contextual.toolCalls.length) {
      setSessionMachineState(chatRequest.sessionId, { state: "BROWSING", hasSeenSummary: false });
      return NextResponse.json(contextual, { headers: {
        "X-Mascot-State": "BROWSING", "X-Mascot-Route-Path": "reference", "X-Mascot-Dry-Run": String(effectiveDryRun),
      } });
    }

    // Server state wins if an edit loop reset hasSeenSummary = false; sanitize savedName strictly
    const safeSavedName = sanitizeSavedName(chatRequest.customerContext.savedName);
    const effectiveRequest = {
      ...chatRequest,
      customerContext: {
        ...chatRequest.customerContext,
        savedName: safeSavedName,
        hasSeenSummary:
          machineRecord.hasSeenSummary &&
          chatRequest.customerContext.hasSeenSummary,
      },
    };

    // 5a. Deterministic <50ms fast-path for pure unambiguous button taps / navigation
    const fastPathHit = tryDeterministicFastPath({
      transcript: effectiveRequest.transcript,
      cartSnapshot: effectiveRequest.cartSnapshot,
      customerContext: effectiveRequest.customerContext,
      previousState: machineRecord.state,
      historyLength: effectiveRequest.history.length,
      liveMenu: menuContext,
      startedAt,
    });
    if (fastPathHit) {
      setSessionMachineState(chatRequest.sessionId, {
        state: fastPathHit.nextState,
        hasSeenSummary: fastPathHit.hasSeenSummary,
        activeItemId: undefined,
        activeItemName: undefined,
        pendingAddOnNames: undefined,
        preferredPayment: machineRecord.preferredPayment,
      });
      const fpLatency = Date.now() - startedAt;
      logMascotEvent({
        eventType: "chat_turn",
        sessionId: chatRequest.sessionId,
        turnNumber: sessionStatus.turnsUsed,
        stateBefore: machineRecord.state,
        stateAfter: fastPathHit.nextState,
        transcript: chatRequest.transcript,
        toolCalls: fastPathHit.response.toolCalls,
        validationErrors: [`fast_path_${fastPathHit.intent}`],
        mood: fastPathHit.response.mood,
        cartItemCount,
        cartTotal,
        dryRun: effectiveDryRun,
        latencyMs: { chatMs: fpLatency, totalMs: fpLatency },
      });
      return NextResponse.json(
        { ...fastPathHit.response, latencyMs: fpLatency,
          references: referencedItems(fastPathHit.response, menuContext) },
        {
          status: 200,
          headers: {
            "X-Mascot-State": fastPathHit.nextState,
            "X-Mascot-Route-Path": "fast_path",
            "X-Mascot-Prev-State": machineRecord.state,
            "X-Mascot-Has-Seen-Summary": String(fastPathHit.hasSeenSummary),
            "X-Mascot-Fast-Path": "true",
            "X-Mascot-Fast-Path-Intent": fastPathHit.intent,
            "X-Mascot-Idle-Timeout-Sec": String(IDLE_TIMEOUT_SEC),
            "X-Mascot-Turns-Remaining": String(sessionStatus.turnsRemaining),
            "X-Mascot-Dry-Run": String(effectiveDryRun),
            ...(fastPathHit.requestCustomerModal
              ? {
                  "X-Mascot-Request-Customer-Modal": "true",
                  "X-Mascot-Customer-Fields": (
                    fastPathHit.customerModalFields ?? ["name", "phone"]
                  ).join(","),
                }
              : {}),
            ...(machineRecord.preferredPayment
              ? { "X-Mascot-Payment-Method": machineRecord.preferredPayment }
              : {}),
          },
        }
      );
    }

    const rawResponse = contextual ?? await runMascotChatTurn({
      request: effectiveRequest,
      menuContext,
      currentState: machineRecord.state,
      consecutiveEnglishTurns,
    });

    // A split model swap could remove the source before the destination is valid.
    if (journey && rawResponse.toolCalls.some(t => t.name === "removeFromCart" ||
      (t.name === "updateCartItem" && t.args.quantity === 0)) &&
      rawResponse.toolCalls.some(t => t.name === "addToCart" || t.name === "openItemOptions")) {
      const message = "Which cart line and replacement pizza should I use? Your cart is unchanged.";
      setSessionMachineState(chatRequest.sessionId, { state: "BROWSING", hasSeenSummary: false });
      return NextResponse.json({ displayText: message, replyTextHindi: message, mood: "speaking",
        toolCalls: [], quickChips: [], needsConfirmation: false, pending: "other",
        latencyMs: Date.now() - startedAt }, { headers: { "X-Mascot-State": "BROWSING", "X-Mascot-Route-Path": "split_swap_blocked" } });
    }

    const transition = evaluateStateTransition({
      previousState: machineRecord.state,
      previousHasSeenSummary: machineRecord.hasSeenSummary,
      activeItemId: machineRecord.activeItemId ?? journey?.activeItemId,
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
      consecutiveEnglishTurns,
    });

    // Crisp English prompt when user is in English mode and customer modal is opening
    if (
      transition.requestCustomerModal &&
      ruleResult.englishModeActive &&
      transition.customerModalFields?.includes("phone")
    ) {
      const englishModalPrompt = transition.customerModalFields.includes("gps")
        ? "Please enter your phone number and location — you can type or speak!"
        : "Please enter your number — you can type it or speak it!";
      ruleResult.response.replyTextHindi = englishModalPrompt;
      ruleResult.response.displayText = englishModalPrompt;
    }

    const result = ruleResult.response;
    result.references = referencedItems(result, menuContext);
    const added = result.toolCalls.some(t => t.name === "addToCart");
    const cartEdited = added || result.toolCalls.some(t => t.name === "removeFromCart" || t.name === "updateCartItem");
    if (added && transition.nextState === "CART_UPDATED" && !result.toolCalls.some(t => t.name === "openItemOptions")) {
      const message = result.displayText.replace(/[^.!।?]*(?:checkout|check out|चेकआउट)[^.!।?]*\?$/i, "").trim();
      if (!message.endsWith("?")) {
        result.replyTextHindi = result.displayText = message + " Would you like to check out?";
        result.pending = "checkout";
      }
    }
    // A model may suggest a review but never acknowledge a transaction.
    if (!cartEdited && transition.nextState === "FINAL_SUMMARY" && journey && result.toolCalls.some(t =>
      t.name === "showOrderSummary" || t.name === "requestOrderConfirmation")) {
      const info = result.toolCalls.filter(t => t.name === "setCustomerInfo" || t.name === "setOrderType");
      const customerContext = { ...chatRequest.customerContext };
      for (const tool of info) Object.assign(customerContext, tool.args);
      const review = await checkoutTurn({ ...chatRequest, customerContext }, machineRecord, effectiveDryRun, startedAt, true);
      if (review) return NextResponse.json({ ...await review.json(), toolCalls: info }, {
        headers: review.headers, status: review.status,
      });
    }
    if (result.mood === "order_confirmed" ||
      /(?:order.{0,35}(?:placed|confirmed|submitted|successful|sent to)|(?:placed|confirmed|submitted) (?:your |the )?order|ऑर्डर.{0,35}(?:हो गया|कर दिया|भेज दिया)|order (?:id|number)\b)/i.test(result.displayText)) {
      result.mood = "speaking";
      result.pending = "other";
      result.replyTextHindi = result.displayText = "Use ‘What did I order?’ to check the last order or ‘Show my cart’ to review your cart.";
    }
    // Never allow a free-form model reply to claim add-ons were removed/doubled without a real cart edit.
    if (
      !cartEdited &&
      /(?:(?:all|your|the)\s+)?(?:add[\s-]*ons?|toppings?|extras?)\s+(?:have\s+been|are|were|successfully)\s+(?:removed|deleted|cleared|doubled|updated)|(?:removed|deleted|doubled)\s+(?:all|your|the)\s+(?:add[\s-]*ons?|toppings?|extras?)|(?:सारे|सभी).{0,15}(?:ऐड|एड)[\s-]*ऑन.{0,20}(?:हटा|दोगुन|डबल)\s*(?:दिए|कर\s*दिए)/i.test(
        result.displayText
      )
    ) {
      const hasExtras = chatRequest.cartSnapshot.some((line) => line.addOns.length > 0);
      const honest = hasExtras
        ? "No add-ons were changed yet. Say 'remove all add-ons' or 'double all add-ons' to update your cart."
        : "Your cart currently has no add-ons.";
      result.mood = "speaking";
      result.pending = "other";
      result.replyTextHindi = result.displayText = honest;
    }

    // Safety gate: never let a generic LLM commit a base-only item when the user requested add-ons!
    let routePath = "llm_generic";
    // Destructive guard: never let a generic LLM delete a whole pizza when the request is
    // add-on focused, an ambiguous pronoun, or an unresolved add-on removal!
    if (
      journey &&
      result.toolCalls.some(
        (t) => t.name === "removeFromCart" || (t.name === "updateCartItem" && t.args.quantity === 0),
      ) &&
      !isExplicitWholeItemRemoval(chatRequest.transcript) &&
      (journey.focus?.targetKind === "addons" ||
        isAmbiguousRemovalPronoun(chatRequest.transcript) ||
        isExtraRemoval(chatRequest.transcript, chatRequest.cartSnapshot))
    ) {
      result.toolCalls = [];
      result.pending = "other";
      result.needsConfirmation = false;
      result.mood = "speaking";
      result.replyTextHindi = result.displayText = "Do you mean the add-ons or the whole pizza?";
      routePath = "destructive_guard_blocked";
    }
    const userAddonScope = classifyAddonScope(chatRequest.transcript.toLowerCase());
    const userRequestedAddons =
      addonNoun.test(chatRequest.transcript) ||
      userAddonScope.scope === "all_compatible" ||
      userAddonScope.scope === "highest_priced";
    if (journey && userRequestedAddons) {
      const bareAdd = result.toolCalls.find((t) => {
        if (t.name !== "addToCart" || (t.args.addOns?.length ?? 0) > 0) return false;
        const dbItem = menuContext.items.find((i) => i.id === t.args.menuItemId);
        return Boolean(dbItem && dbItem.addOns.length > 0);
      });
      if (bareAdd && bareAdd.name === "addToCart") {
        result.toolCalls = [];
        result.pending = "other";
        result.needsConfirmation = false;
        result.mood = "speaking";
        const proposal = buildProposalFromMenuItem({
          sessionId: chatRequest.sessionId,
          cartId: journey.cartId,
          cart: chatRequest.cartSnapshot,
          menu: menuContext,
          menuItemId: bareAdd.args.menuItemId,
          variantId: bareAdd.args.variantId,
          transcript: chatRequest.transcript,
        });
        if (proposal) result.plan = proposal;
        result.replyTextHindi = result.displayText =
          "Please confirm which add-ons to include with this item before I add it to your cart.";
        routePath = "llm_blocked_incomplete_addon";
      }
    }
    // Persist a structured proposal whenever a generic LLM recommendation asks "Add it to your cart?"
    if (
      journey &&
      !result.plan &&
      !cartEdited &&
      result.references?.length === 1 &&
      /(?:कार्ट में (?:ऐड|जोड़)|add (?:it|this) to (?:your |the )?cart|क्या मैं इसे)/iu.test(
        result.displayText
      )
    ) {
      const recItem = menuContext.items.find((i) => i.id === result.references![0]);
      const matchedVariant = recItem?.variants.find((v) =>
        new RegExp(`\\b${v.name}\\b|${v.name === "Large" ? "लार्ज" : v.name === "Medium" ? "मीडियम" : v.name === "Small" ? "स्मॉल" : v.name}`, "iu").test(
          result.displayText
        )
      );
      if (recItem) {
        const proposal = buildProposalFromMenuItem({
          sessionId: chatRequest.sessionId,
          cartId: journey.cartId,
          cart: chatRequest.cartSnapshot,
          menu: menuContext,
          menuItemId: recItem.id,
          variantId: matchedVariant?.id,
          transcript: chatRequest.transcript,
        });
        if (proposal) {
          result.plan = proposal;
          routePath = "llm_with_proposal";
        }
      }
    }

    setSessionMachineState(chatRequest.sessionId, {
      state: transition.nextState,
      pendingCheckout: result.pending === "checkout",
      hasSeenSummary: transition.hasSeenSummary,
      activeItemId: transition.activeItemId,
      activeItemName: transition.activeItemName,
      pendingAddOnNames: transition.pendingAddOnNames,
      preferredPayment: transition.preferredPayment,
    });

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
      dryRun: effectiveDryRun,
      latencyMs: { chatMs: totalChatMs, totalMs: totalChatMs },
    });

    const summaryWasReset =
      machineRecord.hasSeenSummary === true && transition.hasSeenSummary === false;

    const validationErrorHeader =
      transition.blockReason &&
      (transition.blockReason.startsWith("PHONE_INVALID_") ||
        transition.blockReason === "DELIVERY_GPS_MISSING" ||
        transition.blockReason === "DELIVERY_ADDRESS_MISSING")
        ? transition.blockReason
        : undefined;

    return NextResponse.json(ruleResult.response, {
      status: 200,
      headers: {
        "X-Mascot-State": transition.nextState,
        "X-Mascot-Route-Path": routePath,
        "X-Mascot-Prev-State": transition.previousState,
        "X-Mascot-Has-Seen-Summary": String(transition.hasSeenSummary),
        "X-Mascot-Idle-Timeout-Sec": String(IDLE_TIMEOUT_SEC),
        "X-Mascot-Inactivity-Paused": String(sessionStatus.inactivityPaused),
        "X-Mascot-Turns-Remaining": String(sessionStatus.turnsRemaining),
        "X-Mascot-English-Turns": String(consecutiveEnglishTurns),
        "X-Mascot-Language-Mode": ruleResult.englishModeActive ? "english" : "hindi",
        "X-Mascot-Dry-Run": String(effectiveDryRun),
        ...(summaryWasReset ? { "X-Mascot-Summary-Reset": "true" } : {}),
        ...(validationErrorHeader
          ? { "X-Mascot-Validation-Error": validationErrorHeader }
          : {}),
        ...(transition.requestCustomerModal
          ? {
              "X-Mascot-Request-Customer-Modal": "true",
              "X-Mascot-Customer-Fields": (
                transition.customerModalFields ?? ["name", "phone"]
              ).join(","),
            }
          : {}),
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
        buildOfflineFallbackPayload(error.errorCode, latencyMs, error.message),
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
      buildOfflineFallbackPayload(
        "NETWORK_ERROR",
        latencyMs,
        "Unable to process chat turn right now."
      ),
      { status: 500 }
    );
  }
}
