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
 * Validates finite non-zero GPS coordinates matching checkout/page.tsx requirements.
 */
export function hasValidCoordinates(
  coords?: { lat?: number | null; lng?: number | null } | null
): coords is { lat: number; lng: number } {
  if (!coords) return false;
  const { lat, lng } = coords;
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

const NON_NAME_WORDS = new Set([
  "mera", "meri", "mere", "humara", "hamara", "apna", "naam", "name", "number", "no",
  "phone", "mobile", "hai", "hain", "h", "ji", "sir", "maam", "madam", "bhai", "bhaiya",
  "haan", "han", "hanji", "yes", "ok", "okay", "nahi", "nahin", "nhi", "delivery",
  "pickup", "dine", "in", "self", "cash", "upi", "cod", "checkout", "confirm", "cancel",
  "order", "address", "location", "gps", "aur", "and", "my", "is", "im", "i", "am",
  "this", "its", "it", "call", "me", "bol", "raha", "rahi", "hun", "hoon", "hu",
  "tha", "thi", "kar", "do", "karo", "kardo", "dedo", "dijiye", "lijiye", "pizza",
  "burger", "coke", "fries", "daba", "diya", "diye", "di", "kiya", "gaya", "gayi",
  "gaye", "daal", "dal", "bata", "batao", "bataiye", "chun", "liya", "liye", "ho",
  "hoga", "button", "press", "pressed", "click", "clicked", "tap", "tapped", "done",
  "allow", "allowed", "granted", "enabled", "detect", "detected", "mil", "mili", "de",
  "dunga", "dena", "lena", "abhi", "pehle", "baad", "mat", "ruko", "wait", "please",
  "plz", "thanks", "thank", "you", "bro", "are", "arre", "hello", "hi", "hey",
  "likh", "likho", "save", "note", "rakh", "rakho", "kehte", "kahte", "bulate", "se",
  "ka", "ki", "ke", "ko", "mein", "pe", "par", "to", "toh", "bhi",
  "मेरा", "मेरी", "मेरे", "हमारा", "अपना", "नाम", "नेम", "नंबर", "फ़ोन", "फोन", "मोबाइल",
  "है", "हैं", "हूँ", "हूं", "था", "थी", "जी", "हाँ", "हां", "हाँजी", "नहीं", "ना",
  "और", "बोल", "रहा", "रही", "पता", "डिलीवरी", "पिकअप", "डाइन", "इन", "कैश", "यूपीआई",
  "ऑर्डर", "चेकआउट", "कन्फ़र्म", "कैंसल", "दबा", "दिया", "दिए", "दी", "कर", "किया",
  "करो", "करिए", "कीजिए", "गया", "गई", "गए", "डाल", "बता", "बताओ", "बताइए", "चुन",
  "लिया", "लिए", "हो", "बटन", "लोकेशन", "जीपीएस", "मिल", "मिली", "दे", "दीजिए", "लीजिए",
  "दूँगा", "दूंगा", "देना", "लेना", "अभी", "पहले", "बाद", "मत", "रुको", "अलाउ", "डिटेक्ट",
  "सेव", "कन्फर्म", "शुक्रिया", "धन्यवाद", "ठीक", "बढ़िया", "सही", "लिख", "लिखो", "लिखिए",
  "रख", "रखो", "नोट", "कहते", "बुलाते", "मैं", "मुझे", "आप", "भाई", "भैया", "सर", "अरे",
  "कृपया", "प्लीज़", "प्लीज", "को", "का", "की", "के", "में", "से", "तो", "भी", "यह",
  "ये", "वो", "वाला", "वाली",
]);

const VERBAL_ACTION_NOT_NAME_REGEX =
  /(?:दबा\s*(?:दिया|दिए|दी)|कर\s*(?:दिया|दिए|दी|रहा|रही)|हो\s*गया|हो\s*गई|डाल\s*(?:दिया|दिए)|बता\s*(?:दिया|दिए)|दे\s*(?:दिया|दिए)|अलाउ\s*कर|लोकेशन\s*(?:डिटेक्ट|ऑन|मिल)|बटन\s*दबा|पता\s*नहीं|समझ\s*नहीं|\b(?:daba\s*diya|kar\s*diya|ho\s*gaya|daal\s*diya|bata\s*diya|de\s*diya|allow\s*kar|press(?:ed)?|click(?:ed)?|tapped|done|detected|granted|enabled|pata\s*nahi|samajh\s*nahi)\b)/i;

// Unicode letter + Devanagari matra/consonant class EXCLUDING danda (। U+0964),
// double danda (॥ U+0965), and Devanagari digits (०-९ U+0966-U+096F).
const NAME_PUNCTUATION_REGEX = /[\u0964\u0965\u0966-\u096F0-9.,;:!?'"`~@#$%^&*()_+=[\]{}<>|\\/–—-]+/g;

const LEADING_NAME_PREFIX_REGEX =
  /^(?:(?:my\s+name\s+is|my\s+name|i\s+am|i'm|this\s+is|it's|call\s+me|name\s+is|name|mera\s+naam|mera\s+name|humara\s+naam|hamara\s+naam|naam\s+hai|naam|are|arre|hello|hi|hey|hanji|haan|ji|sir|bhai|bro|मेरा\s+नाम|मेरा\s+नेम|हमारा\s+नाम|नाम\s+है|नाम|आप\s+मुझे|मुझे|मैं|जी|हाँ\s+जी|हाँ|हां|अरे|भाई|सर)\s+)+/iu;

const TRAILING_NAME_SUFFIX_REGEX =
  /(?:\s+(?:bol\s+rah[aei]\s*(?:hoon|hun|hu)?|likh\s*(?:do|lo|dijiye|lijiye)?|daal\s*do|dal\s*do|save\s*kar\s*(?:do|o)?|note\s*kar\s*(?:lo|o)?|rakh\s*do|kar\s*(?:do|o)|kehte\s*hain|kahte\s*hain|bulate\s*hain|hai|hain|h|hoon|hun|hu|tha|thi|ji|sir|bhai|bhaiya|bro|please|plz|ok|okay|thanks|बोल\s+रह[ाी]\s*(?:हूँ|हूं)?|लिख\s*(?:दो|लो|दीजिए|लीजिए)?|लिखिए|डाल\s*दो|सेव\s*कर\s*(?:दो|ो)?|नोट\s*कर\s*(?:लो|ो)?|रख\s*दो|कर\s*(?:दो|ो)|कहते\s*हैं|बुलाते\s*हैं|है|हैं|हूँ|हूं|था|थी|जी|सर|भाई|भैया|कृपया|प्लीज़|प्लीज))+$/iu;

/**
 * Single-source deterministic customer name sanitizer used across:
 *   - `extractCustomerDetailsFromSpeech()`
 *   - `checkoutFlow.ts`
 *   - `toolValidator.ts` (`setCustomerInfo`)
 *   - `MascotActionBridge.ts`
 * Guarantees Hindi dandas (`।`/`॥`), trailing copulas (`है`, `हूँ`, `जी`),
 * intro phrases (`मेरा नाम`, `My name is`), and verb replies (`दबा दिया`)
 * NEVER pollute the Full Name field!
 */
export function sanitizeCustomerName(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 60) return null;
  if (VERBAL_ACTION_NOT_NAME_REGEX.test(trimmed)) return null;

  let cleaned = trimmed
    .replace(EMOJI_REGEX, " ")
    .replace(NAME_PUNCTUATION_REGEX, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;

  // Strip leading intros & trailing copulas/honorifics repeatedly
  for (let i = 0; i < 3; i++) {
    const next = cleaned
      .replace(LEADING_NAME_PREFIX_REGEX, "")
      .replace(TRAILING_NAME_SUFFIX_REGEX, "")
      .trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  if (!cleaned) return null;

  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const keptTokens: string[] = [];
  for (const tok of rawTokens) {
    const lower = tok.toLowerCase();
    if (NON_NAME_WORDS.has(lower) || lower in DIGIT_WORDS) continue;
    // Allow 1-letter initial only when paired with another valid word (e.g. "V Sharma")
    if (tok.length === 1 && rawTokens.length < 2) continue;
    if (tok.length >= 1) keptTokens.push(tok);
  }

  if (keptTokens.length === 0) return null;
  // Reject lone 1-char leftovers or implausibly long sentences
  if (keptTokens.length === 1 && keptTokens[0]!.length < 2) return null;
  if (keptTokens.length > 4) return null;

  const finalName = keptTokens.slice(0, 3).join(" ").trim();
  if (finalName.length < 2 || finalName.length > 32) return null;
  return finalName;
}

/**
 * Cooperative multi-field extractor for spoken Hindi/Hinglish/English customer details.
 * Reliably extracts BOTH `name` AND 10-digit `phone` in a single breath:
 *   - "मेरा नाम वंशज है।" -> { name: "वंशज", phone: null }
 *   - "मेरा नाम वंशज है, नंबर 9876543210" -> { name: "वंशज", phone: "9876543210" }
 *   - "9876543210, मेरा नाम वंशज शर्मा है जी।" -> { name: "वंशज शर्मा", phone: "9876543210" }
 *   - "My name is Vanshaj." -> { name: "Vanshaj", phone: null }
 *   - "Vanshaj bol raha hoon" -> { name: "Vanshaj", phone: null }
 *   - "मुझे राहुल कहते हैं" -> { name: "राहुल", phone: null }
 *   - "दबा दिया।" -> { name: null, phone: null }
 */
export function extractCustomerDetailsFromSpeech(
  transcript: string,
  opts?: { awaitingName?: boolean }
): { name: string | null; phone: string | null } {
  const clean = (transcript ?? "").trim();
  if (!clean) return { name: null, phone: null };

  // 1. Extract phone number cleanly (whole text first, then segment after number/comma cues)
  let phone: string | null = null;
  const fullPhone = normalizeHindiPhoneNumber(clean);
  if (fullPhone.isValid && fullPhone.normalized) {
    phone = fullPhone.normalized;
  } else {
    const segs = clean.split(/[,।॥;]|(?:\b(?:number|phone|mobile|no\.?)\b|नंबर|फ़ोन|फोन|मोबाइल)/i);
    for (let i = segs.length - 1; i >= 0; i--) {
      const candidate = segs[i]?.trim() ?? "";
      if (!candidate) continue;
      const res = normalizeHindiPhoneNumber(candidate);
      if (res.isValid && res.normalized) {
        phone = res.normalized;
        break;
      }
    }
  }

  // 2. Extract spoken name cleanly (NO JS `\b` after Devanagari! Exclude `।`, `॥`, `०-९`!)
  let name: string | null = null;
  const NAME_CHAR = "[\\p{L}\\u0900-\\u0963\\u0970-\\u097F]";
  const BOUNDARY_END = "(?=\\s+(?:hai|hain|h|hoon|hun|ji|sir|bhai|aur|and|number|phone|mobile|no|नंबर|फ़ोन|फोन|मोबाइल|है|हैं|हूँ|हूं|जी|सर|भाई|और|लिख|डाल|सेव|नोट|रख|बोल|कहते|बुलाते)(?=\\s|$|[,।॥.;:!?0-9०-९])|[,।॥.;:!?0-9०-९]|$)";
  const namePatterns: readonly RegExp[] = [
    new RegExp(
      `(?:mera\\s+naam(?:\\s+hai)?|mera\\s+name(?:\\s+is)?|my\\s+name\\s+is|my\\s+name|i\\s+am|i'm|this\\s+is|it's|call\\s+me|naam\\s+hai|naam|name\\s+is|name|humara\\s+naam(?:\\s+hai)?|hamara\\s+naam(?:\\s+hai)?|मेरा\\s+नाम(?:\\s+है)?|मेरा\\s+नेम|हमारा\\s+नाम(?:\\s+है)?|नाम\\s+है|नाम|आप\\s+मुझे|मुझे|मैं)[\\s:]+(${NAME_CHAR}+(?:\\s+${NAME_CHAR}+){0,2}?)${BOUNDARY_END}`,
      "iu"
    ),
    new RegExp(
      `^\\s*(${NAME_CHAR}+(?:\\s+${NAME_CHAR}+){0,2}?)\\s+(?:bol\\s+rah[aei]|kehte\\s+hain|kahte\\s+hain|bulate\\s+hain|likh\\s+(?:do|lo|dijiye|lijiye)|daal\\s+do|dal\\s+do|बोल\\s+रह[ाी]|कहते\\s+हैं|बुलाते\\s+हैं|लिख\\s*(?:दो|लो|दीजिए|लीजिए)|डाल\\s*दो)(?=\\s|$|[,।॥.;:!?])`,
      "iu"
    ),
    new RegExp(
      `^\\s*(${NAME_CHAR}+(?:\\s+${NAME_CHAR}+){0,1})\\s*[,;]\\s*(?:(?:\\+?91[\\s-]?)?[6-9\\u0966-\\u096F]|(?:nau|aath|saat|chhe|six|seven|eight|nine|नौ|आठ|सात|छह|छः)(?=\\s|$))`,
      "iu"
    ),
  ];

  // If the utterance is a phone + name pair ("9876543210, Vanshaj"), inspect non-phone clauses too
  for (const re of namePatterns) {
    const m = clean.match(re);
    const rawCandidate = m?.[1]?.trim();
    if (!rawCandidate) continue;
    const sanitized = sanitizeCustomerName(rawCandidate);
    if (sanitized) {
      name = sanitized;
      break;
    }
  }

  // Fallback for "9876543210, Vanshaj" or "मेरा नंबर ... नाम वंशज है"
  if (!name && phone) {
    const clauses = clean.split(/[,।॥;\n]+/);
    for (const clause of clauses) {
      if (/\d{5,}|[०-९]{5,}/.test(clause)) continue;
      const sanitized = sanitizeCustomerName(clause);
      if (sanitized) {
        name = sanitized;
        break;
      }
    }
  }

  // Bare 1-3 word name reply strictly when bot just asked for Name AND utterance is NOT an action/verb reply
  if (!name && opts?.awaitingName && !VERBAL_ACTION_NOT_NAME_REGEX.test(clean)) {
    name = sanitizeCustomerName(clean);
  }

  return { name, phone };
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

  // Trim strictly at the last complete sentence boundary first (never chop mid-sentence!)
  const sliced = output.slice(0, MAX_LEN);
  const lastSentenceEnd = Math.max(
    sliced.lastIndexOf("।"),
    sliced.lastIndexOf("?"),
    sliced.lastIndexOf("!")
  );
  if (lastSentenceEnd > MAX_LEN * 0.35) {
    return sliced.slice(0, lastSentenceEnd + 1).trim();
  }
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
