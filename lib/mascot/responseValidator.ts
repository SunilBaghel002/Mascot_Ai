import type { LiveMenuContext } from "./menuContext";
import { formatPhoneForSpeech, sanitizeTextForTTS } from "./normalizer";
import synonyms from "./synonyms.json";
import type {
  MascotChatRequest,
  MascotChatResponse,
  MascotMood,
  MascotToolCall,
} from "@/types/mascot";

/**
 * Exact verbatim Rule 6 payment honesty reply from Prompt 3.2 / PRD.
 */
export const PAYMENT_HONESTY_REPLY =
  "अभी वेबसाइट पर ऑनलाइन पेमेंट नहीं है — आप काउंटर पर (या डिलीवरी पर) Cash या UPI से पे कर सकते हैं।";

export const CUSTOMER_INFO_ASK_HINDI =
  "आपका नाम और 10 अंकों का फ़ोन नंबर क्या है?";

const PAYMENT_QUESTION_REGEX =
  /(razorpay|google\s*pay|gpay|phonepe|paytm|online\s*pay|credit\s*card|debit\s*card|net\s*banking|abhi\s+pay|payment\s+kaise|kaise\s+pay|ऑनलाइन\s+पेमेंट|कार्ड\s+से|पेटीएम|फोनपे|गूगल\s*पे|upi\s*(?:se\s*)?(?:abhi|kar\s*sakt|chal|hai\s*kya|online|\?))/i;

const PAYMENT_PREFERENCE_ANSWER_REGEX =
  /^\s*(?:main\s+|hum\s+)?(cash|upi|cod|cash\s+on\s+delivery|cash\s+dunga|cash\s+se|upi\s+se|upi\s+karunga|counter\s+pe\s+cash|counter\s+pe\s+upi|कैश|यूपीआई)\b/i;

export function isPaymentPreferenceAnswer(transcript: string): boolean {
  return PAYMENT_PREFERENCE_ANSWER_REGEX.test(transcript.trim());
}

export function isPaymentQuestion(transcript: string): boolean {
  const lower = transcript.trim().toLowerCase();
  // Answering "Cash" or "UPI" (at counter / delivery) is a preference choice, NOT an online payment question
  if (isPaymentPreferenceAnswer(lower) && !/(online|abhi|website|razorpay|\?)/i.test(lower)) {
    return false;
  }
  return PAYMENT_QUESTION_REGEX.test(lower);
}

const SKIP_PHONE_REGEX =
  /(number\s+nahi|phone\s+nahi|skip\s+phone|skip|bina\s+number|नंबर\s+नहीं|फ़ोन\s+नहीं|बिना\s+नंबर)/i;

const CATEGORY_ASK_REGEX =
  /(dikhao|dikhaiye|batao|bataiye|chahiye|dekhna|kya\s+hai|list|menu|दिखाओ|दिखाइए|चाहिए|देखना|मेनू|क्या\s+है)/i;

const STANDALONE_PHONE_REGEX = /(?<!\d)([6-9]\d{9})(?!\d)/g;

export interface RuleEnforcementResult {
  response: MascotChatResponse;
  rulesApplied: string[];
}

/**
 * Rule 1: Keep spoken replies short & punchy (max 2 sentences, well under 400 chars).
 */
export function enforceShortReply(text: string, maxSentences = 2, maxChars = 260): { text: string; trimmed: boolean } {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return { text: "", trimmed: false };

  // Protect common abbreviations (incl., e.g., i.e., rs., approx., vs., mr., ms., dr., no.)
  // and decimal numbers from false sentence splits!
  const protectedText = clean
    .replace(/\b(incl|e\.g|i\.e|rs|approx|vs|mr|mrs|ms|dr|no|govt)\./gi, (m) =>
      m.replace(/\./g, "\u0000")
    )
    .replace(/(\d)\.(\d)/g, "$1\u0000$2");

  const sentences = protectedText
    .split(/(?<=[।!?])\s+|(?<=\.)\s+(?=\S)/)
    .map((s) => s.replace(/\u0000/g, ".").trim())
    .filter(Boolean);

  let result =
    sentences.length > maxSentences
      ? sentences.slice(0, maxSentences).join(" ")
      : clean;
  let trimmed = sentences.length > maxSentences;

  if (result.length > maxChars) {
    const sliced = result.slice(0, maxChars);
    const lastBoundary = Math.max(
      sliced.lastIndexOf("।"),
      sliced.lastIndexOf("!"),
      sliced.lastIndexOf("?"),
      sliced.lastIndexOf(" ")
    );
    result = (lastBoundary > maxChars * 0.5 ? sliced.slice(0, lastBoundary) : sliced).trim();
    trimmed = true;
  }

  return { text: result, trimmed };
}

/**
 * Rule 2: Detects category browsing intent via synonyms.json and returns
 * the matching live DB category slug when present.
 */
export function detectRequestedCategorySlug(
  transcript: string,
  menuContext: LiveMenuContext
): string | null {
  const lower = transcript.trim().toLowerCase();
  if (!lower) return null;

  // Match against live categories first
  for (const cat of menuContext.categories) {
    const slug = cat.slug.toLowerCase();
    const name = cat.name.toLowerCase();
    if (lower.includes(slug) || lower.includes(name)) {
      return cat.slug;
    }
  }

  // Match against Hinglish synonym dictionary
  for (const [canonical, aliases] of Object.entries(synonyms.categories)) {
    const hit = aliases.some((alias) => lower.includes(alias.toLowerCase()));
    if (!hit) continue;

    const liveMatch = menuContext.categories.find(
      (c) =>
        c.slug.toLowerCase().includes(canonical) ||
        c.name.toLowerCase().includes(canonical)
    );
    if (liveMatch) return liveMatch.slug;
  }

  return null;
}

/**
 * Rule 4: Collects every authoritative ₹ amount permitted in the current turn's reply.
 */
export function collectAllowedPrices(
  menuContext: LiveMenuContext,
  cartSnapshot: MascotChatRequest["cartSnapshot"],
  toolCalls: MascotToolCall[],
  maxPriceFilter?: number
): Set<number> {
  const allowed = new Set<number>([0, 5]); // 5% GST / ₹0 fee references

  for (const item of menuContext.items) {
    allowed.add(Math.round(item.basePrice));
    allowed.add(Math.round(item.displayPrice));
    allowed.add(Math.round(item.originalDisplayPrice));
    if (item.discount?.type === "flat") {
      allowed.add(Math.round(item.discount.value));
    }
    for (const v of item.variants) {
      allowed.add(Math.round(v.price));
      allowed.add(Math.round(v.originalPrice));
    }
    for (const a of item.addOns) {
      allowed.add(Math.round(a.price));
    }
  }

  let cartSubtotal = 0;
  for (const ci of cartSnapshot) {
    allowed.add(Math.round(ci.unitPrice));
    allowed.add(Math.round(ci.totalPrice));
    cartSubtotal += ci.totalPrice;
    for (const a of ci.addOns) {
      allowed.add(Math.round(a.price));
    }
  }

  const cartGstRound = Math.round(cartSubtotal * 0.05);
  const cartGstExact = Math.round(cartSubtotal * 0.05 * 100) / 100;
  allowed.add(Math.round(cartSubtotal));
  allowed.add(cartGstRound);
  allowed.add(Math.round(cartGstExact));
  allowed.add(Math.round(cartSubtotal + cartGstRound));
  allowed.add(Math.round(cartSubtotal + cartGstExact));

  for (const tc of toolCalls) {
    if (tc.name === "addToCart") {
      const addOnSum = (tc.args.addOns ?? []).reduce(
        (s, a) => s + a.price * a.quantity,
        0
      );
      const unitTotal = tc.args.authoritativeUnitPrice + addOnSum;
      const lineTotal = unitTotal * tc.args.quantity;
      allowed.add(Math.round(tc.args.authoritativeUnitPrice));
      allowed.add(Math.round(unitTotal));
      allowed.add(Math.round(lineTotal));
      allowed.add(Math.round(cartSubtotal + lineTotal));
    }
  }

  if (maxPriceFilter) {
    allowed.add(Math.round(maxPriceFilter));
  }

  return allowed;
}

function findUnverifiedPricesInReply(
  reply: string,
  allowedPrices: Set<number>
): number[] {
  const regex = /(?:₹\s*(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*रुपये)/g;
  const bad: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(reply)) !== null) {
    const rawNum = Number(match[1] ?? match[2]);
    if (!Number.isFinite(rawNum)) continue;
    if (!allowedPrices.has(Math.round(rawNum))) {
      bad.push(rawNum);
    }
  }
  return bad;
}

function buildAuthoritativePriceReply(
  toolCalls: MascotToolCall[],
  cartSnapshot: MascotChatRequest["cartSnapshot"]
): string {
  const addCall = toolCalls.find((t) => t.name === "addToCart");
  if (addCall) {
    const addOnSum = (addCall.args.addOns ?? []).reduce(
      (s, a) => s + a.price * a.quantity,
      0
    );
    const lineTotal =
      (addCall.args.authoritativeUnitPrice + addOnSum) * addCall.args.quantity;
    return `जी, ${addCall.args.quantity} ${addCall.args.itemName} कार्ट में जोड़ दिया गया है (${lineTotal} रुपये)। कुछ और चाहिए या checkout करें?`;
  }

  const subtotal = cartSnapshot.reduce((s, i) => s + i.totalPrice, 0);
  if (subtotal > 0) {
    const gst = Math.round(subtotal * 0.05);
    return `आपके कार्ट का अभी का टोटल ${subtotal} रुपये और 5% GST मिलाकर ${subtotal + gst} रुपये है।`;
  }

  return "जी, असली कीमतें हमारे लाइव मेनू पर दिख रही हैं। बताइए क्या ऑर्डर करना पसंद करेंगे?";
}

/**
 * Deterministic enforcement of ALL 7 Mandatory Conversational Rules (Prompt 3.2):
 * 1. Short & punchy (max 2 sentences)
 * 2. Exact category filtering (`filterMenu`)
 * 3. Variants & add-ons first (direct `addToCart` + happy_cart when none)
 * 4. Authoritative price verification (no hallucinated ₹ values)
 * 5. Name + grouped 10-digit phone + order type / Dine-In optional phone reminder
 * 6. Payment honesty (handled pre-LLM & verified here)
 * 7. Dual-script clean output (`replyTextHindi` for TTS, `displayText` caption)
 */
export function enforceConversationalRules(params: {
  request: MascotChatRequest;
  response: MascotChatResponse;
  menuContext: LiveMenuContext;
}): RuleEnforcementResult {
  const { request, menuContext } = params;
  const rulesApplied: string[] = [];
  let toolCalls = [...params.response.toolCalls];
  let replyHindi = params.response.replyTextHindi;
  let displayText = params.response.displayText;
  let mood: MascotMood = params.response.mood;

  // Rule 6 — Payment Honesty (guaranteed verbatim reply)
  if (isPaymentQuestion(request.transcript)) {
    rulesApplied.push("rule6_payment_honesty");
    return {
      rulesApplied,
      response: {
        ...params.response,
        replyTextHindi: sanitizeTextForTTS(PAYMENT_HONESTY_REPLY),
        displayText: PAYMENT_HONESTY_REPLY,
        mood: "speaking",
        toolCalls: [],
        needsConfirmation: false,
      },
    };
  }

  // Rule 2 — Exact Category Filtering
  const requestedSlug = detectRequestedCategorySlug(request.transcript, menuContext);
  const alreadyActingOnMenuOrItem = toolCalls.some(
    (t) =>
      t.name === "filterMenu" ||
      t.name === "openItemOptions" ||
      t.name === "addToCart" ||
      t.name === "showOrderSummary" ||
      t.name === "submitOrderToPOS"
  );
  if (
    requestedSlug &&
    !alreadyActingOnMenuOrItem &&
    CATEGORY_ASK_REGEX.test(request.transcript)
  ) {
    toolCalls = [
      { name: "filterMenu", args: { categorySlug: requestedSlug } },
      ...toolCalls,
    ];
    rulesApplied.push("rule2_filter_menu");
  }

  // Rule 3 — Celebrate immediately when zero-option item is added directly
  const addedItem = toolCalls.find((t) => t.name === "addToCart");
  if (addedItem) {
    const dbItem = menuContext.items.find((i) => i.id === addedItem.args.menuItemId);
    if (dbItem && !dbItem.hasCustomization && mood !== "happy_cart") {
      mood = "happy_cart";
      rulesApplied.push("rule3_happy_cart_no_variants");
    }
  }

  // Rule 4 — Verify any spoken ₹ / रुपये prices match real DB/cart amounts
  const maxPriceFilter = toolCalls.find((t) => t.name === "filterMenu")?.args.maxPrice;
  const allowedPrices = collectAllowedPrices(
    menuContext,
    request.cartSnapshot,
    toolCalls,
    maxPriceFilter
  );
  const badPrices = findUnverifiedPricesInReply(replyHindi, allowedPrices);
  if (badPrices.length > 0) {
    replyHindi = buildAuthoritativePriceReply(toolCalls, request.cartSnapshot);
    displayText = replyHindi;
    rulesApplied.push(`rule4_price_corrected:${badPrices.join(",")}`);
  }

  // Rule 5 — Dine-In optional phone gentle reminder + grouped 10-digit phone readback
  if (
    request.customerContext.orderType === "DINE_IN" &&
    SKIP_PHONE_REGEX.test(request.transcript)
  ) {
    replyHindi =
      "कोई बात नहीं जी, Dine In ऑर्डर के लिए फ़ोन नंबर optional है। बस आपका नाम बता दीजिए या बिल कन्फ़र्म कीजिए।";
    displayText = replyHindi;
    rulesApplied.push("rule5_dinein_optional_phone");
  }

  const infoCall = toolCalls.find((t) => t.name === "setCustomerInfo");
  if (
    infoCall?.args.phone &&
    infoCall.args.phone !== request.customerContext.phone
  ) {
    const grouped = formatPhoneForSpeech(infoCall.args.phone);
    if (!replyHindi.includes(grouped)) {
      replyHindi = `जी, मैंने आपका नंबर ${grouped} सेव कर लिया है। क्या ये सही है?`;
      displayText = `Number saved: ${grouped}. Kya ye sahi hai?`;
      rulesApplied.push("rule5_grouped_phone_readback");
    }
  } else if (STANDALONE_PHONE_REGEX.test(replyHindi)) {
    replyHindi = replyHindi.replace(STANDALONE_PHONE_REGEX, (m) =>
      formatPhoneForSpeech(m)
    );
    rulesApplied.push("rule5_grouped_phone_format");
  }

  // Rule 1 — Short & Punchy (max 2 sentences, <= 260 chars target for TTS)
  const shortHindi = enforceShortReply(replyHindi, 2, 260);
  if (shortHindi.trimmed) {
    replyHindi = shortHindi.text;
    rulesApplied.push("rule1_short_reply");
  }
  const shortDisplay = enforceShortReply(displayText, 2, 280);
  if (shortDisplay.trimmed) {
    displayText = shortDisplay.text;
  }

  // Rule 7 — Dual-Script Output Hygiene (clean Devanagari TTS + readable caption)
  const sanitizedHindi = sanitizeTextForTTS(replyHindi);
  if (sanitizedHindi !== replyHindi) {
    rulesApplied.push("rule7_tts_sanitized");
  }

  return {
    rulesApplied,
    response: {
      ...params.response,
      replyTextHindi: sanitizedHindi,
      displayText: displayText.trim(),
      mood,
      toolCalls,
    },
  };
}
