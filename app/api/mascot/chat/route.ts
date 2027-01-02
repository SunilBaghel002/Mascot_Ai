import { NextRequest, NextResponse } from "next/server";
import {
  checkAndRecordSessionTurn,
  checkRateLimit,
  computeCartHash,
  consumeConfirmationToken,
  generateDryRunOrderNumber,
  getClientIp,
  IDLE_TIMEOUT_SEC,
  isEffectiveDryRun,
  isSessionOrderCancelled,
  issueConfirmationToken,
  markSessionOrderCancelled,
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
import { isNaturalOrderConfirmation } from "@/lib/mascot/normalizer";
import { applyPart1PostProcessing, setPart1SessionMemory } from "@/lib/mascot/part1Processor";
import { catchDroppedMultiItems, findBestMenuItemForName } from "@/lib/mascot/multiItemCatcher";
import { applyPart2PostProcessing } from "@/lib/mascot/part2Processor";
import {
  CLEAR_CART_CHIPS,
  CLEAR_CART_REPLY_HINDI,
  DECLINE_CONFIRMATION_REPLY_HINDI,
  extractKeepOnlyOrderText,
  isClearCartCommand,
  isDeclineConfirmation,
  POST_CANCEL_CONFIRM_BLOCK_REPLY_HINDI,
} from "@/lib/mascot/clearAndCheckout";
import {
  assertNoSilentSubstitution,
  ensureBroadCategoryShowsAllOptions,
} from "@/lib/mascot/substitutionGuard";
import { buildMultiCategoryPickers } from "@/lib/mascot/categoryPickers";
import {
  buildActiveQueuePromptHindi,
  buildQueueQuickChips,
  buildToppingSuggestionPrompt,
  createCustomizationQueueItem,
  normalizeQueueActivePointer,
  updateQueueItemSelection,
} from "@/lib/mascot/customizationQueue";
import {
  createInitialCheckoutFlow,
  enforceHardCheckoutGate,
  evaluateDeterministicCheckout,
  exitCheckoutMode,
  hydrateCheckoutFlow,
  isCloseCartIntent,
  isViewCartIntent,
  resetSessionCheckoutFlow,
  setSessionCheckoutFlow,
} from "@/lib/mascot/checkoutFlow";
import {
  createEmptyWorkingMemory,
  hydrateWorkingMemory,
  setSessionWorkingMemory,
} from "@/lib/mascot/workingMemory";
import {
  invalidateSessionConfirmationTokens,
} from "@/lib/mascot/guards";
import { INDIAN_MOBILE_REGEX } from "@/lib/mascot/schemas";
import {
  ABUSIVE_BOUNDARY_REPLY,
  compressSpokenReply,
  enforceConversationalRules,
  enforceVisualVoiceTruth,
  isAbusiveUtterance,
  isOffTopicQuestion,
  isPaymentQuestion,
  isPureEnglishUtterance,
  OFF_TOPIC_REDIRECT_REPLY,
  PAYMENT_HONESTY_REPLY,
} from "@/lib/mascot/responseValidator";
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
    const menuContext = await getLiveMenuContext();
    const machineRecord = getSessionMachineState(chatRequest.sessionId);
    const activeWorkingMemory = hydrateWorkingMemory(
      chatRequest.sessionId,
      chatRequest.workingMemory
    );
    const activeCheckoutFlow = hydrateCheckoutFlow(
      chatRequest.sessionId,
      chatRequest.checkoutFlow
    );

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

    // 4d. FIX 4: Deterministic High-Priority `clearCart` Interceptor
    // Runs BEFORE Gemini, customizationQueue & multiItemCatcher so zombie queue cards can NEVER hijack it!
    if (isClearCartCommand(chatRequest.transcript)) {
      const clearLatency = Date.now() - startedAt;
      setPart1SessionMemory(chatRequest.sessionId, { customizationQueue: [], lastRecommendation: null });
      setSessionWorkingMemory(chatRequest.sessionId, createEmptyWorkingMemory());
      const freshCheckout = resetSessionCheckoutFlow(chatRequest.sessionId);
      invalidateSessionConfirmationTokens(chatRequest.sessionId);
      markSessionOrderCancelled(chatRequest.sessionId, true);
      setSessionMachineState(chatRequest.sessionId, {
        state: "BROWSING",
        hasSeenSummary: false,
        activeItemId: undefined,
        activeItemName: undefined,
        pendingAddOnNames: undefined,
        preferredPayment: undefined,
      });
      const clearRes: MascotChatResponse = {
        replyTextHindi: CLEAR_CART_REPLY_HINDI,
        displayText: CLEAR_CART_REPLY_HINDI,
        mood: "speaking",
        state: "BROWSING",
        toolCalls: [{ name: "clearCart", args: { reason: "user_requested_clear" } }],
        quickChips: CLEAR_CART_CHIPS,
        needsConfirmation: false,
        customizationQueue: [],
        workingMemory: createEmptyWorkingMemory(),
        checkoutFlow: freshCheckout,
        reconciledCart: { items: [], itemCount: 0, subtotal: 0 },
        latencyMs: clearLatency,
      };
      return NextResponse.json(clearRes, {
        status: 200,
        headers: {
          "X-Mascot-State": "BROWSING",
          "X-Mascot-Has-Seen-Summary": "false",
          "X-Mascot-Fast-Path": "true",
          "X-Mascot-Fast-Path-Intent": "clear_cart",
          "X-Mascot-Rules-Applied": "fix4_clear_cart_full_reset",
          "X-Mascot-Dry-Run": String(effectiveDryRun),
        },
      });
    }

    // 4e. FIX 4b: "Keep Only X / Wipe Everything Else" Interceptor
    const keepOnlyText = extractKeepOnlyOrderText(chatRequest.transcript);
    if (keepOnlyText) {
      const keepItem = findBestMenuItemForName(keepOnlyText, menuContext);
      if (keepItem) {
        const keepLatency = Date.now() - startedAt;
        invalidateSessionConfirmationTokens(chatRequest.sessionId);
        const freshMem = createEmptyWorkingMemory();
        setSessionWorkingMemory(chatRequest.sessionId, freshMem);
        const freshCheckout = resetSessionCheckoutFlow(chatRequest.sessionId);
        if (keepItem.requiresCustomization) {
          const card = createCustomizationQueueItem(keepItem, { itemQuantity: 1 });
          const nextQueue = normalizeQueueActivePointer([card]).queue;
          setPart1SessionMemory(chatRequest.sessionId, { customizationQueue: nextQueue, lastRecommendation: null });
          setSessionMachineState(chatRequest.sessionId, {
            state: "ITEM_CUSTOMIZATION",
            hasSeenSummary: false,
            activeItemId: keepItem.id,
            activeItemName: keepItem.name,
            pendingAddOnNames: undefined,
            preferredPayment: machineRecord.preferredPayment,
          });
          const qPrompt = buildActiveQueuePromptHindi(nextQueue) ?? `${keepItem.name} के साइज़ स्क्रीन पर दिख रहे हैं।`;
          const reply = `जी, पुरानी कार्ट खाली कर दी है! अब ${qPrompt}`;
          return NextResponse.json(
            {
              replyTextHindi: reply,
              displayText: reply,
              mood: "speaking",
              toolCalls: [{ name: "clearCart", args: { reason: "keep_only_replace" } }],
              quickChips: card.availableVariants.slice(0, 4).map((v) => ({
                id: `ko-v-${v.id}`,
                label: v.name,
                value: `${v.name} size`,
              })),
              needsConfirmation: false,
              customizationQueue: nextQueue,
              workingMemory: freshMem,
              checkoutFlow: freshCheckout,
              reconciledCart: { items: [], itemCount: 0, subtotal: 0 },
              latencyMs: keepLatency,
            } satisfies MascotChatResponse,
            {
              status: 200,
              headers: {
                "X-Mascot-State": "ITEM_CUSTOMIZATION",
                "X-Mascot-Has-Seen-Summary": "false",
                "X-Mascot-Rules-Applied": "fix4_keep_only_queued",
                "X-Mascot-Dry-Run": String(effectiveDryRun),
              },
            }
          );
        }
        setPart1SessionMemory(chatRequest.sessionId, { customizationQueue: [], lastRecommendation: null });
        setSessionMachineState(chatRequest.sessionId, {
          state: "CART_UPDATED",
          hasSeenSummary: false,
          activeItemId: undefined,
          activeItemName: undefined,
          pendingAddOnNames: undefined,
          preferredPayment: machineRecord.preferredPayment,
        });
        const reply = `जी, पुरानी कार्ट खाली करके सिर्फ़ 1 ${keepItem.name} जोड़ दिया है (₹${keepItem.displayPrice})।`;
        return NextResponse.json(
          {
            replyTextHindi: reply,
            displayText: reply,
            mood: "happy_cart",
            toolCalls: [
              { name: "clearCart", args: { reason: "keep_only_replace" } },
              {
                name: "addToCart",
                args: {
                  menuItemId: keepItem.id,
                  itemName: keepItem.name,
                  quantity: 1,
                  authoritativeUnitPrice: keepItem.displayPrice,
                },
              },
            ],
            quickChips: [
              { id: "ko-more", label: "Aur Kuch Chahiye", value: "Aur item dikhao" },
              { id: "ko-co", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
            ],
            needsConfirmation: false,
            customizationQueue: [],
            workingMemory: freshMem,
            checkoutFlow: freshCheckout,
            reconciledCart: {
              items: [
                {
                  cartItemId: `keep-${keepItem.id.slice(0, 8)}`,
                  menuItemId: keepItem.id,
                  name: keepItem.name,
                  addOns: [],
                  quantity: 1,
                  unitPrice: keepItem.displayPrice,
                  totalPrice: keepItem.displayPrice,
                },
              ],
              itemCount: 1,
              subtotal: keepItem.displayPrice,
            },
            latencyMs: keepLatency,
          } satisfies MascotChatResponse,
          {
            status: 200,
            headers: {
              "X-Mascot-State": "CART_UPDATED",
              "X-Mascot-Has-Seen-Summary": "false",
              "X-Mascot-Rules-Applied": "fix4_keep_only_added",
              "X-Mascot-Dry-Run": String(effectiveDryRun),
            },
          }
        );
      }
    }

    // 4f. (Removed legacy fix5_payment_choice_captured shortcut — 4g evaluateDeterministicCheckout
    // is the single deterministic owner for Order Type -> Customer Details/GPS -> Payment -> Summary.)

    // 4f-cart. READ-ONLY openCart / closeCart handler (handles both "कार्ट" AND Hindi STT "कार्ड"!)
    // NEVER starts checkout, NEVER emits showOrderSummary, and ALWAYS exits any stale inCheckout loop!
    const hasPendingCards = (chatRequest.customizationQueue ?? []).some(
      (q) => q.status !== "completed"
    );
    if (isViewCartIntent(effectiveRequest.transcript, hasPendingCards)) {
      const exitedFlow = exitCheckoutMode(activeCheckoutFlow);
      setSessionCheckoutFlow(chatRequest.sessionId, exitedFlow);
      invalidateSessionConfirmationTokens(chatRequest.sessionId);
      setSessionMachineState(chatRequest.sessionId, {
        state: "BROWSING",
        hasSeenSummary: false,
        activeItemId: undefined,
        activeItemName: undefined,
        pendingAddOnNames: undefined,
        preferredPayment: machineRecord.preferredPayment,
      });
      const cartReply =
        effectiveRequest.cartSnapshot.length === 0
          ? "अभी आपका कार्ट खाली है। बताइए, क्या ऑर्डर करना चाहेंगे?"
          : "आपका कार्ट स्क्रीन पर दिखा दिया है। कुछ बदलना है या चेकआउट करें?";
      return NextResponse.json(
        {
          replyTextHindi: cartReply,
          displayText: cartReply,
          mood: "speaking",
          state: "VIEWING_CART",
          toolCalls: [{ name: "openCart", args: { highlightLatest: true } }],
          quickChips:
            effectiveRequest.cartSnapshot.length === 0
              ? [
                  { id: "oc-pizza", label: "Pizza", value: "Pizza dikhao" },
                  { id: "oc-burger", label: "Burger", value: "Burger dikhao" },
                ]
              : [
                  { id: "oc-checkout", label: "Checkout Karo", value: "Checkout kar do" },
                  { id: "oc-more", label: "Aur Add Karo", value: "Pizza dikhao" },
                ],
          needsConfirmation: false,
          checkoutFlow: exitedFlow,
          latencyMs: Date.now() - startedAt,
        } satisfies MascotChatResponse,
        {
          status: 200,
          headers: {
            "X-Mascot-State": "VIEWING_CART",
            "X-Mascot-Has-Seen-Summary": "false",
            "X-Mascot-Rules-Applied": "deterministic_open_cart_readonly",
            "X-Mascot-Dry-Run": String(effectiveDryRun),
          },
        }
      );
    }
    if (isCloseCartIntent(effectiveRequest.transcript)) {
      const closeReply = "ठीक है, कार्ट बंद कर दिया। कुछ और चाहिए?";
      return NextResponse.json(
        {
          replyTextHindi: closeReply,
          displayText: closeReply,
          mood: "speaking",
          toolCalls: [{ name: "closeCart", args: {} }],
          quickChips: [],
          needsConfirmation: false,
          checkoutFlow: activeCheckoutFlow,
          latencyMs: Date.now() - startedAt,
        } satisfies MascotChatResponse,
        {
          status: 200,
          headers: {
            "X-Mascot-State": "BROWSING",
            "X-Mascot-Has-Seen-Summary": String(activeCheckoutFlow.hasSeenSummary),
            "X-Mascot-Rules-Applied": "deterministic_close_cart",
            "X-Mascot-Dry-Run": String(effectiveDryRun),
          },
        }
      );
    }

    // 4g. PART 2 HARD-ENFORCED DETERMINISTIC CHECKOUT FLOW
    // Never skips Order Type (even if customerContext.orderType has a store default!),
    // never skips Name/Phone/GPS, and never skips Payment Method!
    const preQueueForCheckout =
      chatRequest.customizationQueue ?? [];
    const lastAssistantTurnText =
      [...effectiveRequest.history].reverse().find((h) => h.role === "assistant")?.text ?? "";
    const detCheckout = evaluateDeterministicCheckout({
      transcript: effectiveRequest.transcript,
      inputSource: effectiveRequest.inputSource ?? "voice",
      lastAssistantText: lastAssistantTurnText,
      checkoutFlow: activeCheckoutFlow,
      cartSnapshot: effectiveRequest.cartSnapshot,
      customizationQueue: preQueueForCheckout,
      customerContext: {
        savedName: effectiveRequest.customerContext.savedName,
        name: effectiveRequest.customerContext.name,
        phone: effectiveRequest.customerContext.phone,
        deliveryAddress: effectiveRequest.customerContext.deliveryAddress,
        hasDeliveryGps: effectiveRequest.customerContext.hasDeliveryGps,
        coordinates: effectiveRequest.customerContext.coordinates,
      },
    });
    if (detCheckout?.intercepted) {
      setSessionCheckoutFlow(chatRequest.sessionId, detCheckout.checkoutFlow);
      setSessionMachineState(chatRequest.sessionId, {
        state: detCheckout.state,
        hasSeenSummary: detCheckout.checkoutFlow.hasSeenSummary,
        activeItemId: undefined,
        activeItemName: undefined,
        pendingAddOnNames: undefined,
        preferredPayment: detCheckout.checkoutFlow.paymentMethod?.includes("UPI")
          ? "UPI"
          : detCheckout.checkoutFlow.paymentMethod
            ? "CASH"
            : machineRecord.preferredPayment,
      });
      const detPhoneFromTool = detCheckout.toolCalls
        .find((t): t is Extract<typeof t, { name: "setCustomerInfo" }> => t.name === "setCustomerInfo" && Boolean(t.args.phone))
        ?.args.phone;
      const detAddressFromTool = detCheckout.toolCalls
        .find((t): t is Extract<typeof t, { name: "setCustomerInfo" }> => t.name === "setCustomerInfo" && Boolean(t.args.deliveryAddress))
        ?.args.deliveryAddress;
      const detToken =
        detCheckout.state === "FINAL_SUMMARY"
          ? issueConfirmationToken(
              chatRequest.sessionId,
              computeCartHash(effectiveRequest.cartSnapshot, {
                orderType: detCheckout.checkoutFlow.orderType ?? undefined,
                phone: detPhoneFromTool ?? effectiveRequest.customerContext.phone,
                address: detAddressFromTool ?? effectiveRequest.customerContext.deliveryAddress,
              })
            )
          : undefined;
      return NextResponse.json(
        {
          replyTextHindi: detCheckout.replyTextHindi,
          displayText: detCheckout.displayText,
          mood: "speaking",
          state: detCheckout.state,
          toolCalls: detCheckout.toolCalls,
          quickChips: detCheckout.quickChips,
          needsConfirmation: detCheckout.needsConfirmation,
          checkoutFlow: detCheckout.checkoutFlow,
          ...(detToken ? { confirmationToken: detToken } : {}),
          latencyMs: Date.now() - startedAt,
        } satisfies MascotChatResponse,
        {
          status: 200,
          headers: {
            "X-Mascot-State": detCheckout.state,
            "X-Mascot-Prev-State": machineRecord.state,
            "X-Mascot-Has-Seen-Summary": String(detCheckout.checkoutFlow.hasSeenSummary),
            "X-Mascot-Rules-Applied": detCheckout.ruleTag,
            "X-Mascot-Dry-Run": String(effectiveDryRun),
            ...(detToken ? { "X-Mascot-Confirmation-Token": detToken } : {}),
            ...(detCheckout.checkoutFlow.paymentMethod
              ? { "X-Mascot-Payment-Method": detCheckout.checkoutFlow.paymentMethod }
              : {}),
            ...(detCheckout.requestCustomerModal
              ? {
                  "X-Mascot-Request-Customer-Modal": "true",
                  "X-Mascot-Customer-Fields": (
                    detCheckout.customerModalFields ?? ["name", "phone"]
                  ).join(","),
                }
              : {}),
          },
        }
      );
    }

    // 5a. Deterministic <50ms fast-path ONLY for explicit UI chip taps (Problem 1: NEVER intercept voice/text!)
    const fastPathHit = tryDeterministicFastPath({
      transcript: effectiveRequest.transcript,
      inputSource: effectiveRequest.inputSource ?? "voice",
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
        { ...fastPathHit.response, latencyMs: fpLatency },
        {
          status: 200,
          headers: {
            "X-Mascot-State": fastPathHit.nextState,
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

    // 5a-decline. SMART "नहीं" AT CONFIRMATION (NEVER cancels the order or wipes cart!)
    const wasAtSummary =
      machineRecord.state === "FINAL_SUMMARY" ||
      chatRequest.customerContext.hasSeenSummary === true ||
      activeCheckoutFlow.hasSeenSummary === true;
    if (
      wasAtSummary &&
      effectiveRequest.cartSnapshot.length > 0 &&
      isDeclineConfirmation(effectiveRequest.transcript)
    ) {
      invalidateSessionConfirmationTokens(chatRequest.sessionId);
      const exitedFlow = exitCheckoutMode(activeCheckoutFlow);
      setSessionCheckoutFlow(chatRequest.sessionId, exitedFlow);
      setSessionMachineState(chatRequest.sessionId, {
        state: "BROWSING",
        hasSeenSummary: false,
        activeItemId: undefined,
        activeItemName: undefined,
        pendingAddOnNames: undefined,
        preferredPayment: machineRecord.preferredPayment,
      });
      return NextResponse.json(
        {
          replyTextHindi: DECLINE_CONFIRMATION_REPLY_HINDI,
          displayText: DECLINE_CONFIRMATION_REPLY_HINDI,
          mood: "speaking",
          state: "BROWSING",
          toolCalls: [],
          quickChips: [
            { id: "dec-more", label: "Aur Add Karo", value: "Menu dikhao" },
            { id: "dec-cart", label: "Cart Dekho", value: "Cart dikhao" },
            { id: "dec-cancel", label: "Order Cancel Karo", value: "Order cancel kar do" },
          ],
          needsConfirmation: false,
          checkoutFlow: exitedFlow,
          latencyMs: Date.now() - startedAt,
        } satisfies MascotChatResponse,
        {
          status: 200,
          headers: {
            "X-Mascot-State": "BROWSING",
            "X-Mascot-Has-Seen-Summary": "false",
            "X-Mascot-Rules-Applied": "decline_confirmation_keep_cart",
            "X-Mascot-Dry-Run": String(effectiveDryRun),
          },
        }
      );
    }

    // 5a-cancel-lock. IRONCLAD POST-CANCEL CONFIRMATION BLOCK (never confirm an empty cancelled order!)
    if (
      effectiveRequest.cartSnapshot.length === 0 &&
      isSessionOrderCancelled(chatRequest.sessionId) &&
      isNaturalOrderConfirmation(effectiveRequest.transcript)
    ) {
      invalidateSessionConfirmationTokens(chatRequest.sessionId);
      return NextResponse.json(
        {
          replyTextHindi: POST_CANCEL_CONFIRM_BLOCK_REPLY_HINDI,
          displayText: POST_CANCEL_CONFIRM_BLOCK_REPLY_HINDI,
          mood: "confused",
          state: "BROWSING",
          toolCalls: [],
          quickChips: CLEAR_CART_CHIPS,
          needsConfirmation: false,
          checkoutFlow: resetSessionCheckoutFlow(chatRequest.sessionId),
          reconciledCart: { items: [], itemCount: 0, subtotal: 0 },
          latencyMs: Date.now() - startedAt,
        } satisfies MascotChatResponse,
        {
          status: 200,
          headers: {
            "X-Mascot-State": "BROWSING",
            "X-Mascot-Has-Seen-Summary": "false",
            "X-Mascot-Rules-Applied": "post_cancel_confirmation_blocked",
            "X-Mascot-Dry-Run": String(effectiveDryRun),
          },
        }
      );
    }

    // 5b. PROBLEM 5 (BUG-001): Hard Loop-Free Final Confirmation Fast-Path
    // Short-circuits BEFORE Gemini so "Yes, confirm and place my order" / "Haan kar do"
    // NEVER loops back into showOrderSummary / requestOrderConfirmation!
    const effOrderType = effectiveRequest.customerContext.orderType;
    const effPhone = effectiveRequest.customerContext.phone ?? "";
    const effAddress = effectiveRequest.customerContext.deliveryAddress ?? "";
    const hasValidSummaryPrereqs =
      effectiveRequest.cartSnapshot.length > 0 &&
      Boolean(effOrderType) &&
      (effOrderType === "DINE_IN" || INDIAN_MOBILE_REGEX.test(effPhone)) &&
      (effOrderType !== "DELIVERY" ||
        (Boolean(effAddress.trim()) && effectiveRequest.customerContext.hasDeliveryGps));

    // Short-circuit duplicate confirmations after order was already submitted (0 LLM tokens)
    if (
      machineRecord.state === "ORDER_SUBMITTED" &&
      isNaturalOrderConfirmation(effectiveRequest.transcript)
    ) {
      const dupReply =
        "धन्यवाद जी! आपका ऑर्डर कन्फ़र्म हो चुका है — Hello Pizza Cafe में फिर से आइएगा!";
      return NextResponse.json(
        {
          replyTextHindi: dupReply,
          displayText: dupReply,
          mood: "order_confirmed",
          toolCalls: [],
          quickChips: [],
          needsConfirmation: false,
          latencyMs: Date.now() - startedAt,
        } satisfies MascotChatResponse,
        {
          status: 200,
          headers: {
            "X-Mascot-State": "ORDER_SUBMITTED",
            "X-Mascot-Prev-State": "ORDER_SUBMITTED",
            "X-Mascot-Has-Seen-Summary": "true",
            "X-Mascot-Fast-Path": "true",
            "X-Mascot-Fast-Path-Intent": "final_confirmation_duplicate_blocked",
            "X-Mascot-Dry-Run": String(effectiveDryRun),
          },
        }
      );
    }

    // Recognize that the user ALREADY saw the final bill summary even if Next.js HMR
    // reset the in-memory session Map while the Order Summary card was open on screen!
    const lastAssistantText =
      [...effectiveRequest.history].reverse().find((h) => h.role === "assistant")?.text ?? "";
    const lastTurnAskedFinalConfirm =
      /(?:फाइनल बिल|क्या ऑर्डर कन्फ़र्म कर दूँ|ऑर्डर कन्फर्म कर दूँ|confirm your order|would you like me to confirm|final bill)/i.test(
        lastAssistantText
      );
    const summaryAlreadyShown =
      (machineRecord.state === "FINAL_SUMMARY" && effectiveRequest.customerContext.hasSeenSummary) ||
      (chatRequest.customerContext.hasSeenSummary === true && lastTurnAskedFinalConfirm);

    if (
      summaryAlreadyShown &&
      hasValidSummaryPrereqs &&
      isNaturalOrderConfirmation(effectiveRequest.transcript)
    ) {
      const currentCartHash = computeCartHash(effectiveRequest.cartSnapshot, {
        orderType: effOrderType,
        phone: effPhone,
        address: effAddress,
      });
      const tokenToConsume =
        chatRequest.confirmationToken?.trim() ||
        issueConfirmationToken(chatRequest.sessionId, currentCartHash);
      const tokenRes = consumeConfirmationToken(
        tokenToConsume,
        currentCartHash,
        chatRequest.sessionId
      );
      const subtotal = effectiveRequest.cartSnapshot.reduce((s, i) => s + i.totalPrice, 0);
      const grandTotal = subtotal + Math.round(subtotal * 0.05);
      const confirmLatency = Date.now() - startedAt;

      if (!tokenRes.accepted) {
        const isAlreadySubmittedOrInFlight =
          tokenRes.reason === "DUPLICATE_TOKEN" || tokenRes.reason === "DUPLICATE_CART_ORDER";
        const dupReply = isAlreadySubmittedOrInFlight
          ? "धन्यवाद जी! आपका ऑर्डर कन्फ़र्म हो चुका है — Hello Pizza Cafe में फिर से आइएगा!"
          : `ऑर्डर की डिटेल्स अपडेट हुई हैं (कुल ₹${grandTotal}) — स्क्रीन पर समरी देख लीजिए, कन्फ़र्म कर दूँ?`;
        const freshRetryToken = isAlreadySubmittedOrInFlight
          ? undefined
          : issueConfirmationToken(chatRequest.sessionId, currentCartHash);
        return NextResponse.json(
          {
            replyTextHindi: dupReply,
            displayText: dupReply,
            mood: isAlreadySubmittedOrInFlight ? "order_confirmed" : "speaking",
            toolCalls: [],
            quickChips: isAlreadySubmittedOrInFlight
              ? []
              : [{ id: "cf-yes-retry", label: "Haan, Confirm Kar Do", value: "Haan confirm kar do" }],
            needsConfirmation: !isAlreadySubmittedOrInFlight,
            ...(freshRetryToken ? { confirmationToken: freshRetryToken } : {}),
            latencyMs: confirmLatency,
          } satisfies MascotChatResponse,
          {
            status: 200,
            headers: {
              "X-Mascot-State": isAlreadySubmittedOrInFlight ? "ORDER_SUBMITTED" : "FINAL_SUMMARY",
              "X-Mascot-Prev-State": "FINAL_SUMMARY",
              "X-Mascot-Has-Seen-Summary": "true",
              "X-Mascot-Fast-Path": "true",
              "X-Mascot-Fast-Path-Intent": isAlreadySubmittedOrInFlight
                ? "final_confirmation_duplicate_blocked"
                : "final_confirmation_token_refreshed",
              "X-Mascot-Dry-Run": String(effectiveDryRun),
              ...(freshRetryToken ? { "X-Mascot-Confirmation-Token": freshRetryToken } : {}),
            },
          }
        );
      }

      setSessionMachineState(chatRequest.sessionId, {
        state: "ORDER_SUBMITTED",
        hasSeenSummary: true,
        activeItemId: undefined,
        activeItemName: undefined,
        pendingAddOnNames: undefined,
        preferredPayment: machineRecord.preferredPayment,
      });

      if (effectiveDryRun) {
        const mockOrderNumber = generateDryRunOrderNumber();
        const dryReply = `धन्यवाद जी! आपका टेस्ट ऑर्डर कन्फ़र्म हो गया है — ऑर्डर नंबर ${mockOrderNumber} (कुल ${grandTotal} रुपये)। फिर से आइएगा!`;
        return NextResponse.json(
          {
            replyTextHindi: dryReply,
            displayText: `[DRY RUN] Order ${mockOrderNumber} confirmed — Total ₹${grandTotal} (NOT sent to real POS).`,
            mood: "order_confirmed",
            toolCalls: [],
            quickChips: [],
            needsConfirmation: false,
            dryRunOrderNumber: mockOrderNumber,
            latencyMs: confirmLatency,
          } satisfies MascotChatResponse,
          {
            status: 200,
            headers: {
              "X-Mascot-State": "ORDER_SUBMITTED",
              "X-Mascot-Prev-State": "FINAL_SUMMARY",
              "X-Mascot-Has-Seen-Summary": "true",
              "X-Mascot-Fast-Path": "true",
              "X-Mascot-Fast-Path-Intent": "final_confirmation_dry_run",
              "X-Mascot-Dry-Run": "true",
              "X-Mascot-Order-Number": mockOrderNumber,
            },
          }
        );
      }

      const liveReply = `धन्यवाद जी! आपका ऑर्डर कन्फ़र्म हो गया है (कुल ${grandTotal} रुपये) और किचन में भेजा जा रहा है। फिर से आइएगा!`;
      return NextResponse.json(
        {
          replyTextHindi: liveReply,
          displayText: liveReply,
          mood: "order_confirmed",
          toolCalls: [
            {
              name: "submitOrderToPOS",
              args: { userConfirmed: true, idempotencyKey: tokenToConsume },
            },
          ],
          quickChips: [],
          needsConfirmation: false,
          latencyMs: confirmLatency,
        } satisfies MascotChatResponse,
        {
          status: 200,
          headers: {
            "X-Mascot-State": "ORDER_SUBMITTED",
            "X-Mascot-Prev-State": "FINAL_SUMMARY",
            "X-Mascot-Has-Seen-Summary": "true",
            "X-Mascot-Fast-Path": "true",
            "X-Mascot-Fast-Path-Intent": "final_confirmation_submit",
            "X-Mascot-Dry-Run": "false",
          },
        }
      );
    }

    let geminiUsage: { promptTokenCount?: number; cachedContentTokenCount?: number } | undefined;
    const llmStartedAt = performance.now();
    const rawResponse = await runMascotChatTurn({
      request: effectiveRequest,
      menuContext,
      currentState: machineRecord.state,
      consecutiveEnglishTurns,
      workingMemory: activeWorkingMemory,
      abortSignal: request.signal,
      onUsage: (u) => {
        geminiUsage = u;
      },
    });
    const llmMs = Math.max(0, Math.round((performance.now() - llmStartedAt) * 10) / 10);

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
      consecutiveEnglishTurns,
    });

    // Apply Part 1 post-processing (Problems 2, 3, 4: customizationQueue, modifyCartItemAddOns anti-delete, resolveMenuCriteriaOrder)
    const part1 = applyPart1PostProcessing({
      request: effectiveRequest,
      response: ruleResult.response,
      menuContext,
    });

    // Zero Dropped Items safety net: expand `orderMultipleItems` batch arrays & catch any comma/conjunction items missed by Gemini
    const caught = catchDroppedMultiItems({
      transcript: effectiveRequest.transcript,
      toolCalls: part1.response.toolCalls,
      customizationQueue: part1.customizationQueue,
      cartSnapshot: effectiveRequest.cartSnapshot,
      menuContext,
      currentReplyHindi: part1.response.replyTextHindi,
      currentDisplayText: part1.response.displayText,
    });
    // HARD SERVER BAN ON SILENT SUBSTITUTION:
    // If user asked for unavailable item X (e.g. Margherita), NEVER silently add Farmhouse!
    const subGuard = assertNoSilentSubstitution({
      transcript: effectiveRequest.transcript,
      toolCalls: caught.toolCalls,
      customizationQueue: caught.customizationQueue,
      workingMemory: activeWorkingMemory,
      menuContext,
      currentReplyHindi: caught.replyTextHindi,
      currentDisplayText: caught.displayText,
    });
    // MULTI-CATEGORY THOUGHT-BUBBLE PICKER CARDS:
    // If user ordered 2+ ambiguous categories in one turn (e.g. "1 fries, 1 burger aur 1 coke"),
    // show compact side-by-side picker cards right next to the 3D Mascot (zero page jump,
    // zero guessed Aloo Tikki Burger!). Keep Coke added immediately.
    const hasBeverageOrDessertInCart = effectiveRequest.cartSnapshot.some((c) =>
      /(?:shake|ice\s*cream|sundae|coke|cola|drink|coffee|mojito|mocktail|lagoon|fanta|sprite|thums|water|brownie|lava|cake|pastry|chai|tea)/i.test(
        c.name
      )
    );
    const pickerRes = buildMultiCategoryPickers({
      transcript: effectiveRequest.transcript,
      toolCalls: subGuard.toolCalls,
      existingPickers: effectiveRequest.categoryPickers ?? [],
      menuContext,
      currentReplyHindi: subGuard.replyTextHindi,
      currentDisplayText: subGuard.displayText,
      hasBeverageOrDessertInCart,
      existingQueueItemNames: subGuard.customizationQueue
        .filter((q) => q.status !== "completed")
        .map((q) => q.itemName),
    });
    // BROAD-CATEGORY DISAMBIGUATION (single broad category only — when pickers didn't open!):
    const catDisambig =
      pickerRes.categoryPickers.length >= 2 || pickerRes.updatedPickers
        ? {
            toolCalls: pickerRes.toolCalls,
            replyTextHindi: pickerRes.replyTextHindi,
            displayText: pickerRes.displayText,
            rewrittenCategories: [] as string[],
          }
        : ensureBroadCategoryShowsAllOptions({
            transcript: effectiveRequest.transcript,
            toolCalls: pickerRes.toolCalls,
            menuContext,
            currentReplyHindi: pickerRes.replyTextHindi,
            currentDisplayText: pickerRes.displayText,
          });
    // Clear accidental combo/ambiguous AND shorter-substring duplicate cards (e.g. "Onion" when "Onion Blend Pizza" was added!)
    // Keep a legitimately picked customizable card (e.g. Aloo Tikki Burger toppings) when `pickedCustomizable === true`.
    const addedThisTurnForQueue = catDisambig.toolCalls.filter(
      (t): t is Extract<typeof t, { name: "addToCart" }> => t.name === "addToCart"
    );
    const cleanQueueForPickers =
      pickerRes.updatedPickers && pickerRes.categoryPickers.length > 0 && !pickerRes.pickedCustomizable
        ? subGuard.customizationQueue.filter((q) => {
            if (q.status === "completed") return true;
            const inPicker = pickerRes.categoryPickers.some(
              (p) =>
                p.options.some((o) => o.menuItemId === q.menuItemId) ||
                q.itemName.toLowerCase().includes(p.categorySlug)
            );
            const isComboCard = /\b(?:combo|meal|buddy|duo|solo)\b|\+/i.test(q.itemName);
            // Kill shorter duplicate queue card (e.g. "Onion") when exact full item ("Onion Blend Pizza") is added!
            const qTokens = q.itemName
              .toLowerCase()
              .replace(/[^\p{L}\p{N}\s]/gu, " ")
              .split(/\s+/)
              .filter((t) => t.length >= 3 && t !== "pizza" && t !== "burger");
            const shadowedByExactAdd = addedThisTurnForQueue.some((addTc) => {
              if (addTc.args.menuItemId === q.menuItemId) return true;
              const aTokens = new Set(
                addTc.args.itemName
                  .toLowerCase()
                  .replace(/[^\p{L}\p{N}\s]/gu, " ")
                  .split(/\s+/)
                  .filter((t) => t.length >= 3 && t !== "pizza" && t !== "burger")
              );
              return (
                qTokens.length > 0 &&
                qTokens.length < aTokens.size &&
                qTokens.every((qt) => aTokens.has(qt))
              );
            });
            return !inPicker && !isComboCard && !shadowedByExactAdd;
          })
        : subGuard.customizationQueue;

    const postMultiResponse: MascotChatResponse = {
      ...part1.response,
      toolCalls: catDisambig.toolCalls,
      replyTextHindi: catDisambig.replyTextHindi,
      displayText: catDisambig.displayText,
      ...(caught.moodOverride &&
      subGuard.blockedSubstitutions.length === 0 &&
      catDisambig.rewrittenCategories.length === 0 &&
      !pickerRes.updatedPickers
        ? { mood: caught.moodOverride }
        : {}),
      ...(caught.quickChipsOverride?.length &&
      subGuard.blockedSubstitutions.length === 0 &&
      catDisambig.rewrittenCategories.length === 0 &&
      !pickerRes.updatedPickers
        ? { quickChips: caught.quickChipsOverride }
        : {}),
      ...(cleanQueueForPickers.length > 0 ||
      (pickerRes.updatedPickers &&
        subGuard.customizationQueue.length !== cleanQueueForPickers.length)
        ? { customizationQueue: cleanQueueForPickers }
        : {}),
      ...(pickerRes.updatedPickers || pickerRes.categoryPickers.length > 0
        ? { categoryPickers: pickerRes.categoryPickers }
        : {}),
    };

    // Apply Part 2 post-processing (Problems 6 & 7: atomic replaceCartItem, anti-premature-confirmation gate, reconciledCart, permanent workingMemory)
    const part2 = applyPart2PostProcessing({
      request: effectiveRequest,
      response: postMultiResponse,
      menuContext,
      workingMemory: subGuard.workingMemory,
      customizationQueue: cleanQueueForPickers,
      turnNumber: sessionStatus.turnsUsed,
      inputIsCheckoutChip:
        effectiveRequest.inputSource === "chip" &&
        /checkout|summary|bill/i.test(effectiveRequest.transcript),
    });
    // Reset post-cancel lock as soon as a real item is added!
    if (part2.response.toolCalls.some((t) => t.name === "addToCart")) {
      markSessionOrderCancelled(chatRequest.sessionId, false);
    }
    const finalRulesApplied = [
      ...ruleResult.rulesApplied,
      ...part1.rulesApplied,
      ...(caught.expandedBatchCount > 0 ? [`multi_batch_expanded:${caught.expandedBatchCount}`] : []),
      ...(caught.caughtItems.length > 0 ? [`multi_items_caught:${caught.caughtItems.length}`] : []),
      ...(subGuard.blockedSubstitutions.length > 0
        ? [`silent_sub_blocked:${subGuard.blockedSubstitutions.join("|")}`]
        : []),
      ...part2.rulesApplied,
    ];

    // Crisp English prompt when user is in English mode and customer modal is opening
    if (
      transition.requestCustomerModal &&
      ruleResult.englishModeActive &&
      transition.customerModalFields?.includes("phone")
    ) {
      const englishModalPrompt = transition.customerModalFields.includes("gps")
        ? "Please enter your phone number and location — you can type or speak!"
        : "Please enter your number — you can type it or speak it!";
      part2.response.replyTextHindi = englishModalPrompt;
      part2.response.displayText = englishModalPrompt;
    }

    // FIX 1 & FIX 3 HARD SYNC GUARD:
    //  - Never emit legacy `openItemOptions` whenever customizationQueue has any card!
    //  - Never leave an `active` card pointing at an item that just received `addToCart` on this same turn!
    let syncedQueue = part2.customizationQueue;
    let syncedToolCalls = part2.response.toolCalls;
    let syncedReplyHindi = part2.response.replyTextHindi;
    let syncedDisplayText = part2.response.displayText;
    let syncedChips = part2.response.quickChips;
    const addedIdsThisTurn = new Set(
      syncedToolCalls
        .filter((t): t is Extract<typeof t, { name: "addToCart" }> => t.name === "addToCart")
        .map((t) => t.args.menuItemId)
    );
    // Sync removals from cart (`removeFromCart` / `replaceCartItem`) out of customizationQueue
    // so a removed item NEVER stays stuck as a green "ADDED" card on screen!
    const removedMenuItemIds = new Set<string>();
    for (const tc of syncedToolCalls) {
      if (tc.name === "removeFromCart") {
        const hit = effectiveRequest.cartSnapshot.find(
          (c) => c.cartItemId === tc.args.cartItemId
        );
        if (hit) removedMenuItemIds.add(hit.menuItemId);
      } else if (tc.name === "replaceCartItem") {
        const hit = effectiveRequest.cartSnapshot.find(
          (c) => c.cartItemId === tc.args.oldCartItemId
        );
        if (hit) removedMenuItemIds.add(hit.menuItemId);
      }
    }
    if (syncedQueue.length > 0 && removedMenuItemIds.size > 0) {
      const remainingQueue = syncedQueue.filter((q) => {
        if (q.status === "completed" && removedMenuItemIds.has(q.menuItemId)) {
          removedMenuItemIds.delete(q.menuItemId);
          return false;
        }
        return true;
      });
      if (remainingQueue.length !== syncedQueue.length) {
        syncedQueue = remainingQueue.length > 0
          ? normalizeQueueActivePointer(remainingQueue).queue
          : [];
        finalRulesApplied.push("fix_removed_completed_card_from_queue");
        if (syncedQueue.some((q) => q.status === "active")) {
          syncedChips = buildQueueQuickChips(syncedQueue);
        }
      }
    }

    // Sync add-on edits (`modifyCartItemAddOns`) into customizationQueue so removed/changed toppings
    // NEVER stay displayed on a card after being edited in cart (e.g., removing Jalapeno)!
    const modifyAddonCalls = syncedToolCalls.filter(
      (t): t is Extract<typeof t, { name: "modifyCartItemAddOns" }> =>
        t.name === "modifyCartItemAddOns"
    );
    if (syncedQueue.length > 0 && modifyAddonCalls.length > 0) {
      for (const modCall of modifyAddonCalls) {
        const cartLine =
          (modCall.args.cartItemId
            ? effectiveRequest.cartSnapshot.find((c) => c.cartItemId === modCall.args.cartItemId)
            : undefined) ??
          (modCall.args.menuItemId
            ? [...effectiveRequest.cartSnapshot]
                .reverse()
                .find((c) => c.menuItemId === modCall.args.menuItemId)
            : undefined);
        const targetCardIdx = syncedQueue.findIndex(
          (q) =>
            (modCall.args.menuItemId && q.menuItemId === modCall.args.menuItemId) ||
            (cartLine && q.menuItemId === cartLine.menuItemId)
        );
        if (targetCardIdx >= 0) {
          const targetCard = syncedQueue[targetCardIdx]!;
          const qtyMap = new Map<string, number>();
          for (const ex of targetCard.selectedAddOns) {
            qtyMap.set(ex.addOnId, ex.quantity || 1);
          }
          for (const op of modCall.args.operations) {
            const cur = qtyMap.get(op.addOnId) ?? 0;
            if (op.action === "add") {
              qtyMap.set(op.addOnId, Math.min(5, cur + (op.quantity ?? 1)));
            } else if (op.action === "remove") {
              const nextQty = op.quantity !== undefined ? cur - op.quantity : 0;
              if (nextQty <= 0) qtyMap.delete(op.addOnId);
              else qtyMap.set(op.addOnId, nextQty);
            } else if (op.action === "set_quantity") {
              if ((op.quantity ?? 0) <= 0) qtyMap.delete(op.addOnId);
              else qtyMap.set(op.addOnId, Math.min(5, op.quantity!));
            }
          }
          syncedQueue = updateQueueItemSelection(
            syncedQueue,
            targetCard.queueItemId,
            {
              addOns: Array.from(qtyMap.entries()).map(([addOnId, quantity]) => ({
                addOnId,
                quantity,
              })),
              complete: targetCard.status === "completed",
            },
            menuContext
          );
          finalRulesApplied.push("fix_synced_modify_addons_to_queue");
        }
      }
    }

    // Drop stale completed cards whenever a cart edit/removal turn has zero pending/active cards left
    if (
      syncedQueue.length > 0 &&
      syncedQueue.every((q) => q.status === "completed") &&
      (modifyAddonCalls.length > 0 || removedMenuItemIds.size > 0) &&
      addedIdsThisTurn.size === 0
    ) {
      syncedQueue = [];
      finalRulesApplied.push("fix_cleared_completed_queue_after_edit");
    }

    if (syncedQueue.length > 0) {
      if (syncedToolCalls.some((t) => t.name === "openItemOptions")) {
        syncedToolCalls = syncedToolCalls.filter((t) => t.name !== "openItemOptions");
        finalRulesApplied.push("fix1_route_suppressed_open_item_options");
      }
      const activeBefore = syncedQueue.find((q) => q.status === "active");
      if (activeBefore && addedIdsThisTurn.has(activeBefore.menuItemId)) {
        const forced = syncedQueue.map((q) =>
          q.status !== "completed" && addedIdsThisTurn.has(q.menuItemId)
            ? { ...q, status: "completed" as const }
            : q
        );
        syncedQueue = normalizeQueueActivePointer(forced).queue;
        finalRulesApplied.push("fix3_hard_synced_active_card_completed");
        const nextActive = syncedQueue.find((q) => q.status === "active");
        if (nextActive) {
          syncedReplyHindi = nextActive.needsVariant
            ? "डन, जुड़ गया! अब अगले का साइज़ बताइए।"
            : nextActive.availableAddOnsForCurrentVariant.length > 0
              ? buildToppingSuggestionPrompt(
                  nextActive.availableAddOnsForCurrentVariant,
                  "डन!"
                )
              : "डन, जुड़ गया! क्या अगला आइटम भी जोड़ दूँ?";
          syncedDisplayText = syncedReplyHindi;
          syncedChips = buildQueueQuickChips(syncedQueue);
        }
      }
    }

    setPart1SessionMemory(chatRequest.sessionId, {
      customizationQueue: syncedQueue,
    });
    setSessionWorkingMemory(chatRequest.sessionId, part2.workingMemory);
    if (part2.burnConfirmationToken) {
      invalidateSessionConfirmationTokens(chatRequest.sessionId);
    }

    // Keep stateMachine synced if Part 2 blocked premature FINAL_SUMMARY or cleared summary on cart edit
    const finalNextState =
      part2.burnConfirmationToken && transition.nextState === "FINAL_SUMMARY"
        ? syncedQueue.some((q) => q.status !== "completed")
          ? "ITEM_CUSTOMIZATION"
          : "CART_UPDATED"
        : transition.nextState;
    const finalHasSeenSummary = part2.burnConfirmationToken
      ? false
      : transition.hasSeenSummary;

    // Protect dynamic next-category picker prompt so NO downstream fallback ever says
    // "कुछ और चाहिए? चेकआउट करें?" while open picker cards are still waiting!
    // GOLDEN VOICE <-> SCREEN CONSISTENCY GUARD:
    //   • If a legitimate customization card (`syncedQueue` incomplete) IS on screen alongside saved pickers,
    //     speak EXACTLY about the active card FIRST ("पहले <Item> का साइज़/ऑप्शन चुन लें — फिर <Pickers> चुन लेंगे")!
    //   • If ALL customization cards just finished while pickers remain, clear completed cards & announce pickers!
    const pendingCustomCard = syncedQueue.find((q) => q.status !== "completed");
    if (pickerRes.categoryPickers.length > 0 && pendingCustomCard) {
      const completedCount = syncedQueue.filter((q) => q.status === "completed").length;
      const pendingCount = syncedQueue.filter((q) => q.status !== "completed").length;
      const missingPrefix =
        pickerRes.replyTextHindi.includes("Margherita Pizza अभी मेनू में उपलब्ध नहीं है")
          ? "Margherita Pizza अभी उपलब्ध नहीं है। "
          : "";
      const directAddedOutsideQueue = syncedToolCalls
        .filter(
          (t): t is Extract<typeof t, { name: "addToCart" }> =>
            t.name === "addToCart" &&
            !syncedQueue.some((q) => q.menuItemId === t.args.menuItemId)
        )
        .map((t) => t.args.itemName);
      const addedPrefix =
        directAddedOutsideQueue.length > 0
          ? `जी, ${[...new Set(directAddedOutsideQueue)].join(" और ")} जुड़ गया! `
          : "";
      let sequentialReply: string;
      if (!pendingCustomCard.needsVariant) {
        // Topping step: NEVER repeat "पहले"! Give warm popular topping suggestion!
        const toppingPrompt = buildToppingSuggestionPrompt(
          pendingCustomCard.availableAddOnsForCurrentVariant,
          "बढ़िया!"
        );
        sequentialReply = `${addedPrefix}${missingPrefix}${toppingPrompt}`;
      } else if (completedCount === 0) {
        const intro =
          pendingCount >= 2 && /pizza/i.test(pendingCustomCard.itemName)
            ? `ठीक है, पहले पिज़्ज़ा कर लेते हैं — ${pendingCustomCard.itemName} का साइज़ बता दीजिए।`
            : `ठीक है, पहले ${pendingCustomCard.itemName} देख लेते हैं — इसका साइज़ बता दीजिए।`;
        sequentialReply = `${addedPrefix}${missingPrefix}${intro}`;
      } else {
        const openers = ["अच्छा, अब", "बढ़िया! अब", "जी, अब"];
        const opener = openers[completedCount % openers.length]!;
        sequentialReply = `${addedPrefix}${opener} ${pendingCustomCard.itemName} का साइज़ बता दीजिए।`;
      }
      syncedReplyHindi = sequentialReply;
      syncedDisplayText = sequentialReply;
    } else if (
      pickerRes.categoryPickers.length > 0 &&
      syncedQueue.length > 0 &&
      syncedQueue.every((q) => q.status === "completed") &&
      addedIdsThisTurn.size > 0
    ) {
      syncedQueue = [];
      const pickerHindiNames = pickerRes.categoryPickers
        .map((p) =>
          p.categorySlug === "burger"
            ? "बर्गर"
            : p.categorySlug === "fries"
              ? "फ्राइज़"
              : p.categorySlug === "coke"
                ? "कोक"
                : p.categorySlug === "pizza"
                  ? "पिज़्ज़ा"
                  : p.title
        )
        .join(" और ");
      const handoffReply = `बढ़िया, जुड़ गया! अब ${pickerHindiNames} के ऑप्शन स्क्रीन पर हैं — कौन से चाहिए?`;
      syncedReplyHindi = handoffReply;
      syncedDisplayText = handoffReply;
    } else if (pickerRes.needsRemainingPickerPrompt) {
      syncedReplyHindi = pickerRes.replyTextHindi;
      syncedDisplayText = pickerRes.displayText;
    }

    // Final "Zero Kala Chitta" compression sweep before returning response
    if (!pickerRes.needsRemainingPickerPrompt && !(pickerRes.categoryPickers.length > 0 && pendingCustomCard)) {
      const finalCompressed = compressSpokenReply({
        text: syncedReplyHindi,
        transcript: effectiveRequest.transcript,
        state: finalNextState,
        hasGroupedPhoneReadback: syncedToolCalls.some(
          (t) =>
            t.name === "setCustomerInfo" &&
            Boolean(t.args.phone) &&
            t.args.phone !== effectiveRequest.customerContext.phone
        ),
      });
      if (finalCompressed.compressed) {
        syncedReplyHindi = finalCompressed.text;
        syncedDisplayText = finalCompressed.text;
        finalRulesApplied.push("zero_kala_chitta_final");
      }
    }

    // Visual-Voice Truth Lock: NEVER claim "स्क्रीन पर दिख रहे हैं" unless a real visual payload is attached!
    const truthCheck = enforceVisualVoiceTruth({
      replyTextHindi: syncedReplyHindi,
      toolCalls: syncedToolCalls,
      hasPickers: pickerRes.categoryPickers.length > 0,
      hasCustomizationQueue: syncedQueue.some((q) => q.status !== "completed"),
      inCheckout: activeCheckoutFlow.inCheckout,
    });
    if (truthCheck.corrected) {
      syncedReplyHindi = truthCheck.text;
      syncedDisplayText = truthCheck.text;
      finalRulesApplied.push("visual_voice_truth_lock_rewritten");
    }

    setSessionMachineState(chatRequest.sessionId, {
      state: finalNextState,
      hasSeenSummary: finalHasSeenSummary,
      activeItemId: transition.activeItemId,
      activeItemName: transition.activeItemName,
      pendingAddOnNames: transition.pendingAddOnNames,
      preferredPayment: transition.preferredPayment,
    });

    const issuedToken =
      finalNextState === "FINAL_SUMMARY" && !part2.burnConfirmationToken
        ? issueConfirmationToken(
            chatRequest.sessionId,
            computeCartHash(part2.reconciledCart.items, {
              orderType: chatRequest.customerContext.orderType,
              phone: chatRequest.customerContext.phone,
              address: chatRequest.customerContext.deliveryAddress,
            })
          )
        : undefined;

    // PART 2 HARD SERVER GATE: Never allow showOrderSummary / requestOrderConfirmation / submitOrderToPOS
    // unless orderTypeConfirmed, customerInfoCollected, AND paymentMethodConfirmed are ALL true!
    const hardGate = enforceHardCheckoutGate({
      toolCalls: syncedToolCalls,
      checkoutFlow: activeCheckoutFlow,
      cartSnapshot: part2.reconciledCart.items,
      customizationQueue: syncedQueue,
    });
    if (hardGate.blocked) {
      syncedToolCalls = hardGate.toolCalls;
      finalRulesApplied.push("cf_hard_gate_blocked_premature_summary");
    }

    // Automatic escape hatch from inCheckout whenever the user resumes ordering, edits/removes items,
    // browses menu, clears cart, or opens cart — prevents any Dine-In/Pickup checkout hijack loop!
    const exitedCheckoutBecauseOfAction = syncedToolCalls.some(
      (t) =>
        t.name === "addToCart" ||
        t.name === "removeFromCart" ||
        t.name === "replaceCartItem" ||
        t.name === "modifyCartItemAddOns" ||
        t.name === "updateCartItem" ||
        t.name === "clearCart" ||
        t.name === "filterMenu" ||
        t.name === "openCart"
    );
    const shouldExitCheckout =
      part2.burnConfirmationToken || exitedCheckoutBecauseOfAction;
    const nextFlowState = shouldExitCheckout
      ? exitCheckoutMode(activeCheckoutFlow)
      : activeCheckoutFlow;
    if (shouldExitCheckout && activeCheckoutFlow.inCheckout) {
      invalidateSessionConfirmationTokens(chatRequest.sessionId);
      finalRulesApplied.push("auto_exit_checkout_on_cart_or_browse");
    }
    setSessionCheckoutFlow(chatRequest.sessionId, nextFlowState);

    const finalResponsePayload: MascotChatResponse = {
      ...part2.response,
      state: finalNextState,
      toolCalls: syncedToolCalls,
      replyTextHindi: syncedReplyHindi,
      displayText: syncedDisplayText,
      quickChips: syncedChips,
      ...(hardGate.blocked ? { needsConfirmation: false } : {}),
      checkoutFlow: nextFlowState,
      ...(syncedQueue.length > 0 || (effectiveRequest.customizationQueue?.length ?? 0) > 0
        ? { customizationQueue: syncedQueue }
        : {}),
      ...(pickerRes.updatedPickers || pickerRes.categoryPickers.length > 0
        ? { categoryPickers: pickerRes.categoryPickers }
        : {}),
      ...(issuedToken && !hardGate.blocked ? { confirmationToken: issuedToken } : {}),
    };

    const totalChatMs = Date.now() - startedAt;
    logMascotEvent({
      eventType: "chat_turn",
      sessionId: chatRequest.sessionId,
      turnNumber: sessionStatus.turnsUsed,
      stateBefore: transition.previousState,
      stateAfter: finalNextState,
      transcript: chatRequest.transcript,
      toolCalls: part2.response.toolCalls,
      validationErrors: finalRulesApplied,
      mood: part2.response.mood,
      cartItemCount: part2.reconciledCart.itemCount,
      cartTotal: part2.reconciledCart.subtotal,
      dryRun: effectiveDryRun,
      latencyMs: { chatMs: totalChatMs, totalMs: totalChatMs },
    });

    const summaryWasReset =
      machineRecord.hasSeenSummary === true && finalHasSeenSummary === false;

    const validationErrorHeader =
      transition.blockReason &&
      (transition.blockReason.startsWith("PHONE_INVALID_") ||
        transition.blockReason === "DELIVERY_GPS_MISSING" ||
        transition.blockReason === "DELIVERY_ADDRESS_MISSING")
        ? transition.blockReason
        : undefined;

    return NextResponse.json(finalResponsePayload, {
      status: 200,
      headers: {
        "X-Mascot-State": finalNextState,
        "X-Mascot-Prev-State": transition.previousState,
        "X-Mascot-Has-Seen-Summary": String(finalHasSeenSummary),
        "X-Mascot-Idle-Timeout-Sec": String(IDLE_TIMEOUT_SEC),
        "X-Mascot-Inactivity-Paused": String(sessionStatus.inactivityPaused),
        "X-Mascot-Turns-Remaining": String(sessionStatus.turnsRemaining),
        "X-Mascot-English-Turns": String(consecutiveEnglishTurns),
        "X-Mascot-Language-Mode": ruleResult.englishModeActive ? "english" : "hindi",
        "X-Mascot-Dry-Run": String(effectiveDryRun),
        ...(summaryWasReset ? { "X-Mascot-Summary-Reset": "true" } : {}),
        ...(issuedToken ? { "X-Mascot-Confirmation-Token": issuedToken } : {}),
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
        ...(finalRulesApplied.length > 0
          ? { "X-Mascot-Rules-Applied": finalRulesApplied.join(",") }
          : {}),
        "Server-Timing": `llm;dur=${llmMs.toFixed(1)}, total;dur=${(Date.now() - startedAt).toFixed(1)}`,
        ...(geminiUsage?.promptTokenCount !== undefined
          ? { "X-Mascot-Prompt-Tokens": String(geminiUsage.promptTokenCount) }
          : {}),
        ...(geminiUsage?.cachedContentTokenCount !== undefined
          ? { "X-Mascot-Cached-Tokens": String(geminiUsage.cachedContentTokenCount) }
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
