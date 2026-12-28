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
  "नमस्ते! गुड मॉर्निंग, Hello Pizza Cafe में आपका स्वागत है। आज आप क्या ऑर्डर करना पसंद करेंगे?",
  "सुप्रभात जी! Hello Pizza Cafe में आपका स्वागत है। बताइए, आज सुबह क्या गरमा-गरम मंगाएं?",
  // Good Afternoon (2 variants)
  "नमस्ते! गुड आफ्टरनून, Hello Pizza Cafe में आपका स्वागत है। लंच में क्या ऑर्डर करना चाहेंगे?",
  "हेलो जी! गुड आफ्टरनून, Hello Pizza Cafe में आपका स्वागत है। आज पिज़्ज़ा, बर्गर या कुछ ठंडा लें?",
  // Good Evening (2 variants)
  "नमस्ते! गुड इवनिंग, Hello Pizza Cafe में आपका स्वागत है। आज आप क्या ऑर्डर करना पसंद करेंगे?",
  "हेलो जी! गुड इवनिंग, Hello Pizza Cafe में आपका स्वागत है। बताइए, शाम के स्नैक्स में क्या बनाएं?",
] as const;

const normalizedGreetingSet = new Set<string>(
  STANDARD_GREETINGS.map((text) => sanitizeTextForTTS(text).toLowerCase())
);

const greetingCacheStore = new Map<string, CachedGreetingClip>();

function buildCacheKey(
  sanitizedText: string,
  speaker: string,
  pace: number
): string {
  return `${sanitizedText.toLowerCase()}::${speaker.trim().toLowerCase()}::${pace.toFixed(2)}`;
}

export function isStandardGreeting(sanitizedText: string): boolean {
  return normalizedGreetingSet.has(sanitizedText.trim().toLowerCase());
}

export function getCachedGreeting(
  sanitizedText: string,
  speaker: string,
  pace: number
): CachedGreetingClip | null {
  const key = buildCacheKey(sanitizedText, speaker, pace);
  return greetingCacheStore.get(key) ?? null;
}

export function setCachedGreeting(
  sanitizedText: string,
  speaker: string,
  pace: number,
  audioBuffer: Buffer,
  contentType: string
): void {
  const key = buildCacheKey(sanitizedText, speaker, pace);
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
