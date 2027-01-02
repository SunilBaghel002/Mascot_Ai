"use client";

/**
 * Text-to-Viseme Lip-Sync Engine for Hello Pizza AI Host.
 * Supports Hindi (Devanagari), Hinglish, and English text, converting spoken
 * words into timed mouth shapes ("visemes") synchronized to audio duration
 * and live audio RMS openness (`mouthOpen` 0..100).
 */

export type MascotViseme = "rest" | "closed" | "aa" | "ee" | "oo" | "fv";

export interface VisemeKeyframe {
  viseme: MascotViseme;
  startMs: number;
  endMs: number;
  /** Natural openness target (0..1) before audio RMS modulation. */
  openness: number;
}

interface RawToken {
  viseme: MascotViseme;
  weight: number;
  openness: number;
}

const DEVANAGARI_MATRA_MAP: Record<string, { v: MascotViseme; w: number; o: number }> = {
  "ा": { v: "aa", w: 1.65, o: 1.0 },
  "ि": { v: "ee", w: 0.95, o: 0.58 },
  "ी": { v: "ee", w: 1.5, o: 0.65 },
  "ु": { v: "oo", w: 1.0, o: 0.62 },
  "ू": { v: "oo", w: 1.55, o: 0.72 },
  "ृ": { v: "ee", w: 1.0, o: 0.55 },
  "े": { v: "ee", w: 1.45, o: 0.66 },
  "ै": { v: "aa", w: 1.5, o: 0.86 },
  "ो": { v: "oo", w: 1.55, o: 0.78 },
  "ौ": { v: "oo", w: 1.65, o: 0.88 },
  "ं": { v: "closed", w: 0.45, o: 0.08 },
  "ँ": { v: "aa", w: 0.4, o: 0.5 },
};

const DEVANAGARI_VOWEL_MAP: Record<string, { v: MascotViseme; w: number; o: number }> = {
  "अ": { v: "aa", w: 1.0, o: 0.82 },
  "आ": { v: "aa", w: 1.6, o: 1.0 },
  "इ": { v: "ee", w: 0.95, o: 0.56 },
  "ई": { v: "ee", w: 1.45, o: 0.65 },
  "उ": { v: "oo", w: 1.0, o: 0.62 },
  "ऊ": { v: "oo", w: 1.55, o: 0.72 },
  "ए": { v: "ee", w: 1.4, o: 0.66 },
  "ऐ": { v: "aa", w: 1.5, o: 0.86 },
  "ओ": { v: "oo", w: 1.55, o: 0.8 },
  "औ": { v: "oo", w: 1.65, o: 0.9 },
};

const DEVANAGARI_CONSONANT_MAP: Record<string, { v: MascotViseme; w: number; o: number }> = {
  // Bilabials -> pressed closed lips
  "प": { v: "closed", w: 0.58, o: 0 },
  "ब": { v: "closed", w: 0.58, o: 0 },
  "भ": { v: "closed", w: 0.62, o: 0.08 },
  "म": { v: "closed", w: 0.66, o: 0 },
  // Labiodentals -> F/V
  "फ": { v: "fv", w: 0.62, o: 0.28 },
  "व": { v: "fv", w: 0.62, o: 0.34 },
  // Rounded / alveolar / dental / palatal / velar -> subtle shapes before inherent/matra vowel
  "श": { v: "oo", w: 0.55, o: 0.42 },
  "ष": { v: "oo", w: 0.55, o: 0.42 },
  "स": { v: "ee", w: 0.55, o: 0.4 },
  "ज़": { v: "ee", w: 0.55, o: 0.4 },
  "च": { v: "ee", w: 0.55, o: 0.44 },
  "छ": { v: "ee", w: 0.55, o: 0.44 },
  "ज": { v: "ee", w: 0.55, o: 0.45 },
  "झ": { v: "ee", w: 0.55, o: 0.45 },
  "त": { v: "ee", w: 0.5, o: 0.38 },
  "थ": { v: "ee", w: 0.5, o: 0.4 },
  "द": { v: "ee", w: 0.5, o: 0.4 },
  "ध": { v: "ee", w: 0.5, o: 0.4 },
  "न": { v: "ee", w: 0.52, o: 0.38 },
  "ट": { v: "ee", w: 0.5, o: 0.42 },
  "ठ": { v: "ee", w: 0.5, o: 0.42 },
  "ड": { v: "ee", w: 0.5, o: 0.42 },
  "ढ": { v: "ee", w: 0.5, o: 0.42 },
  "ण": { v: "ee", w: 0.5, o: 0.38 },
  "ल": { v: "ee", w: 0.52, o: 0.44 },
  "र": { v: "ee", w: 0.5, o: 0.42 },
  "य": { v: "ee", w: 0.58, o: 0.48 },
  "क": { v: "aa", w: 0.5, o: 0.52 },
  "ख": { v: "aa", w: 0.52, o: 0.56 },
  "ग": { v: "aa", w: 0.5, o: 0.52 },
  "घ": { v: "aa", w: 0.52, o: 0.54 },
  "ह": { v: "aa", w: 0.56, o: 0.68 },
};

const PAUSE_CHARS = new Set([",", ".", "!", "?", ";", ":", "—", "-", "।", "…"]);
const SKIP_CHARS = new Set(["'", '"', "“", "”", "(", ")", "[", "]", "₹", "*", "•", "🍕", "🍔", "🥟", "🥤", "🍟", "✨"]);

function pushToken(tokens: RawToken[], viseme: MascotViseme, weight: number, openness: number) {
  const prev = tokens[tokens.length - 1];
  // Coalesce identical consecutive visemes slightly so lips never buzz robotically
  if (prev && prev.viseme === viseme && viseme !== "closed") {
    prev.weight = Math.min(2.8, prev.weight + weight * 0.72);
    prev.openness = Math.max(prev.openness, openness);
    return;
  }
  tokens.push({ viseme, weight, openness });
}

function tokenizeText(raw: string): RawToken[] {
  const clean = raw
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, "") // strip emojis
    .replace(/₹\s*\d+/g, "rupaye")
    .trim();
  const tokens: RawToken[] = [];
  const chars = Array.from(clean);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1] ?? "";
    const low = ch.toLowerCase();
    const lowNext = next.toLowerCase();

    if (SKIP_CHARS.has(ch)) continue;
    if (ch === " " || ch === "\n" || ch === "\t") {
      pushToken(tokens, "rest", 0.36, 0.06);
      continue;
    }
    if (PAUSE_CHARS.has(ch)) {
      pushToken(tokens, "rest", 1.55, 0);
      continue;
    }
    // Skip virama / nukta modifiers (handled via lookahead below)
    if (ch === "्" || ch === "़") continue;

    // ── Devanagari Hindi ──
    if (DEVANAGARI_VOWEL_MAP[ch]) {
      const m = DEVANAGARI_VOWEL_MAP[ch];
      pushToken(tokens, m.v, m.w, m.o);
      continue;
    }
    if (DEVANAGARI_MATRA_MAP[ch]) {
      const m = DEVANAGARI_MATRA_MAP[ch];
      pushToken(tokens, m.v, m.w, m.o);
      continue;
    }
    if (DEVANAGARI_CONSONANT_MAP[ch]) {
      const c = DEVANAGARI_CONSONANT_MAP[ch];
      const nextIsVirama = next === "्";
      const nextIsMatra = Boolean(DEVANAGARI_MATRA_MAP[next]);
      pushToken(tokens, c.v, nextIsVirama ? c.w * 0.72 : c.w, c.o);
      // Inherent schwa "अ" when consonant has no virama and no explicit matra (and isn't word-final)
      if (!nextIsVirama && !nextIsMatra && next && next !== " " && !PAUSE_CHARS.has(next)) {
        pushToken(tokens, "aa", 0.62, 0.62);
      }
      continue;
    }

    // ── Latin / English / Hinglish digraphs ──
    const pair = low + lowNext;
    if (pair === "oo" || pair === "ou" || pair === "ow") {
      pushToken(tokens, "oo", 1.45, 0.78);
      i++;
      continue;
    }
    if (pair === "ee" || pair === "ea" || pair === "ie" || pair === "ey") {
      pushToken(tokens, "ee", 1.4, 0.68);
      i++;
      continue;
    }
    if (pair === "ai" || pair === "ay" || pair === "au" || pair === "aw" || pair === "aa") {
      pushToken(tokens, "aa", 1.5, 0.94);
      i++;
      continue;
    }
    if (pair === "sh" || pair === "ch") {
      pushToken(tokens, "oo", 0.62, 0.45);
      i++;
      continue;
    }
    if (pair === "th" || pair === "ph") {
      pushToken(tokens, pair === "ph" ? "fv" : "ee", 0.62, pair === "ph" ? 0.3 : 0.42);
      i++;
      continue;
    }

    // ── Latin single letters ──
    if (low === "m" || low === "b" || low === "p") {
      pushToken(tokens, "closed", 0.62, 0);
    } else if (low === "f" || low === "v") {
      pushToken(tokens, "fv", 0.62, 0.28);
    } else if (low === "o" || low === "u" || low === "w" || low === "q") {
      pushToken(tokens, "oo", 1.05, 0.72);
    } else if (low === "e" || low === "i" || low === "y") {
      // Soft skip silent trailing 'e' on longer words
      const isTrailingE = low === "e" && (!next || next === " " || PAUSE_CHARS.has(next)) && tokens.length > 2;
      if (!isTrailingE) {
        pushToken(tokens, "ee", 1.0, 0.64);
      }
    } else if (low === "a") {
      pushToken(tokens, "aa", 1.15, 0.96);
    } else if (low === "h" || low === "k" || low === "g") {
      pushToken(tokens, "aa", 0.46, 0.56);
    } else if (/[a-z]/.test(low)) {
      pushToken(tokens, "ee", 0.45, 0.4);
    } else if (/\d/.test(low)) {
      pushToken(tokens, "aa", 0.72, 0.64);
    }
  }

  return tokens.filter((t, idx) => !(idx === 0 && t.viseme === "rest"));
}

export function estimateSpeechDurationMs(text: string): number {
  const clean = text.replace(/[\u{1F300}-\u{1FAFF}]/gu, "").trim();
  if (!clean) return 0;
  // ~13.8 chars/sec matches natural Hindi/English conversational cafe voice pace
  return Math.max(1200, Math.min(12_000, Math.round(clean.length * 72 + 260)));
}

export function buildVisemeTimeline(text: string, durationMs?: number): VisemeKeyframe[] {
  const tokens = tokenizeText(text);
  if (tokens.length === 0) return [];

  const totalWeight = tokens.reduce((sum, t) => sum + t.weight, 0);
  const totalMs = durationMs && durationMs > 200 ? durationMs : estimateSpeechDurationMs(text);

  const out: VisemeKeyframe[] = [];
  let cursor = 0;
  for (const tok of tokens) {
    const segMs = (tok.weight / totalWeight) * totalMs;
    out.push({
      viseme: tok.viseme,
      startMs: cursor,
      endMs: cursor + segMs,
      openness: tok.openness,
    });
    cursor += segMs;
  }
  return out;
}

export function sampleVisemeAt(
  timeline: VisemeKeyframe[],
  elapsedMs: number,
  audioMouthOpen = 0
): { viseme: MascotViseme; jawScale: number } {
  if (timeline.length === 0 || elapsedMs < 0) {
    return { viseme: "rest", jawScale: 1 };
  }
  const last = timeline[timeline.length - 1];
  if (elapsedMs >= last.endMs) {
    return { viseme: "rest", jawScale: 1 };
  }

  // Binary search active keyframe
  let lo = 0;
  let hi = timeline.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (timeline[mid].endMs <= elapsedMs) lo = mid + 1;
    else hi = mid;
  }
  const kf = timeline[lo];

  // If live audio amplitude is driving strongly, blend RMS energy into jaw openness
  const rmsNorm = Math.max(0, Math.min(100, audioMouthOpen)) / 100;
  if (rmsNorm > 0.03) {
    // Real audio playing: gently relax open vowels during micro-silences, boost on loud syllables
    if (rmsNorm < 0.08 && kf.viseme !== "closed") {
      return { viseme: "rest", jawScale: 1 };
    }
    const jawScale = 0.8 + rmsNorm * 0.42;
    return { viseme: kf.viseme, jawScale };
  }

  return { viseme: kf.viseme, jawScale: 0.92 + kf.openness * 0.16 };
}

/**
 * Fallback helper when only audio RMS `mouthOpen` is supplied (no text),
 * e.g., when dragging the manual mouthOpen slider in /mascot-preview.
 */
export function visemeFromMouthOpen(mouthOpen: number): { viseme: MascotViseme; jawScale: number } {
  if (mouthOpen <= 4) return { viseme: "rest", jawScale: 1 };
  if (mouthOpen < 18) return { viseme: "closed", jawScale: 1 };
  if (mouthOpen < 42) return { viseme: "fv", jawScale: 0.96 };
  if (mouthOpen < 66) return { viseme: "ee", jawScale: 0.95 + (mouthOpen - 42) / 140 };
  if (mouthOpen < 84) return { viseme: "oo", jawScale: 0.96 + (mouthOpen - 66) / 120 };
  return { viseme: "aa", jawScale: 0.95 + (mouthOpen - 84) / 80 };
}
