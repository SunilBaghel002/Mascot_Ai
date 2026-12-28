import { INDIAN_MOBILE_REGEX } from "./schemas";

export interface NormalizedPhoneResult {
  normalized: string | null;
  isValid: boolean;
  reason?: string;
  groupedForSpeech: string | null;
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
      reason: "EMPTY_INPUT",
      groupedForSpeech: null,
    };
  }

  let cleaned = convertDevanagariNumerals(input.toLowerCase());
  // Handle +91 prefix separated or attached to digits
  cleaned = cleaned.replace(/\+\s*91\b/g, " ");
  // Split punctuation into spaces while preserving letter/Devanagari/digit tokens
  cleaned = cleaned.replace(/[,.;:()\-_/\\|]+/g, " ");

  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  let digits = "";
  let pendingMultiplier = 1;

  for (const token of rawTokens) {
    if (token in MULTIPLIER_WORDS) {
      pendingMultiplier = MULTIPLIER_WORDS[token];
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

    // Unknown filler word (e.g., "mera", "number", "hai") — reset dangling multiplier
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
      reason: "NO_DIGITS",
      groupedForSpeech: null,
    };
  }

  if (digits.length !== 10) {
    return {
      normalized: null,
      isValid: false,
      reason: `INVALID_LENGTH_${digits.length}`,
      groupedForSpeech: null,
    };
  }

  if (!INDIAN_MOBILE_REGEX.test(digits)) {
    return {
      normalized: null,
      isValid: false,
      reason: "INVALID_PREFIX",
      groupedForSpeech: null,
    };
  }

  return {
    normalized: digits,
    isValid: true,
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
