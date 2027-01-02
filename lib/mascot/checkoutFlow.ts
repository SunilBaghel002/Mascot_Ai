import {
  extractCustomerDetailsFromSpeech,
  hasValidCoordinates,
  normalizeHindiPhoneNumber,
  sanitizeCustomerName,
} from "./normalizer";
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

export function isViewCartIntent(
  transcript: string,
  hasActiveCustomizationQueue = false
): boolean {
  const clean = transcript.trim();
  if (!clean) return false;
  // Don't hijack explicit customization-card talk ("card 2 large kar do") when queue is active
  if (
    hasActiveCustomizationQueue &&
    /(?:card\s*[1-9]|cards?\s*(?:ka|ke|ki|mein|me|size|large|medium|small|topping)|कार्ड\s*[1-9]|कार्ड\s*(?:का|के|की|में|साइज़))/i.test(
      clean
    )
  ) {
    return false;
  }
  return /(?:(?:ek\s+baar\s+(?:fir|phir)\s+se|dobara|phir\s+se|mera|meri|apna|my|show|open|view|dekhna|dikha|dikhao|dikhaiye|batao|bataiye|khole?|khol\s+do).{0,24}(?:cart|card|कार्ट|कार्ड)|(?:cart|card|कार्ट|कार्ड)\s*(?:show\s*(?:kar(?:o|do|iye)?|कर(?:ो|दो|िए|दीजिए))?|dikha\s*(?:do|o|iye|dijiye)?|dikhao|dikhaiye|open\s*kar(?:o|iye)?|view\s*kar(?:o|iye)?|khol\s*do|mein\s+kya(?:\s+kya)?\s+hai|me\s+kya(?:\s+kya)?\s+hai|दिखा\s*(?:ओ|दो|दीजिए|देना)|शो\s*(?:करो|करिए|कर\s*दो|करना)|खोल\s*(?:ओ|दो|दीजिए)|में\s+क्या(?:\s*क्या)?\s+है)|mere\s+order\s+mein\s+kya(?:\s+kya)?\s+hai|मेरे\s+ऑर्डर\s+में\s+क्या(?:\s*क्या)?\s+है|what(?:'s|\s+is)\s+in\s+my\s+cart)/i.test(
    clean
  );
}

export function isCloseCartIntent(transcript: string): boolean {
  return /(?:(?:cart|card|कार्ट|कार्ड)\s*(?:band\s*(?:kar\s*do|karo|kar\s*dijiye)|close\s*(?:karo|kar\s*do)?|hata\s*do|बंद\s*(?:कर\s*दो|करो|कर\s*दीजिए)|हटा\s*दो)|close\s+(?:the\s+)?cart|hide\s+(?:the\s+)?cart)/i.test(
    transcript.trim()
  );
}

/**
 * Mandatory escape hatch from active checkout steps whenever user resumes ordering,
 * edits/removes items, browses menu, views cart, clears cart, or explicitly steps back.
 * Preserves already-collected name/phone/address/orderType so returning is effortless!
 */
export function exitCheckoutMode(flow: CheckoutFlowState): CheckoutFlowState {
  if (!flow.inCheckout && !flow.hasSeenSummary) return flow;
  return {
    ...flow,
    inCheckout: false,
    hasSeenSummary: false,
  };
}

export function detectExplicitOrderType(transcript: string): MascotOrderType | null {
  const clean = transcript.trim();
  if (!clean) return null;
  if (
    /(?:\bdine[\s-]*in\b|\bdining\b|yahi\s+khana\s+hai|table\s+(?:pe|par)|cafe\s+me(?:in)?|यहीं\s+खाना\s+है|यहीं\s+खाऊंगा|यहीं\s+खाएंगे|कैफे\s+में|डाइन[\s-]*इन|डायनिंग)/i.test(
      clean
    )
  ) {
    return "DINE_IN";
  }
  if (
    /(?:\bself[\s-]*pick[\s-]*up\b|\bpick[\s-]*up\b|\btake[\s-]*away\b|khud\s+le\s+(?:jaunga|jaungi|lunga|lungi)|पिक[\s-]*अप|पीक[\s-]*अप|सेल्फ[\s-]*पिक[\s-]*अप|टेक[\s-]*अवे|खुद\s+ले\s+(?:जाऊंगा|जाऊंगी|लूंगा|लूंगी))/i.test(
      clean
    )
  ) {
    return "PICKUP";
  }
  if (
    /(?:\bhome\s+delivery\b|\bdoorstep\b|\bdelivery\b|ghar\s+(?:pe|par)\s+bhej|डिलीवरी|डिलिवरी|घर\s*(?:पे|पर|भिजवा))/i.test(
      clean
    )
  ) {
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
  lastAssistantText?: string;
  checkoutFlow: CheckoutFlowState;
  cartSnapshot: MascotCartItemSnapshot[];
  customizationQueue: MascotCustomizationQueueItem[];
  customerContext: {
    savedName?: string;
    name?: string;
    phone?: string;
    deliveryAddress?: string;
    hasDeliveryGps: boolean;
    coordinates?: { lat: number; lng: number } | null;
  };
}): DeterministicCheckoutResult | null {
  const { transcript, cartSnapshot, customizationQueue, customerContext } = params;
  const flow: CheckoutFlowState = { ...params.checkoutFlow };
  const hasIncompleteQueue = customizationQueue.some((q) => q.status !== "completed");

  // Never hijack read-only "show/close cart/card" turns into checkout!
  if (isViewCartIntent(transcript, hasIncompleteQueue) || isCloseCartIntent(transcript)) {
    return null;
  }

  // Step-back escape hatch ("ruko, pehle kuch aur add karna hai" OR "burger dikhao / add burger")
  if (
    flow.inCheckout &&
    /(?:pehle\s+kuch\s+aur|aur\s+add\s+karna|ruk(?:o|iye)\s*,?\s*(?:ek|aur|pehle)|back\s+to\s+menu|पहले\s+कुछ\s+और|और\s+ऐड\s+करना|(?:burger|pizza|momo|fries|drink|cold\s*drink|coke|shake|coffee|pasta|wrap|roll|sandwich|garlic\s*bread|dessert|brownie|ice\s*cream|बर्गर|पिज़्ज़ा|पिज्जा|मोमो|फ्राइज़|कोल्ड\s*ड्रिंक|पास्ता|रैप|रोल|सैंडविच|डेज़र्ट).{0,25}(?:dikha|show|add|order|chahiye|bhi|de\s*do|दिखा|ऐड|ऑर्डर|चाहिए|भी)|(?:dikha|show|add|order)\s+(?:me\s+|some\s+|a\s+|one\s+|1\s+|ek\s+)?(?:burger|pizza|momo|fries|drink|cold\s*drink|coke|shake|coffee|pasta|wrap|roll|sandwich|garlic\s*bread|dessert|brownie|ice\s*cream|बर्गर|पिज़्ज़ा|पिज्जा|मोमो|फ्राइज़|कोल्ड\s*ड्रिंक|पास्ता|रैप|रोल|सैंडविच|डेज़र्ट))/i.test(
      transcript
    )
  ) {
    return null;
  }

  const triggeredCheckout =
    hasExplicitCheckoutIntent(transcript) ||
    (params.inputSource === "chip" && /checkout|bill|summary/i.test(transcript));
  const explicitOrderType = detectExplicitOrderType(transcript);
  const activePayChoice =
    flow.inCheckout && flow.orderTypeConfirmed
      ? detectExplicitPaymentChoice(transcript, flow.orderType)
      : null;
  const hasValidStoredCoords = customerContext.coordinates
    ? hasValidCoordinates(customerContext.coordinates)
    : Boolean(customerContext.hasDeliveryGps);
  const existingName = (customerContext.name ?? customerContext.savedName ?? "").trim();
  const effectiveAddressPre = (customerContext.deliveryAddress ?? "").trim();
  const hasLocationPre = Boolean(effectiveAddressPre) && hasValidStoredCoords;
  const botAskedForName = /(?:आपका नाम|नाम क्या|नाम बता|your name|tell me your name|what(?:'s| is) your name)/i.test(
    params.lastAssistantText ?? ""
  );
  // NEVER interpret a bare phrase (like "दबा दिया") as a customer name unless the bot
  // actually asked for Name AND Delivery GPS location is already present!
  const awaitingBareName =
    flow.inCheckout &&
    flow.orderTypeConfirmed &&
    !existingName &&
    (flow.orderType !== "DELIVERY" || hasLocationPre) &&
    botAskedForName;
  const isGpsActionAck =
    flow.inCheckout &&
    flow.orderType === "DELIVERY" &&
    /(?:दबा\s*(?:दिया|दिए|दी)|अलाउ\s*कर|डिटेक्ट\s*कर|ऑन\s*कर\s*दिया|हो\s*गया|कर\s*दिया|\b(?:daba\s*diya|pressed|clicked|tapped|allowed|done|detected|kar\s*diya|ho\s*gaya)\b)/i.test(
      transcript
    );

  const extractedDetails = isGpsActionAck
    ? { name: null, phone: null }
    : extractCustomerDetailsFromSpeech(transcript, {
        awaitingName: awaitingBareName,
      });
  const phoneParsed = normalizeHindiPhoneNumber(transcript);
  const inlineName = isGpsActionAck ? null : sanitizeCustomerName(extractedDetails.name);
  const extractedPhone =
    extractedDetails.phone ?? (phoneParsed.isValid ? phoneParsed.normalized : null);
  const hasPhoneUpdate = Boolean(extractedPhone);

  // Only take control when user triggered checkout OR is actively moving through clean checkout fields.
  // Natural questions/edits fall straight through to Gemini!
  const isNaturalQuestion = /\?|kitna|kitne|kya\s+(?:hai|fark|rate|price)|available|nahi\s+hai|why|how/i.test(
    transcript
  );
  const shouldHandle =
    !isNaturalQuestion &&
    (triggeredCheckout ||
      (Boolean(explicitOrderType) && cartSnapshot.length > 0 && !hasIncompleteQueue) ||
      (flow.inCheckout &&
        !flow.hasSeenSummary &&
        (Boolean(activePayChoice) ||
          hasPhoneUpdate ||
          Boolean(inlineName) ||
          isGpsActionAck ||
          /(?:detect\s+(?:my\s+)?location|gps|skip\s+phone|phone\s+skip)/i.test(transcript))));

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
    // Auto-set natural default payment method for ALL 3 order types — NEVER force a "Cash या UPI?" question!
    if (explicitOrderType === "DINE_IN") {
      flow.paymentMethod = "COUNTER_CASH_OR_UPI";
      flow.paymentMethodConfirmed = true;
    } else if (explicitOrderType === "PICKUP") {
      const explicitPay = detectExplicitPaymentChoice(transcript, "PICKUP");
      flow.paymentMethod = explicitPay ?? "PICKUP_PAY_AT_COUNTER";
      flow.paymentMethodConfirmed = true;
    } else if (explicitOrderType === "DELIVERY") {
      const explicitPay = detectExplicitPaymentChoice(transcript, "DELIVERY");
      flow.paymentMethod = explicitPay ?? "COD";
      flow.paymentMethodConfirmed = true;
    }
    toolCalls.push({ name: "setOrderType", args: { orderType: explicitOrderType } });
  }

  // Monotonically capture explicit customer info from this turn (never overwrite valid fields with empty!)
  const effectiveName = (inlineName ?? customerContext.name ?? customerContext.savedName ?? "").trim();
  const effectivePhone = (hasPhoneUpdate ? extractedPhone! : customerContext.phone ?? "").trim();
  const effectiveAddress = (customerContext.deliveryAddress ?? "").trim();
  const hasValidPhone = INDIAN_MOBILE_REGEX.test(effectivePhone);
  const hasLocation = Boolean(effectiveAddress) && hasValidStoredCoords;

  if (inlineName || hasPhoneUpdate) {
    toolCalls.push({
      name: "setCustomerInfo",
      args: {
        ...(inlineName ? { name: inlineName } : {}),
        ...(hasPhoneUpdate ? { phone: extractedPhone! } : {}),
        ...(flow.orderType ? { orderType: flow.orderType } : {}),
      },
    });
  }

  // ── STEP A: Order Type MUST be explicitly confirmed! ──
  if (!flow.orderTypeConfirmed || !flow.orderType) {
    const reply = "आपको Dine-In चाहिए, या Self Pickup, या फिर Delivery?";
    return {
      intercepted: true,
      checkoutFlow: flow,
      state: "CHECKOUT_TYPE",
      replyTextHindi: reply,
      displayText: reply,
      toolCalls,
      quickChips: ORDER_TYPE_CHIPS,
      needsConfirmation: false,
      requestCustomerModal: true,
      customerModalFields: ["name", "phone"],
      ruleTag: "cf_step_a_ask_order_type",
    };
  }

  // Respect any optional voluntary payment preference spoken by user without ever prompting for it!
  const voluntaryPay = detectExplicitPaymentChoice(transcript, flow.orderType);
  if (voluntaryPay) {
    flow.paymentMethod = voluntaryPay;
    flow.paymentMethodConfirmed = true;
    toolCalls.push({ name: "setCustomerInfo", args: { paymentMethod: voluntaryPay } });
  }

  // ── STEP B: Collect ONLY required customer details (ZERO "Cash या UPI?" interrogation!) ──
  if (flow.orderType === "DELIVERY") {
    if (!flow.paymentMethod) {
      flow.paymentMethod = "COD";
    }
    flow.paymentMethodConfirmed = true;
    if (!hasLocation) {
      flow.customerInfoCollected = false;
      const reply = isGpsActionAck
        ? "अभी लोकेशन नहीं मिली जी — browser permission allow करके GPS बटन दोबारा दबा दीजिए, या पता बोल दीजिए।"
        : "डिलीवरी के लिए अपनी लोकेशन बता दीजिए, या स्क्रीन पर GPS बटन दबा दीजिए।";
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
        ruleTag: isGpsActionAck ? "cf_step_b_delivery_gps_retry" : "cf_step_b_delivery_gps",
      };
    }
    if (!effectiveName) {
      flow.customerInfoCollected = false;
      const reply = isGpsActionAck
        ? `बढ़िया! लोकेशन मिल गई (${effectiveAddress})। अब बताइए, आपका नाम क्या है?`
        : "आपका नाम क्या है?";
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
        customerModalFields: hasValidPhone ? ["name"] : ["name", "phone"],
        ruleTag: "cf_step_b_delivery_name",
      };
    }
    if (!hasValidPhone) {
      flow.customerInfoCollected = false;
      const reply = `धन्यवाद ${effectiveName} जी! कृपया 10 अंकों का मोबाइल नंबर बता दीजिए।`;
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
        customerModalFields: ["phone"],
        ruleTag: "cf_step_b_delivery_phone",
      };
    }
    flow.customerInfoCollected = true;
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
    if (!flow.paymentMethod) {
      flow.paymentMethod = "PICKUP_PAY_AT_COUNTER";
    }
    flow.paymentMethodConfirmed = true;
    if (!effectiveName && !hasValidPhone) {
      flow.customerInfoCollected = false;
      const reply = "ठीक है, पिकअप के टाइम पेमेंट काउंटर पर कर दीजिएगा। आपका नाम और 10 अंकों का नंबर बता दीजिए।";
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
        ruleTag: "cf_step_b_pickup_name_phone",
      };
    }
    if (!effectiveName) {
      flow.customerInfoCollected = false;
      const reply = "आपका नाम क्या है?";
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
        customerModalFields: hasValidPhone ? ["name"] : ["name", "phone"],
        ruleTag: "cf_step_b_pickup_name",
      };
    }
    if (!hasValidPhone) {
      flow.customerInfoCollected = false;
      const reply = `धन्यवाद ${effectiveName} जी! कृपया 10 अंकों का मोबाइल नंबर बता दीजिए।`;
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
        customerModalFields: ["phone"],
        ruleTag: "cf_step_b_pickup_phone",
      };
    }
    flow.customerInfoCollected = true;
  }

  // ── STEP C: All Required Details Met -> Go Straight to FINAL_SUMMARY! ──
  const subtotal = cartSnapshot.reduce((s, i) => s + i.totalPrice, 0);
  const grandTotal = subtotal + Math.round(subtotal * 0.05);
  flow.hasSeenSummary = true;

  const summaryReply =
    flow.orderType === "DELIVERY"
      ? `अभी ऑनलाइन पेमेंट चालू नहीं है — आप डिलीवरी पर पेमेंट कर दीजिएगा। कुल ₹${grandTotal}, Delivery। स्क्रीन पर समरी है — कन्फ़र्म कर दूँ?`
      : flow.orderType === "PICKUP"
        ? `ठीक है, पिकअप के टाइम पेमेंट काउंटर पर कर दीजिएगा। कुल ₹${grandTotal}, Pickup। स्क्रीन पर समरी है — कन्फ़र्म कर दूँ?`
        : `ठीक है, पेमेंट काउंटर पर कर दीजिएगा। कुल ₹${grandTotal}, Dine-In। स्क्रीन पर समरी है — कन्फ़र्म कर दूँ?`;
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
