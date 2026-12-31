import { buildISTGreetingReply } from "./greetingCache";
import type { LiveMenuContext, MenuContextCategory } from "./menuContext";
import type { ConversationState } from "./schemas";
import { MascotChatResponseSchema } from "./schemas";
import { PAYMENT_HONESTY_REPLY } from "./responseValidator";
import type {
  MascotCartItemSnapshot,
  MascotChatRequest,
  MascotChatResponse,
  MascotOrderType,
  MascotQuickChip,
  MascotToolCall,
} from "@/types/mascot";

export type FastPathIntent =
  | "category_filter"
  | "order_type"
  | "payment_info"
  | "checkout_trigger"
  | "greeting";

export interface FastPathResult {
  intent: FastPathIntent;
  response: MascotChatResponse;
  nextState: ConversationState;
  hasSeenSummary: boolean;
  requestCustomerModal?: boolean;
  customerModalFields?: ("name" | "phone" | "address" | "gps")[];
}

// Reject any utterance containing multi-item conjunctions, quantities, customizations, or negations
const COMPLEX_UTT_REJECT_REGEX =
  /(?:\b(?:aur|and|saath|with|plus|without|bina|medium|large|small|regular|double|cheese|dip|extra|hata|remove|delete|cancel|change|edit|badl|nahi|nahin|nhi|free|discount|coupon|off|price|kitne|kitna|under|andar|budget|veg|non[\s-]*veg|spicy|compare|fark|kya\s+hai|available)\b|और|साथ|बिना|मीडियम|लार्ज|स्मॉल|चीज़|हटा|नहीं|मुफ़्त|डिस्काउंट|कितने|कितना|फ़र्क|उपलब्ध|\d)/i;

const CATEGORY_ALIAS_SLUGS: ReadonlyArray<{ patterns: RegExp; slugs: string[]; labelHi: string }> = [
  {
    patterns: /^(?:pizza|pizzas|piza|pijja|पिज़्ज़ा|पिज्जा)(?:\s+(?:dikhao|dikhaiye|menu|list|options?|dekhna\s+hai|दिखाओ|दिखाइए|मेनू))?$/i,
    slugs: ["pizza", "pizzas", "veg-pizza"],
    labelHi: "पिज़्ज़ा",
  },
  {
    patterns: /^(?:burger|burgers|burgur|बर्गर)(?:\s+(?:dikhao|dikhaiye|menu|list|options?|dekhna\s+hai|दिखाओ|दिखाइए|मेनू))?$/i,
    slugs: ["burgers", "burger"],
    labelHi: "बर्गर",
  },
  {
    patterns: /^(?:drinks?|cold\s+drinks?|beverages?|thanda|soda|ड्रिंक्स?|कोल्ड\s+ड्रिंक्स?|ठंडा)(?:\s+(?:dikhao|dikhaiye|menu|list|options?|dekhna\s+hai|दिखाओ|दिखाइए|मेनू))?$/i,
    slugs: ["beverages", "drinks", "cold-drinks"],
    labelHi: "ठंडे ड्रिंक्स",
  },
  {
    patterns: /^(?:sides?|snacks?|starters?|साइड्स?|स्नैक्स)(?:\s+(?:dikhao|dikhaiye|menu|list|options?|dekhna\s+hai|दिखाओ|दिखाइए|मेनू))?$/i,
    slugs: ["sides", "snacks"],
    labelHi: "साइड्स",
  },
];

const ORDER_TYPE_EXACT: ReadonlyArray<{ pattern: RegExp; orderType: MascotOrderType }> = [
  { pattern: /^(?:dine[\s-]*in|yahi\s+khana\s+hai|cafe\s+mein|table|डाइन[\s-]*इन)$/i, orderType: "DINE_IN" },
  { pattern: /^(?:self[\s-]*pickup|pickup|take[\s-]*away|takeaway|khud\s+le\s+jaunga|सेल्फ\s*पिकअप|पिकअप)$/i, orderType: "PICKUP" },
  { pattern: /^(?:delivery|home\s+delivery|doorstep\s+delivery|ghar\s+bhej\s+do|डिलीवरी|होम\s+डिलीवरी)$/i, orderType: "DELIVERY" },
];

const PAYMENT_EXACT_REGEX =
  /^(?:cash|upi|online\s+payment|card|credit\s+card|debit\s+card|razorpay|payment\s+kaise(?:\s+karein)?|कैश|यूपीआई|ऑनलाइन\s+पेमेंट)$/i;

const CHECKOUT_EXACT_REGEX =
  /^(?:check\s*-?\s*out(?:\s+karo|\s+kar\s+do)?|bas\s+itna\s+hi|order\s+summary(?:\s+dikhao)?|bill\s+dikhao|चेक\s*आउट|बस\s+इतना\s+ही|बिल\s+दिखाओ)$/i;

const GREETING_EXACT_REGEX =
  /^(?:hi|hii|hello|hey|namaste|namaskar|good\s+morning|good\s+afternoon|good\s+evening|हेलो|हाय|नमस्ते|नमस्कार)$/i;

function normalizeInput(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[!.,।?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function findActiveCategory(
  liveMenu: LiveMenuContext,
  candidateSlugs: string[],
  rawNormalized: string
): MenuContextCategory | undefined {
  for (const slug of candidateSlugs) {
    const exact = liveMenu.categories.find((c) => c.slug.toLowerCase() === slug);
    if (exact) return exact;
  }
  // Support UUID-suffixed live DB slugs (e.g. "pizzas-d0f99a5e", "classic-burgers-655556cf", "cold-drink-df88cd4d")
  for (const slug of candidateSlugs) {
    const prefix = liveMenu.categories.find(
      (c) =>
        c.slug.toLowerCase().startsWith(`${slug}-`) ||
        c.name.toLowerCase().trim() === slug
    );
    if (prefix) return prefix;
  }
  for (const slug of candidateSlugs) {
    const partial = liveMenu.categories.find(
      (c) =>
        c.slug.toLowerCase().includes(slug) ||
        c.name.toLowerCase().includes(slug.replace(/-/g, " "))
    );
    if (partial) return partial;
  }
  return liveMenu.categories.find(
    (c) =>
      c.slug.toLowerCase() === rawNormalized ||
      c.name.toLowerCase() === rawNormalized
  );
}

function buildTopItemChips(liveMenu: LiveMenuContext, categorySlug: string): MascotQuickChip[] {
  return liveMenu.items
    .filter((i) => i.categorySlug.toLowerCase() === categorySlug.toLowerCase())
    .slice(0, 3)
    .map((item) => {
      const startPrice =
        item.variants.length > 0
          ? Math.min(...item.variants.map((v) => v.price))
          : item.displayPrice;
      const shortName =
        item.name.length > 44 ? `${item.name.slice(0, 43).trimEnd()}…` : item.name;
      const chipLabel = `${shortName} ₹${startPrice}`.slice(0, 60);
      return {
        id: `fp-item-${item.id.slice(0, 8)}`,
        label: chipLabel,
        value: `${shortName} add karo`,
      };
    });
}

function isOffScheduleCategoryName(liveMenu: LiveMenuContext, candidateSlugs: string[]): boolean {
  return (liveMenu.offScheduleCategories ?? []).some((c) =>
    candidateSlugs.includes(c.slug.toLowerCase())
  );
}

/**
 * Deterministic <5ms fast-path router for pure unambiguous single-intent button taps
 * and navigation commands. Returns null on ANY complex, ambiguous, compound, or
 * off-schedule query so Gemini handles it with full reasoning.
 */
export function tryDeterministicFastPath(params: {
  transcript: string;
  inputSource?: "voice" | "text" | "chip";
  cartSnapshot: MascotCartItemSnapshot[];
  customerContext: MascotChatRequest["customerContext"];
  previousState: ConversationState;
  historyLength: number;
  liveMenu: LiveMenuContext;
  startedAt: number;
}): FastPathResult | null {
  const {
    transcript,
    inputSource = "voice",
    cartSnapshot,
    customerContext,
    previousState,
    historyLength,
    liveMenu,
    startedAt,
  } = params;

  // CRITICAL (Problem 1): NEVER intercept free-form voice or typed sentences with keyword matching!
  // Only explicit UI button clicks (inputSource === "chip") hit the deterministic fast-path.
  if (inputSource !== "chip") return null;

  const clean = normalizeInput(transcript);
  if (!clean) return null;

  // Hard reject anything complex, multi-item, quantity-bearing, or negated
  if (COMPLEX_UTT_REJECT_REGEX.test(clean)) return null;

  const finalize = (
    intent: FastPathIntent,
    payload: Omit<MascotChatResponse, "latencyMs">,
    nextState: ConversationState,
    hasSeenSummary: boolean,
    modal?: { fields: ("name" | "phone" | "address" | "gps")[] }
  ): FastPathResult | null => {
    const candidate: MascotChatResponse = {
      ...payload,
      latencyMs: Date.now() - startedAt,
    };
    const checked = MascotChatResponseSchema.safeParse(candidate);
    if (!checked.success) return null;
    return {
      intent,
      response: checked.data,
      nextState,
      hasSeenSummary,
      ...(modal
        ? { requestCustomerModal: true, customerModalFields: modal.fields }
        : {}),
    };
  };

  // 1. Pure Generic Opening Greeting (only when NO savedName and first turn)
  if (
    historyLength === 0 &&
    !customerContext.savedName &&
    GREETING_EXACT_REGEX.test(clean)
  ) {
    const greeting = buildISTGreetingReply(liveMenu.istTimestamp.hour, undefined);
    const chips: MascotQuickChip[] = liveMenu.categories.slice(0, 3).map((c) => ({
      id: `fp-cat-${c.slug}`,
      label: c.name,
      value: `${c.name} dikhao`,
    }));
    return finalize(
      "greeting",
      {
        replyTextHindi: greeting.text,
        displayText: greeting.text,
        mood: "greeting",
        toolCalls: [],
        quickChips: chips,
        needsConfirmation: false,
      },
      "GREETING",
      false
    );
  }

  // 2. Pure Category Navigation (strictly live active DB categories; skip off-schedule!)
  for (const alias of CATEGORY_ALIAS_SLUGS) {
    if (!alias.patterns.test(clean)) continue;
    if (isOffScheduleCategoryName(liveMenu, alias.slugs)) {
      return null; // Let Gemini / Layer 4 emit off-schedule guidance with hours + alternatives
    }
    const matchedCat = findActiveCategory(liveMenu, alias.slugs, clean);
    if (!matchedCat) return null;

    const isBroadSingleWord = /^(?:pizza|pizzas|piza|pijja|burger|burgers|burgur|momo|momos|drink|drinks|cold\s+drinks?|beverage|beverages|thanda|side|sides|snack|snacks|starters?|pasta|sandwich|पिज़्ज़ा|पिज्जा|बर्गर|मोमो|ड्रिंक्स?|कोल्ड\s+ड्रिंक्स?|ठंडा|साइड्स?|स्नैक्स|पास्ता|सैंडविच)(?:\s+(?:dikhao|dikhaiye|menu|list|options?|chahiye|dekhna(?:\s+hai)?|दिखाओ|दिखाइए|चाहिए|मेनू))?$/i.test(
      clean
    );
    const broadSlug = alias.slugs[0]!.replace(/s$/, "");
    const reply = `ये लीजिए, सभी ${alias.labelHi} स्क्रीन पर दिखा दिए हैं!`;
    const toolCalls: MascotToolCall[] = [
      {
        name: "filterMenu",
        args: isBroadSingleWord
          ? { categorySlug: broadSlug, categoryName: `सभी ${alias.labelHi}` }
          : { categorySlug: matchedCat.slug, categoryName: matchedCat.name },
      },
    ];
    return finalize(
      "category_filter",
      {
        replyTextHindi: reply,
        displayText: reply,
        mood: "speaking",
        toolCalls,
        quickChips: buildTopItemChips(liveMenu, matchedCat.slug),
        needsConfirmation: false,
      },
      "BROWSING",
      false
    );
  }

  // Exact match against any other live active category name/slug
  const exactCat = liveMenu.categories.find(
    (c) =>
      c.slug.toLowerCase() === clean ||
      c.name.toLowerCase() === clean ||
      `${c.name.toLowerCase()} dikhao` === clean ||
      `${c.slug.toLowerCase()} dikhao` === clean
  );
  if (exactCat) {
    const reply = `जी, ये रहे हमारे ${exactCat.name}! कौन सा लेना चाहेंगे?`;
    return finalize(
      "category_filter",
      {
        replyTextHindi: reply,
        displayText: reply,
        mood: "speaking",
        toolCalls: [
          {
            name: "filterMenu",
            args: { categorySlug: exactCat.slug, categoryName: exactCat.name },
          },
        ],
        quickChips: buildTopItemChips(liveMenu, exactCat.slug),
        needsConfirmation: false,
      },
      "BROWSING",
      false
    );
  }

  // 3. Pure Order Type Selection Chips
  for (const ot of ORDER_TYPE_EXACT) {
    if (!ot.pattern.test(clean)) continue;
    const toolCalls: MascotToolCall[] = [
      { name: "setOrderType", args: { orderType: ot.orderType } },
    ];
    const hasPhone = Boolean(customerContext.phone && /^[6-9]\d{9}$/.test(customerContext.phone));
    const hasGps = Boolean(customerContext.hasDeliveryGps && customerContext.deliveryAddress);

    if (ot.orderType === "DINE_IN") {
      const reply = "जी, Dine-In सेट है! क्या आपका नाम बता सकते हैं (फ़ोन नंबर optional है)?";
      return finalize(
        "order_type",
        {
          replyTextHindi: reply,
          displayText: reply,
          mood: "speaking",
          toolCalls,
          quickChips: [
            { id: "fp-sum", label: "📋 Order Summary", value: "Order summary dikhao" },
            { id: "fp-more", label: "➕ Aur Item Add Karo", value: "Menu dikhao" },
          ],
          needsConfirmation: false,
        },
        cartSnapshot.length > 0 ? "COLLECT_CUSTOMER_INFO" : "BROWSING",
        false,
        cartSnapshot.length > 0 && !customerContext.name ? { fields: ["name", "phone"] } : undefined
      );
    }

    if (ot.orderType === "PICKUP") {
      const reply = hasPhone
        ? "जी, Self Pickup सेट है! क्या ऑर्डर समरी दिखा दूँ? (पेमेंट काउंटर पर Cash या UPI से होगी।)"
        : "जी, Self Pickup सेट है! कृपया बॉक्स में अपना नंबर डालिए।";
      return finalize(
        "order_type",
        {
          replyTextHindi: reply,
          displayText: reply,
          mood: "speaking",
          toolCalls,
          quickChips: hasPhone
            ? [
                { id: "fp-sum", label: "📋 Order Summary", value: "Order summary dikhao" },
                { id: "fp-more", label: "➕ Aur Item Add Karo", value: "Menu dikhao" },
              ]
            : [{ id: "fp-di", label: "Dine-In", value: "Dine-In kar do" }],
          needsConfirmation: false,
        },
        "COLLECT_CUSTOMER_INFO",
        false,
        !hasPhone && cartSnapshot.length > 0 ? { fields: ["name", "phone"] } : undefined
      );
    }

    // DELIVERY (strict GPS gate preserved!)
    const needsGps = !hasGps;
    if (needsGps) {
      toolCalls.push({ name: "requestDeliveryLocation", args: {} });
    }
    const reply =
      hasPhone && !needsGps
        ? "जी, Home Delivery सेट है! क्या ऑर्डर समरी दिखा दूँ? (पेमेंट डिलीवरी पर Cash या UPI से होगी।)"
        : "जी, Home Delivery सेट है! कृपया अपना नंबर और लोकेशन डालिए।";
    return finalize(
      "order_type",
      {
        replyTextHindi: reply,
        displayText: reply,
        mood: "speaking",
        toolCalls,
        quickChips: [
          { id: "fp-gps", label: "Detect My Location", value: "Detect my location" },
          { id: "fp-pu", label: "Self Pickup", value: "Self pickup kar do" },
          { id: "fp-di", label: "Dine-In", value: "Dine-In kar do" },
        ],
        needsConfirmation: false,
      },
      "COLLECT_CUSTOMER_INFO",
      false,
      cartSnapshot.length > 0 && (!hasPhone || needsGps)
        ? { fields: ["name", "phone", "address", "gps"] }
        : undefined
    );
  }

  // 4. Pure Payment Honesty Questions / Chips
  // Let "cash" / "upi" alone inside COLLECT_CUSTOMER_INFO fall through to stateMachine so payment preference is persisted cleanly!
  if (PAYMENT_EXACT_REGEX.test(clean) && previousState !== "COLLECT_CUSTOMER_INFO") {
    return finalize(
      "payment_info",
      {
        replyTextHindi: PAYMENT_HONESTY_REPLY,
        displayText: PAYMENT_HONESTY_REPLY,
        mood: "speaking",
        toolCalls: [],
        quickChips:
          cartSnapshot.length > 0
            ? [
                { id: "fp-co", label: "Order Summary", value: "Order summary dikhao" },
                { id: "fp-di", label: "Dine-In", value: "Dine-In kar do" },
                { id: "fp-pu", label: "Self Pickup", value: "Self Pickup kar do" },
              ]
            : liveMenu.categories.slice(0, 3).map((c) => ({
                id: `fp-pc-${c.slug}`,
                label: c.name,
                value: `${c.name} dikhao`,
              })),
        needsConfirmation: false,
      },
      previousState,
      false
    );
  }

  // 5. Pure Checkout Trigger Chip (only when cart non-empty)
  if (CHECKOUT_EXACT_REGEX.test(clean) && cartSnapshot.length > 0) {
    if (!customerContext.orderType) {
      const reply = "जी, ऑर्डर कैसे लेना चाहेंगे — Dine-In, Self Pickup या Delivery?";
      return finalize(
        "checkout_trigger",
        {
          replyTextHindi: reply,
          displayText: reply,
          mood: "speaking",
          toolCalls: [],
          quickChips: [
            { id: "fp-co-di", label: "Dine-In", value: "Dine-In kar do" },
            { id: "fp-co-pu", label: "Self Pickup", value: "Self Pickup kar do" },
            { id: "fp-co-dl", label: "Delivery", value: "Delivery kar do" },
          ],
          needsConfirmation: false,
        },
        "CHECKOUT_TYPE",
        false
      );
    }
    // If orderType + details already present, fall through to stateMachine so payment choice & summary gate run authoritatively
    return null;
  }

  return null;
}
