import { INDIAN_MOBILE_REGEX } from "./schemas";

export type PhoneFailureReason =
  | "TOO_SHORT"
  | "TOO_LONG"
  | "INVALID_START_DIGIT"
  | "NON_NUMERIC";

export interface NormalizedPhoneResult {
  normalized: string | null;
  isValid: boolean;
  reason?: PhoneFailureReason;
  digitCount?: number;
  groupedForSpeech: string | null;
}

/**
 * Builds a polite 1-2 sentence Devanagari Hindi re-prompt tailored to the exact phone error.
 */
export function buildInvalidPhoneReplyHindi(
  result: Pick<NormalizedPhoneResult, "reason" | "digitCount">,
  orderType?: "DINE_IN" | "PICKUP" | "DELIVERY"
): string {
  const dineInSuffix =
    orderType === "DINE_IN" ? " (Dine-In के लिए फ़ोन नंबर optional है।)" : "";

  if (result.reason === "TOO_SHORT" || result.reason === "TOO_LONG") {
    const countPart =
      typeof result.digitCount === "number"
        ? `हमें ${result.digitCount} अंकों का नंबर मिला जी।`
        : "यह नंबर सही लंबाई का नहीं है जी।";
    return `${countPart} कृपया 6 से 9 से शुरू होने वाला सही 10 अंकों का मोबाइल नंबर बताइए।${dineInSuffix}`;
  }

  if (result.reason === "INVALID_START_DIGIT") {
    return `सही भारतीय मोबाइल नंबर 6, 7, 8 या 9 से शुरू होता है जी। कृपया दोबारा सही 10 अंकों का नंबर बताइए।${dineInSuffix}`;
  }

  return `माफ़ कीजिए, मोबाइल नंबर समझ नहीं आया जी। कृपया 6 से 9 से शुरू होने वाला 10 अंकों का सही नंबर दोबारा बोलिए।${dineInSuffix}`;
}

const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
};

const DIGIT_WORDS: Record<string, string> = {
  // 0
  "0": "0",
  zero: "0",
  shunya: "0",
  soonya: "0",
  oh: "0",
  "शून्य": "0",
  "जीरो": "0",
  "ज़िरो": "0",
  "ज़ि़रो": "0",
  // 1
  "1": "1",
  one: "1",
  ek: "1",
  "एक": "1",
  // 2
  "2": "2",
  two: "2",
  do: "2",
  "दो": "2",
  // 3
  "3": "3",
  three: "3",
  teen: "3",
  tin: "3",
  "तीन": "3",
  // 4
  "4": "4",
  four: "4",
  char: "4",
  chaar: "4",
  "चार": "4",
  // 5
  "5": "5",
  five: "5",
  panch: "5",
  paanch: "5",
  "पांच": "5",
  "पाँच": "5",
  // 6
  "6": "6",
  six: "6",
  che: "6",
  cheh: "6",
  chhe: "6",
  chhah: "6",
  chha: "6",
  "छह": "6",
  "छः": "6",
  "छे": "6",
  // 7
  "7": "7",
  seven: "7",
  saat: "7",
  sat: "7",
  "सात": "7",
  // 8
  "8": "8",
  eight: "8",
  aath: "8",
  ath: "8",
  "आठ": "8",
  // 9
  "9": "9",
  nine: "9",
  nau: "9",
  "नौ": "9",
};

const MULTIPLIER_WORDS: Record<string, number> = {
  double: 2,
  dabal: 2,
  "डबल": 2,
  triple: 3,
  tripal: 3,
  "ट्रिपल": 3,
  quadruple: 4,
  "क्वाड्रपल": 4,
};

const UUID_REGEX =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const EMOJI_REGEX =
  /(?:[\p{Extended_Pictographic}\u{FE0F}\u{200D}]+|[\u{1F1E6}-\u{1F1FF}]{2})/gu;
const CURRENCY_REGEX = /(?:₹|Rs\.?|INR)\s*(\d[\d,]*(?:\.\d{1,2})?)/gi;
const STANDALONE_PHONE_REGEX = /(?<!\d)([6-9]\d{9})(?!\d)/g;

const VARIANT_KEY_ALIASES: Record<string, string> = {
  regular: "small",
};

/**
 * Shared variant key normalizer matching ItemCustomizationModal.tsx verbatim:
 * lowercases, trims, takes first word token before space or "(", and maps "regular" -> "small".
 */
export function normalizeVariantKey(name: string | null | undefined): string {
  if (!name) return "";
  const raw = name.trim().split(/[\s(]/)[0]?.toLowerCase() ?? "";
  return VARIANT_KEY_ALIASES[raw] ?? raw;
}

/**
 * Formats a validated 10-digit Indian mobile number into natural Hindi speech chunks.
 * Example: "9876543210" -> "98, 765, 432, 10"
 */
export function formatPhoneForSpeech(digits: string): string {
  return `${digits.slice(0, 2)}, ${digits.slice(2, 5)}, ${digits.slice(5, 8)}, ${digits.slice(8, 10)}`;
}

/**
 * Replaces Devanagari numerals (०-९) with ASCII digits (0-9).
 */
function convertDevanagariNumerals(text: string): string {
  return text.replace(/[०-९]/g, (char) => DEVANAGARI_DIGITS[char] ?? char);
}

/**
 * Normalizes spoken Hindi/Hinglish/English phone numbers into a strict 10-digit Indian mobile number.
 */
export function normalizeHindiPhoneNumber(input: string): NormalizedPhoneResult {
  if (!input || typeof input !== "string") {
    return {
      normalized: null,
      isValid: false,
      reason: "NON_NUMERIC",
      digitCount: 0,
      groupedForSpeech: null,
    };
  }

  let cleaned = convertDevanagariNumerals(input.toLowerCase());
  // Handle +91 prefix whether separated ("+91 98765...") or attached ("+9198765...")
  cleaned = cleaned.replace(/\+\s*91(?=\s|\d|$)/g, " ");
  // Split punctuation into spaces while preserving letter/Devanagari/digit tokens
  cleaned = cleaned.replace(/[,.;:()\-_/\\|]+/g, " ");

  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const isDigitLikeToken = (tok: string | undefined): boolean =>
    Boolean(
      tok &&
        ((tok in DIGIT_WORDS && tok !== "oh") ||
          tok in MULTIPLIER_WORDS ||
          /^\d+$/.test(tok))
    );

  let digits = "";
  let pendingMultiplier = 1;

  for (let i = 0; i < rawTokens.length; i++) {
    const token = rawTokens[i]!;
    if (token in MULTIPLIER_WORDS) {
      pendingMultiplier = MULTIPLIER_WORDS[token];
      continue;
    }

    // Only treat "oh" as 0 when surrounded by/adjacent to digits (never filler "oh mera number")
    if (token === "oh") {
      const prev = rawTokens[i - 1];
      const next = rawTokens[i + 1];
      if (isDigitLikeToken(prev) && isDigitLikeToken(next)) {
        digits += "0".repeat(pendingMultiplier);
      } else if (pendingMultiplier > 1) {
        // e.g. "double oh" adjacent to digits
        if (isDigitLikeToken(prev) || isDigitLikeToken(next)) {
          digits += "0".repeat(pendingMultiplier);
        }
      }
      pendingMultiplier = 1;
      continue;
    }

    if (token in DIGIT_WORDS) {
      const digit = DIGIT_WORDS[token];
      digits += digit.repeat(pendingMultiplier);
      pendingMultiplier = 1;
      continue;
    }

    // Pure numeric chunk (e.g. "98", "65", "43210")
    if (/^\d+$/.test(token)) {
      if (pendingMultiplier > 1 && token.length === 1) {
        digits += token.repeat(pendingMultiplier);
      } else {
        digits += token;
      }
      pendingMultiplier = 1;
      continue;
    }

    // Unknown filler word (e.g., "mera", "number", "hai", "dash", "ji") — reset dangling multiplier
    pendingMultiplier = 1;
  }

  // Strip country code 91 (e.g. 919876543210) or single leading 0 (e.g. 09876543210)
  if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }

  if (!digits) {
    return {
      normalized: null,
      isValid: false,
      reason: "NON_NUMERIC",
      digitCount: 0,
      groupedForSpeech: null,
    };
  }

  if (digits.length < 10) {
    return {
      normalized: null,
      isValid: false,
      reason: "TOO_SHORT",
      digitCount: digits.length,
      groupedForSpeech: null,
    };
  }

  if (digits.length > 10) {
    return {
      normalized: null,
      isValid: false,
      reason: "TOO_LONG",
      digitCount: digits.length,
      groupedForSpeech: null,
    };
  }

  if (!INDIAN_MOBILE_REGEX.test(digits)) {
    return {
      normalized: null,
      isValid: false,
      reason: "INVALID_START_DIGIT",
      digitCount: 10,
      groupedForSpeech: null,
    };
  }

  return {
    normalized: digits,
    isValid: true,
    digitCount: 10,
    groupedForSpeech: formatPhoneForSpeech(digits),
  };
}

/**
 * Cleans assistant text before sending to Sarvam Bulbul TTS:
 * - Strips markdown links, formatting characters, raw UUIDs, and emojis
 * - Converts ₹ amounts to "<amount> रुपये"
 * - Groups 10-digit Indian phone numbers for clear spoken playback
 * - Caps cleanly at 400 characters without cutting mid-word
 */
export function sanitizeTextForTTS(text: string): string {
  if (!text || typeof text !== "string") return "";

  let output = text;

  // Strip raw UUIDs and markdown links (preserve link label)
  output = output.replace(UUID_REGEX, "");
  output = output.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

  // Strip emojis
  output = output.replace(EMOJI_REGEX, " ");

  // Convert currency amounts: ₹449 / ₹ 1,299.50 / Rs. 449 -> 449 रुपये
  output = output.replace(CURRENCY_REGEX, (_match, rawAmount: string) => {
    const cleanAmount = rawAmount.replace(/,/g, "");
    return `${cleanAmount} रुपये`;
  });

  // Group standalone 10-digit Indian mobile numbers
  output = output.replace(STANDALONE_PHONE_REGEX, (digits) =>
    formatPhoneForSpeech(digits)
  );

  // Strip markdown formatting characters (*, #, _, `, ~)
  output = output.replace(/[*#_`~]+/g, "");

  // Normalize whitespace and punctuation spacing
  output = output.replace(/\s+/g, " ").replace(/\s+([,।.!?])/g, "$1").trim();

  const MAX_LEN = 400;
  if (output.length <= MAX_LEN) {
    return output;
  }

  const sliced = output.slice(0, MAX_LEN);
  const lastSpace = sliced.lastIndexOf(" ");
  if (lastSpace > MAX_LEN * 0.5) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced.trim();
}

/**
 * Splits reply text into max 2 clean sentence chunks for pipelined TTS playback
 * (Sentence 1 synthesizes and plays immediately while Sentence 2 fetches concurrently).
 * Never splits inside decimals (₹449.50, 22.05), common abbreviations, or grouped phone digits ("98, 765, 432, 10").
 */
export function splitTextForPipelinedTTS(text: string): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];

  // Protect abbreviations and decimal numbers from false splits
  const protectedText = clean
    .replace(/\b(incl|e\.g|i\.e|rs|approx|vs|mr|mrs|ms|dr|no|govt)\./gi, (m) =>
      m.replace(/\./g, "\u0000")
    )
    .replace(/(\d)\.(\d)/g, "$1\u0000$2");

  // Match first real sentence terminator (।, ?, !, or period followed by whitespace + non-digit)
  const boundaryMatch = protectedText.match(
    /^(.+?(?:[।!?]+|\.(?=\s+[^\d\s])))\s+(.+)$/
  );
  if (!boundaryMatch) {
    return [clean];
  }

  const first = boundaryMatch[1]!.replace(/\u0000/g, ".").trim();
  const rest = boundaryMatch[2]!.replace(/\u0000/g, ".").trim();
  if (!first || !rest || first.length < 4 || rest.length < 4) {
    return [clean];
  }
  return [first, rest];
}

const CONFIRM_NEGATIVE_OR_EDIT_REGEX =
  /(?:\b(?:nahi|nahin|nhi|no|not|nope|mat|ruko|wait|stop|hold|change|edit|galat|wrong|hata|remove|delete|cancel|add|ek\s+aur|kitna|kitne|why|what|how|maybe|baad)\b|नहीं|मत|रुको|गलत|हटा|कैंसल|बदल|कितना|कितने|एक\s+और|\?)/i;

const CONFIRM_AFFIRMATIVE_PATTERNS: readonly RegExp[] = [
  /^(?:yes|yeah|yep|yup|sure|ok|okay|done|confirm|confirmed|proceed|finalize|book\s+it|go\s+ahead)$/i,
  /\b(?:yes\s*,?\s*confirm(?:\s+and\s+place(?:\s+my)?\s+order)?|confirm\s+(?:it|order|my\s+order|and\s+place)|place\s+(?:my\s+)?order|go\s+ahead|okay\s+place\s+it|ok\s+confirm|done\s*,?\s*(?:go\s+ahead|proceed)|please\s+proceed)\b/i,
  /\b(?:haan|han|haanji|haan\s+ji|bilkul)(?:\s+(?:bhai|ji|confirm|kar\s+do|order\s+kar\s+do|place\s+kar\s+do|bhej\s+do|laga\s+do|book\s+kar\s+do|final\s+kar\s+do|sab\s+sahi\s+hai|theek\s+hai))?\b/i,
  /\b(?:confirm\s+kar\s+do|order\s+kar\s+do|order\s+place\s+kar\s+do|place\s+kar\s+do|kar\s+do|laga\s+do|book\s+kar\s+do|final\s+kar\s+do|theek\s+hai\s+kar\s+do|bhej\s+do)\b/i,
  /(?:हाँ|हां|हांजी|बिल्कुल|डन|ऑर्डर\s+कर\s+दो|कन्फ़र्म\s+कर\s+दो|कन्फर्म\s+कर\s+दो|बुक\s+कर\s+दो|भेज\s+दो|लगा\s+दो|कर\s+दो|फाइनल\s+कर\s+दो)/i,
];

/**
 * Broad natural English / Hindi / Hinglish confirmation classifier for FINAL_SUMMARY.
 * Returns FALSE immediately if ANY negation, hesitation, question, or edit cue is present.
 */
export function isNaturalOrderConfirmation(rawText: string): boolean {
  const clean = (rawText ?? "")
    .replace(/\s+/g, " ")
    .replace(/[!.,।]+$/g, "")
    .trim();
  if (!clean) return false;
  if (CONFIRM_NEGATIVE_OR_EDIT_REGEX.test(clean)) return false;
  return CONFIRM_AFFIRMATIVE_PATTERNS.some((re) => re.test(clean));
}
