import { normalizeHindiPhoneNumber } from "./normalizer";
import { hasExplicitCheckoutIntent } from "./part2Processor";
import { INDIAN_MOBILE_REGEX } from "./schemas";
import type {
  CheckoutFlowState,
  MascotCartItemSnapshot,
  MascotCustomizationQueueItem,
  MascotOrderType,
  MascotPaymentMethod,
  MascotQuickChip,
  MascotToolCall,
} from "@/types/mascot";

const checkoutFlowStore = new Map<string, { flow: CheckoutFlowState; updatedAt: number }>();
const FLOW_TTL_MS = 60 * 60_000;

export function createInitialCheckoutFlow(): CheckoutFlowState {
  return {
    inCheckout: false,
    orderTypeConfirmed: false,
    orderType: null,
    customerInfoCollected: false,
    paymentMethodConfirmed: false,
    paymentMethod: null,
    hasSeenSummary: false,
  };
}

export function getSessionCheckoutFlow(sessionId: string): CheckoutFlowState {
  const now = Date.now();
  if (checkoutFlowStore.size > 2_000) {
    for (const [id, rec] of checkoutFlowStore.entries()) {
      if (now - rec.updatedAt > FLOW_TTL_MS) checkoutFlowStore.delete(id);
    }
  }
  const existing = checkoutFlowStore.get(sessionId);
  if (existing) {
    existing.updatedAt = now;
    return existing.flow;
  }
  const initial = createInitialCheckoutFlow();
  checkoutFlowStore.set(sessionId, { flow: initial, updatedAt: now });
  return initial;
}

export function setSessionCheckoutFlow(
  sessionId: string,
  flow: CheckoutFlowState
): CheckoutFlowState {
  checkoutFlowStore.set(sessionId, { flow, updatedAt: Date.now() });
  return flow;
}

export function resetSessionCheckoutFlow(sessionId: string): CheckoutFlowState {
  const fresh = createInitialCheckoutFlow();
  checkoutFlowStore.set(sessionId, { flow: fresh, updatedAt: Date.now() });
  return fresh;
}

/**
 * Hydrates checkoutFlow preferring server state when already in checkout,
 * otherwise accepting client mirror (survives Next.js HMR reloads without losing progress).
 * NEVER sets orderTypeConfirmed = true from a page/store default!
 */
export function hydrateCheckoutFlow(
  sessionId: string,
  clientFlow?: CheckoutFlowState | null
): CheckoutFlowState {
  const server = getSessionCheckoutFlow(sessionId);
  if (!server.inCheckout && !server.orderTypeConfirmed && clientFlow?.inCheckout) {
    return setSessionCheckoutFlow(sessionId, { ...clientFlow });
  }
  return server;
}

export const PAYMENT_BADGE_LABELS: Record<MascotPaymentMethod, string> = {
  COUNTER_CASH_OR_UPI: "Pay at Counter (Dine-In)",
  COD: "Cash on Delivery",
  UPI_ON_DELIVERY: "UPI on Delivery",
  PICKUP_PAY_AT_COUNTER: "Pay at Counter on Pickup",
  PICKUP_PAY_NOW_UPI_NUMBER: "Advance UPI / Number",
};

const ORDER_TYPE_CHIPS: MascotQuickChip[] = [
  { id: "cf-dinein", label: "Dine-In", value: "Dine-In" },
  { id: "cf-pickup", label: "Self Pickup", value: "Self Pickup" },
  { id: "cf-delivery", label: "Delivery", value: "Delivery" },
];

const DELIVERY_GPS_CHIPS: MascotQuickChip[] = [
  { id: "cf-gps", label: "Detect My Location", value: "Detect my location" },
  { id: "cf-sw-pickup", label: "Self Pickup", value: "Self Pickup" },
  { id: "cf-sw-dinein", label: "Dine-In", value: "Dine-In" },
];

const DELIVERY_PAY_CHIPS: MascotQuickChip[] = [
  { id: "cf-cod", label: "Cash on Delivery", value: "Cash on Delivery" },
  { id: "cf-upi-del", label: "UPI on Delivery", value: "UPI on Delivery" },
];

const PICKUP_PAY_CHIPS: MascotQuickChip[] = [
  { id: "cf-pk-counter", label: "Counter Par Pickup Ke Time", value: "Counter par pickup ke time" },
  { id: "cf-pk-upi", label: "Abhi Number/UPI Par", value: "Abhi number UPI par" },
];

export function detectExplicitOrderType(transcript: string): MascotOrderType | null {
  const clean = transcript.trim();
  if (!clean) return null;
  if (/(?:\bdine[\s-]*in\b|yahi\s+khana\s+hai|table\s+(?:pe|par)|यहीं\s+खाना\s+है|डाइन[\s-]*इन)/i.test(clean)) {
    return "DINE_IN";
  }
  if (/(?:\bself[\s-]*pickup\b|\bpickup\b|\btake\s*away\b|khud\s+le\s+jaunga|पिकअप|टेकअवे)/i.test(clean)) {
    return "PICKUP";
  }
  if (/(?:\bhome\s+delivery\b|\bdoorstep\b|\bdelivery\b|ghar\s+(?:pe|par)\s+bhej|डिलीवरी|घर\s*पे)/i.test(clean)) {
    return "DELIVERY";
  }
  return null;
}

export function detectExplicitPaymentChoice(
  transcript: string,
  orderType: MascotOrderType | null
): MascotPaymentMethod | null {
  if (!orderType) return null;
  const clean = transcript.trim();
  if (!clean) return null;
  if (orderType === "DINE_IN") return "COUNTER_CASH_OR_UPI";
  if (orderType === "DELIVERY") {
    if (/(?:\bupi\b|gpay|phonepe|paytm|यूपीआई)/i.test(clean)) return "UPI_ON_DELIVERY";
    if (/(?:\bcod\b|\bcash\b|cash\s+on\s+delivery|कैश|नकद)/i.test(clean)) return "COD";
    return null;
  }
  if (orderType === "PICKUP") {
    if (/(?:abhi|advance|number\s*(?:par|pe|\/upi)|upi|अभी|एडवांस|नंबर)/i.test(clean)) {
      return "PICKUP_PAY_NOW_UPI_NUMBER";
    }
    if (/(?:counter|pickup\s+ke\s+time|aakar|cash|काउंटर|आकर|कैश)/i.test(clean)) {
      return "PICKUP_PAY_AT_COUNTER";
    }
    return null;
  }
  return null;
}

function extractInlineName(transcript: string): string | null {
  const m = transcript.match(
    /(?:mera\s+naam|my\s+name\s+is|naam|name)\s+([A-Za-z\u0900-\u097F]{2,25})(?:\s+hai|\s*[,।]|$)/i
  );
  if (m?.[1]) return m[1].trim();
  return null;
}

export interface DeterministicCheckoutResult {
  intercepted: boolean;
  checkoutFlow: CheckoutFlowState;
  state: "CHECKOUT_TYPE" | "COLLECT_CUSTOMER_INFO" | "FINAL_SUMMARY";
  replyTextHindi: string;
  displayText: string;
  toolCalls: MascotToolCall[];
  quickChips: MascotQuickChip[];
  needsConfirmation: boolean;
  requestCustomerModal?: boolean;
  customerModalFields?: ("name" | "phone" | "address" | "gps")[];
  ruleTag: string;
}

/**
 * Hard-enforced deterministic checkout state machine:
 * NEVER skips Order Type (even when store/page passes a default customerContext.orderType!),
 * NEVER skips required Customer Info / GPS, and NEVER skips Payment Method!
 */
export function evaluateDeterministicCheckout(params: {
  transcript: string;
  inputSource?: "voice" | "text" | "chip";
  checkoutFlow: CheckoutFlowState;
  cartSnapshot: MascotCartItemSnapshot[];
  customizationQueue: MascotCustomizationQueueItem[];
  customerContext: {
    savedName?: string;
    name?: string;
    phone?: string;
    deliveryAddress?: string;
    hasDeliveryGps: boolean;
  };
}): DeterministicCheckoutResult | null {
  const { transcript, cartSnapshot, customizationQueue, customerContext } = params;
  const flow: CheckoutFlowState = { ...params.checkoutFlow };
  const hasIncompleteQueue = customizationQueue.some((q) => q.status !== "completed");

  const triggeredCheckout =
    hasExplicitCheckoutIntent(transcript) ||
    (params.inputSource === "chip" && /checkout|bill|summary/i.test(transcript));
  const explicitOrderType = detectExplicitOrderType(transcript);
  const activePayChoice =
    flow.inCheckout && flow.orderTypeConfirmed
      ? detectExplicitPaymentChoice(transcript, flow.orderType)
      : null;
  const phoneParsed = normalizeHindiPhoneNumber(transcript);
  const inlineName = extractInlineName(transcript);
  const hasPhoneUpdate = phoneParsed.isValid && Boolean(phoneParsed.normalized);

  // Only take control when user triggered checkout OR is actively moving through checkout steps
  const shouldHandle =
    triggeredCheckout ||
    (flow.inCheckout &&
      !flow.hasSeenSummary &&
      (Boolean(explicitOrderType) ||
        Boolean(activePayChoice) ||
        hasPhoneUpdate ||
        Boolean(inlineName) ||
        /(?:detect\s+(?:my\s+)?location|gps|skip\s+phone|phone\s+skip)/i.test(transcript)));

  if (!shouldHandle) return null;

  // Never enter checkout with an empty cart or unfinished customization cards
  if (cartSnapshot.length === 0 || hasIncompleteQueue) {
    return null;
  }

  flow.inCheckout = true;
  const toolCalls: MascotToolCall[] = [];

  // Capture explicit orderType choice from this turn ONLY (never from customerContext default!)
  if (explicitOrderType) {
    flow.orderType = explicitOrderType;
    flow.orderTypeConfirmed = true;
    flow.hasSeenSummary = false;
    // Reset payment choice when switching order type
    if (explicitOrderType === "DINE_IN") {
      flow.paymentMethod = "COUNTER_CASH_OR_UPI";
      flow.paymentMethodConfirmed = true;
    } else if (params.checkoutFlow.orderType !== explicitOrderType) {
      flow.paymentMethod = null;
      flow.paymentMethodConfirmed = false;
    }
    toolCalls.push({ name: "setOrderType", args: { orderType: explicitOrderType } });
  }

  // Capture explicit customer info from this turn
  const effectiveName = (inlineName ?? customerContext.name ?? customerContext.savedName ?? "").trim();
  const effectivePhone = (hasPhoneUpdate ? phoneParsed.normalized! : customerContext.phone ?? "").trim();
  const effectiveAddress = (customerContext.deliveryAddress ?? "").trim();
  const hasValidPhone = INDIAN_MOBILE_REGEX.test(effectivePhone);

  if (inlineName || hasPhoneUpdate) {
    toolCalls.push({
      name: "setCustomerInfo",
      args: {
        ...(inlineName ? { name: inlineName } : {}),
        ...(hasPhoneUpdate ? { phone: phoneParsed.normalized! } : {}),
        ...(flow.orderType ? { orderType: flow.orderType } : {}),
      },
    });
  }

  // ── STEP A: Order Type MUST be explicitly confirmed! ──
  if (!flow.orderTypeConfirmed || !flow.orderType) {
    const reply = "Dine-In, Pickup या Delivery — कैसे लेना चाहेंगे?";
    return {
      intercepted: true,
      checkoutFlow: flow,
      state: "CHECKOUT_TYPE",
      replyTextHindi: reply,
      displayText: reply,
      toolCalls,
      quickChips: ORDER_TYPE_CHIPS,
      needsConfirmation: false,
      ruleTag: "cf_step_a_ask_order_type",
    };
  }

  // ── STEP B: Order-Type-Specific Customer Info & Payment Branching ──
  if (flow.orderType === "DELIVERY") {
    if (!customerContext.hasDeliveryGps || !effectiveAddress) {
      flow.customerInfoCollected = false;
      const reply = "डिलीवरी के लिए GPS लोकेशन और पता बता दीजिए।";
      return {
        intercepted: true,
        checkoutFlow: flow,
        state: "COLLECT_CUSTOMER_INFO",
        replyTextHindi: reply,
        displayText: reply,
        toolCalls: [...toolCalls, { name: "requestDeliveryLocation", args: {} }],
        quickChips: DELIVERY_GPS_CHIPS,
        needsConfirmation: false,
        requestCustomerModal: true,
        customerModalFields: ["name", "phone", "address", "gps"],
        ruleTag: "cf_step_b_delivery_gps",
      };
    }
    if (!effectiveName || !hasValidPhone) {
      flow.customerInfoCollected = false;
      const reply = "आपका नाम और 10 अंकों का फ़ोन नंबर क्या है?";
      return {
        intercepted: true,
        checkoutFlow: flow,
        state: "COLLECT_CUSTOMER_INFO",
        replyTextHindi: reply,
        displayText: reply,
        toolCalls,
        quickChips: [],
        needsConfirmation: false,
        requestCustomerModal: true,
        customerModalFields: ["name", "phone"],
        ruleTag: "cf_step_b_delivery_info",
      };
    }
    flow.customerInfoCollected = true;
    const pay = detectExplicitPaymentChoice(transcript, "DELIVERY");
    if (pay) {
      flow.paymentMethod = pay;
      flow.paymentMethodConfirmed = true;
      toolCalls.push({ name: "setCustomerInfo", args: { paymentMethod: pay } });
    }
    if (!flow.paymentMethodConfirmed || !flow.paymentMethod) {
      const reply = "डिलीवरी पर Cash करेंगे या UPI?";
      return {
        intercepted: true,
        checkoutFlow: flow,
        state: "COLLECT_CUSTOMER_INFO",
        replyTextHindi: reply,
        displayText: reply,
        toolCalls,
        quickChips: DELIVERY_PAY_CHIPS,
        needsConfirmation: false,
        ruleTag: "cf_step_b_delivery_payment",
      };
    }
  } else if (flow.orderType === "DINE_IN") {
    flow.paymentMethod = "COUNTER_CASH_OR_UPI";
    flow.paymentMethodConfirmed = true;
    if (!effectiveName) {
      flow.customerInfoCollected = false;
      const reply = "ठीक है, पेमेंट काउंटर पर कर दीजिएगा। आपका नाम बता दीजिए?";
      return {
        intercepted: true,
        checkoutFlow: flow,
        state: "COLLECT_CUSTOMER_INFO",
        replyTextHindi: reply,
        displayText: reply,
        toolCalls,
        quickChips: [],
        needsConfirmation: false,
        requestCustomerModal: true,
        customerModalFields: ["name", "phone"],
        ruleTag: "cf_step_b_dinein_name",
      };
    }
    flow.customerInfoCollected = true;
  } else if (flow.orderType === "PICKUP") {
    if (!effectiveName || !hasValidPhone) {
      flow.customerInfoCollected = false;
      const reply = "आपका नाम और 10 अंकों का फ़ोन नंबर क्या है?";
      return {
        intercepted: true,
        checkoutFlow: flow,
        state: "COLLECT_CUSTOMER_INFO",
        replyTextHindi: reply,
        displayText: reply,
        toolCalls,
        quickChips: [],
        needsConfirmation: false,
        requestCustomerModal: true,
        customerModalFields: ["name", "phone"],
        ruleTag: "cf_step_b_pickup_info",
      };
    }
    flow.customerInfoCollected = true;
    const pay = detectExplicitPaymentChoice(transcript, "PICKUP");
    if (pay) {
      flow.paymentMethod = pay;
      flow.paymentMethodConfirmed = true;
      toolCalls.push({ name: "setCustomerInfo", args: { paymentMethod: pay } });
    }
    if (!flow.paymentMethodConfirmed || !flow.paymentMethod) {
      const reply = "पिकअप पर काउंटर पे पेमेंट करेंगे या अभी UPI से?";
      return {
        intercepted: true,
        checkoutFlow: flow,
        state: "COLLECT_CUSTOMER_INFO",
        replyTextHindi: reply,
        displayText: reply,
        toolCalls,
        quickChips: PICKUP_PAY_CHIPS,
        needsConfirmation: false,
        ruleTag: "cf_step_b_pickup_payment",
      };
    }
  }

  // ── STEP C: All 4 Gates Met -> Show FINAL_SUMMARY! ──
  const subtotal = cartSnapshot.reduce((s, i) => s + i.totalPrice, 0);
  const grandTotal = subtotal + Math.round(subtotal * 0.05);
  flow.hasSeenSummary = true;

  const shortPayTag = flow.paymentMethod?.includes("UPI") ? "UPI" : "Cash";
  const orderLabel =
    flow.orderType === "DELIVERY"
      ? `Delivery (${shortPayTag})`
      : flow.orderType === "PICKUP"
        ? `Pickup (${shortPayTag})`
        : "Dine-In";
  const summaryReply = `कुल ₹${grandTotal}, ${orderLabel}। स्क्रीन पर समरी है — कन्फ़र्म कर दूँ?`;
  return {
    intercepted: true,
    checkoutFlow: flow,
    state: "FINAL_SUMMARY",
    replyTextHindi: summaryReply,
    displayText: summaryReply,
    toolCalls: [
      ...toolCalls,
      { name: "showOrderSummary", args: {} },
      { name: "requestOrderConfirmation", args: { summaryReadBack: true } },
    ],
    quickChips: [
      { id: "cf-yes", label: "Haan, Confirm Kar Do", value: "Haan confirm kar do" },
    ],
    needsConfirmation: true,
    ruleTag: "cf_step_c_final_summary",
  };
}

/**
 * Hard Server Gate: strips `showOrderSummary`, `requestOrderConfirmation`, and `submitOrderToPOS`
 * whenever ANY of the 4 checkout prerequisites is missing!
 */
export function enforceHardCheckoutGate(params: {
  toolCalls: MascotToolCall[];
  checkoutFlow: CheckoutFlowState;
  cartSnapshot: MascotCartItemSnapshot[];
  customizationQueue: MascotCustomizationQueueItem[];
}): {
  toolCalls: MascotToolCall[];
  blocked: boolean;
  needsConfirmationOverride?: false;
} {
  const hasSummaryOrSubmit = params.toolCalls.some(
    (t) =>
      t.name === "showOrderSummary" ||
      t.name === "requestOrderConfirmation" ||
      t.name === "submitOrderToPOS"
  );
  if (!hasSummaryOrSubmit) return { toolCalls: params.toolCalls, blocked: false };

  const ready =
    params.cartSnapshot.length > 0 &&
    !params.customizationQueue.some((q) => q.status !== "completed") &&
    params.checkoutFlow.orderTypeConfirmed &&
    Boolean(params.checkoutFlow.orderType) &&
    params.checkoutFlow.customerInfoCollected &&
    params.checkoutFlow.paymentMethodConfirmed &&
    Boolean(params.checkoutFlow.paymentMethod);

  if (ready) return { toolCalls: params.toolCalls, blocked: false };

  return {
    blocked: true,
    needsConfirmationOverride: false,
    toolCalls: params.toolCalls.filter(
      (t) =>
        t.name !== "showOrderSummary" &&
        t.name !== "requestOrderConfirmation" &&
        t.name !== "submitOrderToPOS"
    ),
  };
}
