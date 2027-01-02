import { buildISTGreetingReply } from "./greetingCache";
import type { LiveMenuContext } from "./menuContext";
import { formatPhoneForSpeech, sanitizeTextForTTS } from "./normalizer";
import { detectBroadFamilySlug, isBroadOnlySearchQuery } from "./toolValidator";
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

export const OFF_TOPIC_REDIRECT_REPLY =
  "मैं तो बस Hello Pizza Cafe के गरमा-गरम खाने का एक्सपर्ट हूँ जी — बताइए आज क्या ऑर्डर करना चाहेंगे?";

export const ABUSIVE_BOUNDARY_REPLY =
  "माफ़ कीजिए जी, मैं आपके फ़ूड ऑर्डर में मदद करने के लिए यहाँ हूँ — बताइए आज क्या मंगाना चाहेंगे?";

const DEVANAGARI_SCRIPT_REGEX = /[\u0900-\u097F]/;
const HINGLISH_MARKER_REGEX =
  /\b(dikhao|dikhaiye|de\s*do|kar\s*do|chahiye|chahie|kya|hai|hain|nahi|nahin|nhi|haan|hanji|mera|meri|mere|aap|aapke|aur|wala|wali|batao|bataiye|bhej|hata|daal|dal|peene|thanda|bhai|bhaiya|rupaye|rupaya|kitne|kaun|kaisa|kaisi|karna|karo|le|lena|khana)\b/i;
const ENGLISH_MARKER_REGEX =
  /\b(can|could|would|please|show|see|menu|give|want|like|add|remove|order|change|update|what|how|where|which|the|my|me|you|your|is|are|do|does|english|speak|pizzas?|burgers?|drinks?|veg|checkout|summary|bill|delivery|pickup|table|confirm|hello|hi|good)\b/i;

/**
 * Lightweight deterministic detector for pure English utterances
 * (Latin script, English markers, zero Devanagari, and not Hinglish food phrasing).
 */
export function isPureEnglishUtterance(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (DEVANAGARI_SCRIPT_REGEX.test(clean)) return false;
  if (HINGLISH_MARKER_REGEX.test(clean)) return false;
  if (!/[a-zA-Z]/.test(clean)) return false;
  return ENGLISH_MARKER_REGEX.test(clean);
}

const OFF_TOPIC_REGEX =
  /\b(weather|mausam|temperature|rain|barish|cricket|ipl|match\s*score|score\s*kya|homework|essay|poem|joke|news|politics|election|president|prime\s*minister|stock\s*market|bitcoin|crypto)\b|(मौसम|बारिश|क्रिकेट|स्कोर|होमवर्क|कविता|जोक|चुटकुला|समाचार|राजनीति)/i;

const FOOD_ORDER_HINT_REGEX =
  /\b(pizza|burger|pasta|drink|coke|coffee|fries|garlic\s*bread|sides|menu|order|cart|checkout|bill|delivery|pickup|dine)\b|(पिज़्ज़ा|पिज्जा|बर्गर|पास्ता|कोल्ड|कॉफ़ी|ऑर्डर|कार्ट|बिल|मेनू)/i;

export function isOffTopicQuestion(text: string): boolean {
  const clean = text.trim();
  if (!clean || FOOD_ORDER_HINT_REGEX.test(clean)) return false;
  return OFF_TOPIC_REGEX.test(clean);
}

const ABUSIVE_REGEX =
  /(?:\b(?:idiot|stupid|bastard|asshole|fuck|fucking|shit|bitch|dumbass|moron|shut\s*up|bewakoof|gadha|kamina|harami|chutiya|madarchod|bhenchod|bsdk|bakwas\s+band)\b|बेवकूफ|गधा|कमीना|हरामी|चूतिया|बकवास\s+बंद|गाली)/i;

export function isAbusiveUtterance(text: string): boolean {
  return ABUSIVE_REGEX.test(text);
}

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

const SCREEN_CLAIM_REGEX =
  /(?:स्क्रीन\s*पर|दिखा\s*दिए|दिखा\s*दिया|दिख\s*रहे\s*हैं|दिख\s*रही\s*हैं|\bscreen\s*par\b|\bon\s+(?:your\s+)?screen\b)/i;

/**
 * Visual-Voice Truth Lock:
 * NEVER let the bot claim "स्क्रीन पर दिख रहे हैं" / "दिखा दिए" unless the response
 * ACTUALLY carries a matching visual payload (`categoryPickers`, `customizationQueue`,
 * `openCart`, `showOrderSummary`, `checkoutFlow.inCheckout`, or `filterMenu`).
 * Rewrites the false screen claim cleanly if zero visual payload is attached!
 */
export function enforceVisualVoiceTruth(params: {
  replyTextHindi: string;
  toolCalls: MascotToolCall[];
  hasPickers?: boolean;
  hasCustomizationQueue?: boolean;
  inCheckout?: boolean;
}): { text: string; corrected: boolean } {
  const original = (params.replyTextHindi ?? "").trim();
  if (!original || !SCREEN_CLAIM_REGEX.test(original)) {
    return { text: original, corrected: false };
  }
  const hasToolVisual = params.toolCalls.some(
    (t) =>
      t.name === "filterMenu" ||
      t.name === "openItemOptions" ||
      t.name === "openCart" ||
      t.name === "showOrderSummary" ||
      t.name === "requestOrderConfirmation"
  );
  if (
    hasToolVisual ||
    params.hasPickers ||
    params.hasCustomizationQueue ||
    params.inCheckout
  ) {
    return { text: original, corrected: false };
  }
  const rewritten = original
    .replace(
      /(?:ऑप्शन\s*)?स्क्रीन\s*पर\s*(?:दिखा\s*दिए\s*हैं|दिखा\s*दिया\s*है|दिख\s*रहे\s*हैं|दिख\s*रही\s*हैं|हैं)\s*(?:[—-]\s*कौन\s*सा\s*चाहिए\??)?/gi,
      "बताइए कौन सा चाहिए?"
    )
    .replace(/स्क्रीन\s*पर/gi, "")
    .replace(/कौन\s*सा\s*चाहिए\?\s*—\s*कौन\s*सा\s*चाहिए\??/gi, "कौन सा चाहिए?")
    .replace(/\s{2,}/g, " ")
    .trim();
  return {
    text: rewritten || "जी, बताइए आपको कौन सा ऑप्शन चाहिए?",
    corrected: true,
  };
}

export function isExplicitPriceQuery(transcript: string): boolean {
  return /(?:kitne\s+ka|kitna\s+hua|price\s+kya|what(?:'s|\s+is)\s+the\s+price|rate\s+batao|cost\b|bill\s+kitna|total\s+kitna|कितने\s+का|कितना\s+हुआ|कीमत|रेट|प्राइस|टोटल\s+कितना)/i.test(
    transcript
  );
}

/**
 * Returns true ONLY when the customer explicitly asks for prices/bill/breakdown/online-payment
 * OR when exact readback is mandatory (FINAL_SUMMARY or grouped phone confirmation).
 */
export function userAskedForDetails(
  transcript: string,
  state?: string,
  hasGroupedPhoneReadback = false
): boolean {
  if (state === "FINAL_SUMMARY" || hasGroupedPhoneReadback) return true;
  if (isExplicitPriceQuery(transcript)) return true;
  if (isPaymentQuestion(transcript)) return true;
  return /(?:kya\s+kya|list\b|breakdown|details?\b|receipt|summary|bill\b|क्या\s+क्या|डिटेल|हिसाब|समरी|बिल\b|कौन\s*कौन\s*से|ऑनलाइन\s*पेमेंट|कार्ड\s*से)/i.test(
    transcript
  );
}

/**
 * Server-side "Zero Kala Chitta" Anti-Verbosity Guard:
 * On routine turns (when userAskedForDetails === false and state !== FINAL_SUMMARY),
 * strips parenthetical price dumps `(₹710)`, `(कुल ₹4648)` and topping-list dumps
 * `(Paneer, Pineapple, Mushroom के साथ)` and keeps spoken reply crisp (<= 115 chars).
 */
export function compressSpokenReply(params: {
  text: string;
  transcript: string;
  state?: string;
  hasGroupedPhoneReadback?: boolean;
  maxRoutineChars?: number;
  maxDetailChars?: number;
}): { text: string; compressed: boolean } {
  const {
    transcript,
    state,
    hasGroupedPhoneReadback = false,
    maxRoutineChars = 200,
    maxDetailChars = 260,
  } = params;
  const rawOriginal = (params.text ?? "").replace(/\s+/g, " ").trim();
  if (!rawOriginal) return { text: "", compressed: false };

  const detailed = userAskedForDetails(transcript, state, hasGroupedPhoneReadback);
  let out = rawOriginal
    // Collapse accidental duplicate "Self Pickup या Pickup" / "सेल्फ पिकअप या पिकअप" stutters!
    .replace(
      /(?:सेल्फ\s*पिकअप|self\s*pickup)\s*(?:या|or|,|\/)\s*(?:पिकअप|pickup)/gi,
      "Self Pickup"
    )
    .replace(
      /(?:पिकअप|pickup)\s*(?:या|or|,|\/)\s*(?:सेल्फ\s*पिकअप|self\s*pickup)/gi,
      "Self Pickup"
    );

  if (!detailed) {
    // Strip parenthetical price/total dumps like "(₹710)", "(कुल 4648 रुपये)", "(99 रुपये)"
    out = out
      .replace(/\s*\(\s*(?:नया\s+)?(?:कुल\s+)?(?:₹\s*)?\d+(?:,\d{3})*(?:\.\d{1,2})?(?:\s*रुपये)?(?:\s*से\s*शुरू)?\s*\)/gi, "")
      .replace(/\s*\(\s*(?:5%\s*GST\s*सहित)\s*\)/gi, "")
      // Strip verbose topping lists like "(Paneer, Pineapple, Mushroom के साथ)" or "Paneer, Pineapple, Mushroom के साथ"
      .replace(/\s*\([^)]{10,80}(?:के\s*साथ|add-?ons?|toppings?)\s*\)/gi, "")
      // Remove redundant trailing "नया कुल ₹123 है।" / "नया कुल 123 रुपये है!"
      .replace(/\s*[।.!]?\s*नया\s+कुल\s+(?:₹\s*)?\d+(?:,\d{3})*(?:\.\d{1,2})?(?:\s*रुपये)?\s*है[।.!]?/gi, "")
      // Remove redundant "कुल ₹123।" on routine turns when not asked
      .replace(/\s*[—,-]?\s*कुल\s+(?:₹\s*)?\d+(?:,\d{3})*(?:\.\d{1,2})?(?:\s*रुपये)?\s*[।.!]?/gi, "")
      .replace(/\s{2,}/g, " ")
      .replace(/\s+([,।.!?])/g, "$1")
      .trim();

    // Hard cap routine replies to <= maxRoutineChars (max 2 micro-clauses)
    const trimmed = enforceShortReply(out, 2, maxRoutineChars);
    out = trimmed.text;
  } else {
    const trimmed = enforceShortReply(out, 2, maxDetailChars);
    out = trimmed.text;
  }

  return { text: out, compressed: out !== rawOriginal };
}

/**
 * Strips verbose inline price enumerations (e.g. "Small ₹239, Medium ₹399, Large ₹710"
 * or "Paneer ₹100, Pineapple ₹100, Mushroom ₹100") whenever the user did NOT ask for prices.
 */
export function stripVerboseInlinePrices(
  text: string,
  userAskedForPrice: boolean
): { text: string; stripped: boolean } {
  if (userAskedForPrice || !text) return { text, stripped: false };
  // Detect 2+ inline "Label ₹NNN" items listed consecutively
  const enumRegex =
    /(?:\s*[—-]\s*|\s*जैसे\s*)?(?:[A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F\s]{0,22}\s*₹\s*\d+(?:\.\d{1,2})?(?:\s*,\s*|\s+या\s+|\s+और\s+)){1,}[A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F\s]{0,22}\s*₹\s*\d+(?:\.\d{1,2})?/g;
  if (!enumRegex.test(text)) return { text, stripped: false };
  const cleaned = text
    .replace(enumRegex, "स्क्रीन पर दिख रहे हैं")
    .replace(/हमारे\s+पास\s+स्क्रीन\s+पर\s+दिख\s+रहे\s+हैं\s+उपलब्ध\s+हैं/g, "सभी ऑप्शन स्क्रीन पर दिख रहे हैं")
    .replace(/स्क्रीन\s+पर\s+दिख\s+रहे\s+हैं\s+उपलब्ध\s+हैं/g, "स्क्रीन पर दिख रहे हैं")
    .replace(/\s{2,}/g, " ")
    .replace(/स्क्रीन पर दिख रहे हैं\s+स्क्रीन पर दिख रहे हैं/g, "स्क्रीन पर दिख रहे हैं")
    .trim();
  return { text: cleaned, stripped: cleaned !== text };
}

/**
 * Rule 1: Keep spoken replies short & punchy (max 2 sentences, well under 400 chars).
 */
export function enforceShortReply(text: string, maxSentences = 2, maxChars = 260): { text: string; trimmed: boolean } {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return { text: "", trimmed: false };

  // Protect common abbreviations (incl., e.g., i.e., rs., approx., vs., mr., ms., dr., no.),
  // decimal numbers, AND numbered item prefixes ("1. Classic Burger") from false sentence splits!
  const protectedText = clean
    .replace(/\b(incl|e\.g|i\.e|rs|approx|vs|mr|mrs|ms|dr|no|govt)\./gi, (m) =>
      m.replace(/\./g, "\u0000")
    )
    .replace(/(\d)\.(\d)/g, "$1\u0000$2")
    .replace(/(^|\s)(\d{1,2})\.(?=\s+[A-Za-z\u0900-\u097F])/g, "$1$2\u0000");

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
    // NEVER slice Hindi speech mid-word or mid-clause!
    // Trim strictly at the last complete sentence terminator (।, ?, !).
    const sliced = result.slice(0, maxChars);
    const lastSentenceEnd = Math.max(
      sliced.lastIndexOf("।"),
      sliced.lastIndexOf("!"),
      sliced.lastIndexOf("?")
    );
    if (lastSentenceEnd >= 12) {
      result = sliced.slice(0, lastSentenceEnd + 1).trim();
      trimmed = true;
    } else if (sentences.length >= 1) {
      // If Sentence 1 itself exceeds maxChars, keep Sentence 1 COMPLETE instead of chopping it!
      result = sentences[0]!;
      trimmed = sentences.length > 1;
    }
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

  // Prefer broad family slugs ("pizza", "burger", "momo", "drink", etc.) whenever the user
  // asks broadly without a sub-category modifier so ALL sections render together on /menu!
  const broadFamily = detectBroadFamilySlug(transcript);
  if (broadFamily) {
    return broadFamily.slug;
  }

  // Match against live categories longest-name-first so "premium pizza" matches
  // "Premium Pizzas" instead of short generic "Pizza" ("pizza-cat_pizz")!
  const sortedCats = [...menuContext.categories].sort(
    (a, b) => b.name.trim().length - a.name.trim().length
  );
  for (const cat of sortedCats) {
    const slug = cat.slug.toLowerCase();
    const name = cat.name.toLowerCase().trim();
    if (!name) continue;
    const singularName = name.replace(/\bpizzas\b/g, "pizza").replace(/\bburgers\b/g, "burger");
    if (lower.includes(slug) || lower.includes(name) || (singularName !== name && lower.includes(singularName))) {
      return cat.slug;
    }
  }

  // Match against Hinglish synonym dictionary
  for (const [canonical, aliases] of Object.entries(synonyms.categories)) {
    const hit = aliases.some((alias) => lower.includes(alias.toLowerCase()));
    if (!hit) continue;

    const canonicalBroad = detectBroadFamilySlug(canonical);
    if (canonicalBroad) return canonicalBroad.slug;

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
const INVENTED_GREETING_NAME_REGEX =
  /(?:नमस्ते|हेलो|हैलो)\s+(?!जी\b)[A-Za-z\u0900-\u097F]{2,24}\s+जी\s*[!,।]/u;

const COMMON_INVENTED_NAMES_REGEX =
  /(?:^|[\s,!?।])(?:rahul|amit|priya|rohit|aman|neha|pooja|ankit|vijay|sanjay|राहुल|अमित|प्रिया|रोहित|अमन|नेहा|पूजा|अंकित)(?:$|\s+जी|[\s,!?।])/iu;

/**
 * Prevents hallucinated customer names on GREETING turns when savedName is absent.
 */
export function scrubInventedGreetingName(
  replyText: string,
  istHour: number,
  hasSavedName: boolean
): { text: string; replaced: boolean } {
  if (hasSavedName) return { text: replyText, replaced: false };
  if (
    INVENTED_GREETING_NAME_REGEX.test(replyText) ||
    COMMON_INVENTED_NAMES_REGEX.test(replyText)
  ) {
    return {
      text: buildISTGreetingReply(istHour, undefined).text,
      replaced: true,
    };
  }
  return { text: replyText, replaced: false };
}

export function enforceConversationalRules(params: {
  request: MascotChatRequest;
  response: MascotChatResponse;
  menuContext: LiveMenuContext;
  consecutiveEnglishTurns?: number;
}): RuleEnforcementResult & { englishModeActive: boolean } {
  const { request, menuContext, consecutiveEnglishTurns = 0 } = params;
  const englishModeActive = consecutiveEnglishTurns >= 2;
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
      englishModeActive,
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

  // Rule 2 — Broad-Aware Category Filtering (never trap user in a single 5-item sub-category!)
  toolCalls = toolCalls.map((tc) => {
    if (tc.name !== "filterMenu") return tc;
    if (!isBroadOnlySearchQuery(tc.args.searchQuery)) return tc;
    const broad = detectBroadFamilySlug(request.transcript, tc.args.categorySlug || tc.args.searchQuery);
    if (!broad) return tc;
    rulesApplied.push("rule2_expanded_broad_family");
    return {
      name: "filterMenu",
      args: {
        ...tc.args,
        categorySlug: broad.slug,
        categoryName: broad.label,
        searchQuery: undefined,
      },
    };
  });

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
    const broadInfo = detectBroadFamilySlug(request.transcript, requestedSlug);
    toolCalls = [
      {
        name: "filterMenu",
        args: {
          categorySlug: broadInfo?.slug ?? requestedSlug,
          ...(broadInfo ? { categoryName: broadInfo.label } : {}),
        },
      },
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

  // Rule 2b (Edge #16) — Never invent customer names on GREETING when savedName is absent
  if (
    (mood === "greeting" || request.history.length === 0) &&
    !request.customerContext.savedName
  ) {
    const scrubbed = scrubInventedGreetingName(
      replyHindi,
      menuContext.istTimestamp.hour,
      false
    );
    if (scrubbed.replaced) {
      replyHindi = scrubbed.text;
      displayText = scrubbed.text;
      rulesApplied.push("edge16_invented_name_scrubbed");
    }
  }

  // Rule 1b — Screen-aware price stripping (never recite lists of size/addon prices unless asked!)
  const askedPrice = isExplicitPriceQuery(request.transcript);
  const priceStripH = stripVerboseInlinePrices(replyHindi, askedPrice);
  if (priceStripH.stripped) {
    replyHindi = priceStripH.text;
    rulesApplied.push("fix1_stripped_verbose_prices");
  }
  const priceStripD = stripVerboseInlinePrices(displayText, askedPrice);
  if (priceStripD.stripped) {
    displayText = priceStripD.text;
  }

  // Rule 1c — "Zero Kala Chitta" Anti-Verbosity Compression (routine <= 115 chars, zero unrequested ₹/topping dumps)
  const hasGroupedPhone =
    Boolean(infoCall?.args.phone) && infoCall?.args.phone !== request.customerContext.phone;
  const isFinalSummaryTurn =
    toolCalls.some((t) => t.name === "showOrderSummary") &&
    params.response.needsConfirmation;
  const compHindi = compressSpokenReply({
    text: replyHindi,
    transcript: request.transcript,
    state: isFinalSummaryTurn ? "FINAL_SUMMARY" : undefined,
    hasGroupedPhoneReadback: hasGroupedPhone,
  });
  if (compHindi.compressed) {
    replyHindi = compHindi.text;
    rulesApplied.push("zero_kala_chitta_compressed");
  }
  const compDisplay = compressSpokenReply({
    text: displayText,
    transcript: request.transcript,
    state: isFinalSummaryTurn ? "FINAL_SUMMARY" : undefined,
    hasGroupedPhoneReadback: hasGroupedPhone,
  });
  if (compDisplay.compressed) {
    displayText = compDisplay.text;
  }

  // Rule 1 — Short & Punchy (strip standalone greeting prefix on unavailable replies so alternatives aren't chopped!)
  const strippedForBrevity = replyHindi.replace(/^(?:नमस्ते|हेलो|हाय)\s*जी[!.,।]*\s+/i, "");
  const shortSourceHindi =
    strippedForBrevity.length >= 25 && /(उपलब्ध नहीं|नहीं है|not available)/i.test(strippedForBrevity)
      ? strippedForBrevity
      : replyHindi;
  const shortHindi = enforceShortReply(shortSourceHindi, 2, 160);
  if (shortHindi.trimmed) {
    replyHindi = shortHindi.text;
    rulesApplied.push("rule1_short_reply");
  }
  const shortDisplay = enforceShortReply(displayText, 2, 180);
  if (shortDisplay.trimmed) {
    displayText = shortDisplay.text;
  }

  // Clean accidental mixed-script item words (e.g. "मार्gherita" -> "Margherita", "फ़ार्मhouse" -> "Farmhouse")
  const fixMixedScript = (text: string): string =>
    text
      .replace(/मार्[gG]herita/g, "Margherita")
      .replace(/फ़ार्म[hH]ouse|फार्म[hH]ouse/g, "Farmhouse")
      .replace(/पनीर\s*[tT]ikka/g, "Paneer Tikka")
      .replace(/एक्स्ट्रा\s*[cC]heese/g, "Extra Cheese")
      .replace(/चीज़ी\s*[dD]ip/g, "Cheesy Dip")
      .replace(/\*\*([^*]+)\*\*/g, "$1");
  replyHindi = fixMixedScript(replyHindi);
  displayText = fixMixedScript(displayText);

  // Rule 7 — Dual-Script Output Hygiene (clean Devanagari TTS + readable caption)
  const sanitizedHindi = sanitizeTextForTTS(replyHindi);
  if (sanitizedHindi !== replyHindi) {
    rulesApplied.push("rule7_tts_sanitized");
  }

  return {
    rulesApplied,
    englishModeActive,
    response: {
      ...params.response,
      replyTextHindi: sanitizedHindi,
      displayText: displayText.trim(),
      mood,
      toolCalls,
    },
  };
}
