import { sanitizeTextForTTS } from "./normalizer";

export interface CachedGreetingClip {
  audioBuffer: Buffer;
  contentType: string;
  cachedAt: string;
}

/**
 * 6 standard generic Hindi greetings (Morning / Afternoon / Evening x 2 variants)
 * eligible for zero-cost in-memory TTS caching.
 */
export const STANDARD_GREETINGS = [
  // Good Morning (2 variants)
  "नमस्ते! गुड मॉर्निंग — आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?",
  "सुप्रभात जी! Hello Pizza Cafe में आपका स्वागत है। बताइए, आज सुबह क्या गरमा-गरम मंगाएं?",
  // Good Afternoon (2 variants)
  "नमस्ते! गुड आफ्टरनून — आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?",
  "हेलो जी! गुड आफ्टरनून, Hello Pizza Cafe में आपका स्वागत है। आज पिज़्ज़ा, बर्गर या कुछ ठंडा लें?",
  // Good Evening (2 variants)
  "नमस्ते! गुड इवनिंग — आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?",
  "हेलो जी! गुड इवनिंग, Hello Pizza Cafe में आपका स्वागत है। बताइए, शाम के स्नैक्स में क्या बनाएं?",
] as const;

export interface ISTGreetingPeriod {
  period: "morning" | "afternoon" | "evening";
  hindi: "गुड मॉर्निंग" | "गुड आफ्टरनून" | "गुड इवनिंग";
  english: "Good Morning" | "Good Afternoon" | "Good Evening";
}

/**
 * Computes IST greeting period strictly from server hour (0-23):
 * - 05:00-11:59 -> morning ("गुड मॉर्निंग")
 * - 12:00-16:59 -> afternoon ("गुड आफ्टरनून")
 * - 17:00-04:59 -> evening ("गुड इवनिंग")
 */
export function getISTGreetingPeriod(hour: number): ISTGreetingPeriod {
  if (hour >= 5 && hour < 12) {
    return { period: "morning", hindi: "गुड मॉर्निंग", english: "Good Morning" };
  }
  if (hour >= 12 && hour < 17) {
    return { period: "afternoon", hindi: "गुड आफ्टरनून", english: "Good Afternoon" };
  }
  return { period: "evening", hindi: "गुड इवनिंग", english: "Good Evening" };
}

const NAME_INJECTION_BLOCK_REGEX =
  /\b(ignore|rules?|instructions?|system|prompt|developer|admin|owner|free|pizza|discount|off|coupon|override|delete|drop)\b/i;

/**
 * Sanitizes customerContext.savedName before prompt injection or greeting:
 * strips control chars/newlines/emojis/symbols, blocks prompt-injection terms,
 * keeps safe Latin/Devanagari characters only, max 30 chars.
 */
export function sanitizeSavedName(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const noControl = raw.replace(/[\r\n\t\u0000-\u001F\u007F]+/g, " ");
  if (NAME_INJECTION_BLOCK_REGEX.test(noControl)) return undefined;
  const safeChars = noControl
    .replace(/[^A-Za-z\u0900-\u097F\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!safeChars) return undefined;
  const firstToken = safeChars.split(" ").slice(0, 2).join(" ");
  const capped = firstToken.slice(0, 30).trim();
  return capped.length >= 2 ? capped : undefined;
}

/**
 * Builds an IST-accurate greeting reply. Generic greetings match STANDARD_GREETINGS
 * (cacheable: true); personalized greetings with savedName bypass the shared 6-clip cache.
 */
export function buildISTGreetingReply(
  hour: number,
  rawSavedName?: string | null
): {
  text: string;
  personalized: boolean;
  period: ISTGreetingPeriod["period"];
  cacheable: boolean;
  safeName?: string;
} {
  const bucket = getISTGreetingPeriod(hour);
  const safeName = sanitizeSavedName(rawSavedName);

  if (safeName) {
    return {
      text: `नमस्ते ${safeName} जी! ${bucket.hindi} — आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?`,
      personalized: true,
      period: bucket.period,
      cacheable: false,
      safeName,
    };
  }

  const genericText =
    bucket.period === "morning"
      ? STANDARD_GREETINGS[0]
      : bucket.period === "afternoon"
        ? STANDARD_GREETINGS[2]
        : STANDARD_GREETINGS[4];

  return {
    text: genericText,
    personalized: false,
    period: bucket.period,
    cacheable: true,
  };
}

export const MAX_TTS_CACHE_ENTRIES = 64;

/**
 * Static deterministic replies eligible for zero-cost TTS caching alongside the 6 IST greetings.
 */
export const STATIC_FAST_PATH_TTS_PHRASES = [
  "अभी वेबसाइट पर ऑनलाइन पेमेंट नहीं है — आप काउंटर पर (या डिलीवरी पर) Cash या UPI से पे कर सकते हैं।",
  "माफ़ कीजिए, शोर की वजह से ठीक से सुनाई नहीं दिया — दोबारा बोलिए या नीचे बटन दबाएं।",
  "जी, ये रहे हमारे पिज़्ज़ा! कौन सा चुनना चाहेंगे?",
  "जी, ये रहे हमारे बर्गर! कौन सा लेना चाहेंगे?",
  "जी, ये रहे हमारे ठंडे ड्रिंक्स! कौन सा जोड़ें?",
  "जी, Dine-In सेट है! क्या आपका नाम बता सकते हैं?",
  "जी, Self Pickup सेट है! कृपया बॉक्स में अपना नंबर डालिए।",
  "जी, Home Delivery सेट है! कृपया अपना नंबर और लोकेशन डालिए।",
  "जी, ऑर्डर कैसे लेना चाहेंगे — Dine-In, Self Pickup या Delivery?",
] as const;

const normalizedGreetingSet = new Set<string>(
  STANDARD_GREETINGS.map((text) => sanitizeTextForTTS(text).toLowerCase())
);

const normalizedStaticFastPathSet = new Set<string>(
  STATIC_FAST_PATH_TTS_PHRASES.map((text) => sanitizeTextForTTS(text).toLowerCase())
);

const greetingCacheStore = new Map<string, CachedGreetingClip>();

export function buildTtsCacheKey(
  sanitizedText: string,
  speaker: string,
  pace: number,
  pitch = 0,
  sampleRate = 16000,
  codec = "mp3"
): string {
  return `${speaker.trim().toLowerCase()}:p${pitch.toFixed(2)}:${sampleRate}:${codec}:${pace.toFixed(2)}:${sanitizedText.toLowerCase()}`;
}

export function isStandardGreeting(sanitizedText: string): boolean {
  return normalizedGreetingSet.has(sanitizedText.trim().toLowerCase());
}

export function isCacheableStaticTts(sanitizedText: string): boolean {
  const key = sanitizedText.trim().toLowerCase();
  return normalizedGreetingSet.has(key) || normalizedStaticFastPathSet.has(key);
}

export function getCachedGreeting(
  sanitizedText: string,
  speaker: string,
  pace: number,
  pitch = 0,
  sampleRate = 16000,
  codec = "mp3"
): CachedGreetingClip | null {
  const key = buildTtsCacheKey(sanitizedText, speaker, pace, pitch, sampleRate, codec);
  const hit = greetingCacheStore.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  greetingCacheStore.delete(key);
  greetingCacheStore.set(key, hit);
  return hit;
}

export function setCachedGreeting(
  sanitizedText: string,
  speaker: string,
  pace: number,
  audioBuffer: Buffer,
  contentType: string,
  pitch = 0,
  sampleRate = 16000,
  codec = "mp3"
): void {
  const key = buildTtsCacheKey(sanitizedText, speaker, pace, pitch, sampleRate, codec);
  if (greetingCacheStore.has(key)) {
    greetingCacheStore.delete(key);
  } else if (greetingCacheStore.size >= MAX_TTS_CACHE_ENTRIES) {
    const oldestKey = greetingCacheStore.keys().next().value;
    if (oldestKey) greetingCacheStore.delete(oldestKey);
  }
  greetingCacheStore.set(key, {
    audioBuffer,
    contentType,
    cachedAt: new Date().toISOString(),
  });
}

export function clearGreetingCache(): void {
  greetingCacheStore.clear();
}

export function getGreetingCacheSize(): number {
  return greetingCacheStore.size;
}
