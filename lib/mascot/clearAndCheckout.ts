import type {
  MascotOrderType,
  MascotPaymentMethod,
  MascotQuickChip,
} from "@/types/mascot";

// Full clear-cart commands (Hindi / Hinglish / English)
const CLEAR_CART_EXACT_REGEX =
  /(?:\b(?:clear\s+(?:my\s+)?cart|empty\s+(?:my\s+)?cart|cart\s+(?:ko\s+)?(?:bilkul\s+)?(?:empty|khali|clear|saaf)\s*(?:kar\s*do|karo)?|sab\s+(?:kuch\s+)?(?:hata|delete|remove|cancel|saaf)\s*(?:kar\s*do|karo)?|order\s+cancel\s*(?:kar\s*do|karo)?|cancel\s+(?:my\s+)?order|kuch\s+nahi\s+chahiye|start\s+over|reset\s+(?:cart|order))\b|कार्ट\s*(?:को\s*)?(?:बिल्कुल\s*)?(?:खाली|empty|क्लियर|साफ़)\s*(?:कर\s*दो|करो)|कुछ\s+नहीं\s+चाहिए|सब\s*(?:कुछ\s*)?(?:हटा|डिलीट|कैंसल)\s*(?:कर\s*दो|करो)|नया\s*ऑर्डर\s*शुरू\s*करो|ऑर्डर\s*कैंसल\s*(?:कर\s*दो|करो))/i;

// "Keep only X / wipe everything else and just give me X"
const KEEP_ONLY_PATTERNS: readonly RegExp[] = [
  /(?:baaki\s+sab\s+(?:hata|remove|delete|cancel)\s*(?:do|kar\s*do)?[\s,]+(?:sirf|bas|only)\s+)(.+?)(?:\s+(?:chahiye|de\s*do|kar\s*do|rakho|bas|pizza))?$/i,
  /(?:clear\s+everything\s+(?:and\s+)?(?:just\s+)?(?:give\s+me|order|add)\s+(?:a\s+|an\s+|1\s+)?)(.+)$/i,
  /(?:mujhe\s+bas\s+itna\s+hi\s+kar\s*do\s+ki\s+)(.+?)(?:\s+chahiye|\s+bas|\s+aur\s+kuch\s+mat\s+do|[,।]|$)/i,
  /(?:मुझे\s+बस\s+(?:इतना\s+ही\s+कर\s+दो\s+कि\s+)?)(.+?)(?:\s+चाहिए|\s+बस|\s+और\s+कुछ\s+मत\s+दो|[,।]|$)/i,
  /(?:बाकी\s+सब\s+हटा\s+दो[\s,]+(?:सिर्फ़|सिर्फ|बस)\s+)(.+?)(?:\s+चाहिए|\s+दे\s+दो|\s+कर\s+दो|[।]|$)/i,
  /(?:only\s+keep\s+|just\s+give\s+me\s+(?:a\s+|1\s+)?)(.+?)(?:\s*,?\s*(?:nothing\s+else|aur\s+kuch\s+mat\s+do)|$)/i,
];

/**
 * Returns the isolated item request if the user said "keep only X / wipe everything else",
 * otherwise null.
 */
export function extractKeepOnlyOrderText(transcript: string): string | null {
  const clean = transcript.replace(/[!.]+$/g, "").trim();
  if (!clean) return null;
  const hasWipeCue =
    /(?:aur\s+kuch\s+mat\s+do|और\s+कुछ\s+मत\s+दो|baaki\s+sab\s+(?:hata|remove|delete)|बाकी\s+सब\s+हटा|clear\s+everything|nothing\s+else|mujhe\s+bas\s+.*chahiye|मुझे\s+बस\s+.*चाहिए|only\s+keep)/i.test(
      clean
    );
  if (!hasWipeCue) return null;
  for (const re of KEEP_ONLY_PATTERNS) {
    const m = clean.match(re);
    const extracted = m?.[1]
      ?.replace(/\b(?:aur\s+kuch\s+mat\s+do|nothing\s+else|bas|sirf|chahiye|please|ji)\b/gi, "")
      .replace(/[,।]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (extracted && extracted.length >= 3) {
      return extracted;
    }
  }
  return null;
}

/**
 * High-priority deterministic check for clear-cart commands.
 * Runs BEFORE customizationQueue & multiItemCatcher so zombie queue cards can NEVER hijack it!
 */
export function isClearCartCommand(transcript: string): boolean {
  const clean = transcript.trim();
  if (!clean) return false;
  // Don't treat "keep only Margherita" as a pure wipe — handled by extractKeepOnlyOrderText
  if (extractKeepOnlyOrderText(clean)) return false;
  return CLEAR_CART_EXACT_REGEX.test(clean);
}

export const CLEAR_CART_REPLY_HINDI =
  "जी, कार्ट खाली कर दी! कुछ और ऑर्डर करना हो तो बताइए।";

export const CLEAR_CART_CHIPS: MascotQuickChip[] = [
  { id: "cc-pizza", label: "Pizza Dikhao", value: "Pizza dikhao" },
  { id: "cc-burger", label: "Burger Dikhao", value: "Burger dikhao" },
  { id: "cc-drinks", label: "Drinks Dikhao", value: "Cold drinks dikhao" },
];

export const PAYMENT_METHOD_LABEL_HINDI: Record<MascotPaymentMethod, string> = {
  COUNTER_CASH_OR_UPI: "काउंटर पर Cash या UPI",
  COD: "Cash on Delivery",
  UPI_ON_DELIVERY: "UPI on Delivery",
  PICKUP_PAY_AT_COUNTER: "पिकअप के समय काउंटर पर",
  PICKUP_PAY_NOW_UPI_NUMBER: "अभी नंबर/UPI पर",
};

/**
 * Detects explicit order-type-specific payment choice from customer speech/chips.
 */
export function detectPaymentMethodChoice(
  transcript: string,
  orderType?: MascotOrderType
): MascotPaymentMethod | null {
  const lower = transcript.trim().toLowerCase();
  if (!lower) return null;

  if (orderType === "DINE_IN") {
    return "COUNTER_CASH_OR_UPI";
  }

  if (orderType === "DELIVERY") {
    if (/(?:\bupi\b|online|gpay|phonepe|paytm|यूपीआई)/i.test(lower)) {
      return "UPI_ON_DELIVERY";
    }
    if (/(?:\bcod\b|\bcash\b|कैश|नकद)/i.test(lower)) {
      return "COD";
    }
    return null;
  }

  if (orderType === "PICKUP") {
    if (/(?:abhi|advance|number|upi|अभी|एडवांस|नंबर|यूपीआई)/i.test(lower)) {
      return "PICKUP_PAY_NOW_UPI_NUMBER";
    }
    if (/(?:counter|pickup\s+ke\s+time|aakar|baad\s+mein|cash|काउंटर|आकर|कैश)/i.test(lower)) {
      return "PICKUP_PAY_AT_COUNTER";
    }
    return null;
  }

  return null;
}

/**
 * Returns the exact 1-sentence checkout payment prompt & quick chips for each orderType.
 */
export function buildCheckoutPaymentPrompt(orderType: MascotOrderType): {
  replyHindi: string;
  chips: MascotQuickChip[];
  needsUserChoice: boolean;
  defaultMethod?: MascotPaymentMethod;
} {
  if (orderType === "DINE_IN") {
    return {
      replyHindi: "ठीक है, पेमेंट काउंटर पर कर दीजिएगा।",
      chips: [],
      needsUserChoice: false,
      defaultMethod: "COUNTER_CASH_OR_UPI",
    };
  }
  if (orderType === "DELIVERY") {
    return {
      replyHindi: "डिलीवरी पर Cash करेंगे या UPI?",
      chips: [
        { id: "pay-cod", label: "Cash on Delivery", value: "Cash on Delivery" },
        { id: "pay-upi-del", label: "UPI on Delivery", value: "UPI on Delivery" },
      ],
      needsUserChoice: true,
    };
  }
  // PICKUP
  return {
    replyHindi: "पिकअप पर काउंटर पे पेमेंट करेंगे या अभी UPI से?",
    chips: [
      { id: "pay-pk-counter", label: "Counter Par Pickup Ke Time", value: "Counter par pickup ke time" },
      { id: "pay-pk-upi", label: "Abhi Number/UPI Par", value: "Abhi number UPI par" },
    ],
    needsUserChoice: true,
  };
}
