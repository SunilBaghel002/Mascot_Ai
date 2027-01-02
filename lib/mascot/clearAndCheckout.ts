import type {
  MascotOrderType,
  MascotPaymentMethod,
  MascotQuickChip,
} from "@/types/mascot";

// Full clear-cart commands (Hindi / Hinglish / English)
// STRICT: Bare "नहीं" / "कुछ नहीं चाहिए" (declining an upsell or topping!) MUST NEVER wipe the cart!
const CLEAR_CART_EXACT_REGEX =
  /(?:\b(?:clear\s+(?:my\s+)?cart|empty\s+(?:my\s+)?cart|cart\s+(?:ko\s+)?(?:bilkul\s+)?(?:empty|khali|clear|saaf)\s*(?:kar\s*do|karo)?|sab\s+(?:kuch\s+)?(?:hata|delete|remove|cancel|saaf)\s*(?:kar\s*do|karo|do)|order\s+cancel\s*(?:kar\s*do|karo)?|cancel\s+(?:my\s+)?order|start\s+over|reset\s+(?:my\s+)?(?:cart|order))\b|कार्ट\s*(?:को\s*)?(?:बिल्कुल\s*)?(?:खाली|empty|क्लियर|साफ़|साफ)\s*(?:कर\s*दो|करो|कर\s*दीजिए)?|सब\s*(?:कुछ\s*)?(?:हटा|डिलीट|कैंसल|साफ़|साफ)\s*(?:कर\s*दो|दो|करो|कर\s*दीजिए)|नया\s*ऑर्डर\s*शुरू\s*करो|ऑर्डर\s*कैंसल\s*(?:कर\s*दो|करो|कर\s*दीजिए))/i;

// "Keep only X / wipe everything else and just give me X"
// STRICT: Bare "मुझे बस आलू टिक्की बर्गर चाहिए" MUST NEVER wipe the cart!
const KEEP_ONLY_PATTERNS: readonly RegExp[] = [
  /(?:baaki\s+sab\s+(?:hata|remove|delete|cancel)\s*(?:do|kar\s*do)?[\s,]+(?:sirf|bas|only)\s+)(.+?)(?:\s+(?:chahiye|de\s*do|kar\s*do|rakho|bas|pizza))?$/i,
  /(?:clear\s+everything\s+(?:and\s+)?(?:just\s+)?(?:give\s+me|order|add)\s+(?:a\s+|an\s+|1\s+)?)(.+)$/i,
  /(?:बाकी\s+सब\s+हटा\s+दो[\s,]+(?:सिर्फ़|सिर्फ|बस)\s+)(.+?)(?:\s+चाहिए|\s+दे\s+दो|\s+कर\s+दो|[।]|$)/i,
  /(?:only\s+keep\s+)(.+?)(?:\s*,?\s*(?:nothing\s+else|aur\s+kuch\s+mat\s+do)|$)/i,
];

/**
 * Returns the isolated item request if the user said "keep only X / wipe everything else",
 * otherwise null.
 */
export function extractKeepOnlyOrderText(transcript: string): string | null {
  const clean = transcript.replace(/[!.]+$/g, "").trim();
  if (!clean) return null;
  const hasWipeCue =
    /(?:baaki\s+sab\s+(?:hata|remove|delete)|बाकी\s+सब\s+हटा|clear\s+everything|only\s+keep)/i.test(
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

export const DECLINE_CONFIRMATION_REPLY_HINDI =
  "ठीक है, अभी कन्फ़र्म नहीं किया — बताइए कुछ और जोड़ना है, कुछ बदलना है, या ऑर्डर कैंसिल करना है?";

export const POST_CANCEL_CONFIRM_BLOCK_REPLY_HINDI =
  "आपका पिछला ऑर्डर कैंसिल हो चुका है और अभी कार्ट खाली है — बताइए, क्या नया ऑर्डर शुरू करें?";

const DECLINE_CONFIRMATION_REGEX =
  /^\s*(?:nahi|nahin|nhi|no|nope|naa|ruko|rukiye|wait|hold\s+on|stop|abhi\s+nahi|confirm\s+mat\s+kar(?:o|na)?|mat\s+kar(?:o|na)?|ek\s+minute|ek\s+second|not\s+yet|don'?t\s+confirm|नहीं|नही|रुको|रुकिए|अभी\s+नहीं|कन्फ़र्म\s+मत\s+कर(?:ो|ना)?|मत\s+कर(?:ो|ना)?|एक\s+मिनट|एक\s+सेकंड)\s*[.!।?,]*$/i;

/**
 * Returns true when the user declines/pauses confirmation at FINAL_SUMMARY
 * (e.g. "नहीं", "no", "ruko", "wait", "abhi nahi") WITHOUT asking to cancel/empty the cart!
 */
export function isDeclineConfirmation(transcript: string): boolean {
  const clean = transcript.trim();
  if (!clean) return false;
  if (CLEAR_CART_EXACT_REGEX.test(clean)) return false;
  return DECLINE_CONFIRMATION_REGEX.test(clean);
}

/**
 * Returns true ONLY for explicit cancel/empty-cart orders (NEVER bare "नहीं"!).
 */
export function isExplicitCancelOrder(transcript: string): boolean {
  return isClearCartCommand(transcript);
}

/**
 * High-priority deterministic check for clear-cart commands.
 * Runs BEFORE customizationQueue & multiItemCatcher so zombie queue cards can NEVER hijack it!
 */
export function isClearCartCommand(transcript: string): boolean {
  const clean = transcript.trim();
  if (!clean) return false;
  // Bare "नहीं" / "no" is NEVER a cancel/clear-cart command!
  if (DECLINE_CONFIRMATION_REGEX.test(clean)) return false;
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
      replyHindi: "अभी ऑनलाइन पेमेंट चालू नहीं है — आप डिलीवरी पर पेमेंट कर दीजिएगा।",
      chips: [],
      needsUserChoice: false,
      defaultMethod: "COD",
    };
  }
  // PICKUP
  return {
    replyHindi: "ठीक है, पिकअप के टाइम पेमेंट काउंटर पर कर दीजिएगा।",
    chips: [],
    needsUserChoice: false,
    defaultMethod: "PICKUP_PAY_AT_COUNTER",
  };
}
