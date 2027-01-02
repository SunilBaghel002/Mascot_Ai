"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildVisemeTimeline,
  estimateSpeechDurationMs,
  sampleVisemeAt,
  visemeFromMouthOpen,
  type MascotViseme,
  type VisemeKeyframe,
} from "./textVisemeSync";

interface UseAudioLipSyncOptions {
  /** Noise floor below which the mouth stays closed (0..1). */
  noiseFloor?: number;
  /** Multiplier applied after subtracting noiseFloor. */
  gain?: number;
  /** Smoothing factor while opening (0..1). Higher = snappier. */
  attack?: number;
  /** Smoothing factor while closing (0..1). Lower = softer settle. */
  release?: number;
}

export function useAudioLipSync(options: UseAudioLipSyncOptions = {}) {
  const {
    noiseFloor = 0.02,
    gain = 320,
    attack = 0.55,
    release = 0.25,
  } = options;

  const [mouthOpen, setMouthOpen] = useState(0);
  const [viseme, setViseme] = useState<MascotViseme>("rest");
  const [jawScale, setJawScale] = useState(1);
  const [isPlaying, setIsPlaying] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceMapRef = useRef<WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>>(new WeakMap());
  const rafRef = useRef<number | null>(null);
  const currentRef = useRef(0);
  const simTimerRef = useRef<number | null>(null);
  const textRafRef = useRef<number | null>(null);
  const lastVisemeRef = useRef<MascotViseme>("rest");
  const lastJawRef = useRef(1);

  const setVisemeState = useCallback((nextV: MascotViseme, nextJaw: number) => {
    const roundedJaw = Math.round(nextJaw * 20) / 20;
    if (lastVisemeRef.current !== nextV) {
      lastVisemeRef.current = nextV;
      setViseme(nextV);
    }
    if (lastJawRef.current !== roundedJaw) {
      lastJawRef.current = roundedJaw;
      setJawScale(roundedJaw);
    }
  }, []);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (simTimerRef.current !== null) {
      window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    if (textRafRef.current !== null) {
      cancelAnimationFrame(textRafRef.current);
      textRafRef.current = null;
    }
    currentRef.current = 0;
    setMouthOpen(0);
    setVisemeState("rest", 1);
    setIsPlaying(false);
  }, [setVisemeState]);

  /**
   * Call inside a direct user click/tap gesture (required for iOS Safari AudioContext unlock).
   */
  const unlockAudioContext = useCallback(async () => {
    if (typeof window === "undefined") return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === "suspended") {
      try {
        await audioCtxRef.current.resume();
      } catch {
        // Ignore resume rejection if triggered outside user gesture.
      }
    }
    return audioCtxRef.current;
  }, []);

  /**
   * Attach an HTMLAudioElement and drive both `mouthOpen` (0..100 RMS) AND
   * text-synchronized `viseme` / `jawScale` when `speechText` is provided.
   */
  const attachAudioElement = useCallback(
    async (audioEl: HTMLAudioElement, speechText?: string) => {
      const ctx = await unlockAudioContext();
      if (!ctx || ctx.state !== "running") return;

      if (!analyserRef.current) {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        analyser.connect(ctx.destination);
        analyserRef.current = analyser;
      }

      const analyser = analyserRef.current;
      let source = sourceMapRef.current.get(audioEl);
      if (!source) {
        source = ctx.createMediaElementSource(audioEl);
        source.connect(analyser);
        sourceMapRef.current.set(audioEl, source);
      }

      const cleanText = speechText?.trim() ?? "";
      let timelineDurMs = cleanText ? estimateSpeechDurationMs(cleanText) : 0;
      let timeline: VisemeKeyframe[] = cleanText ? buildVisemeTimeline(cleanText, timelineDurMs) : [];

      const data = new Uint8Array(analyser.fftSize);
      setIsPlaying(true);

      const tick = () => {
        if (audioEl.paused || audioEl.ended) {
          stopLoop();
          return;
        }
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const normalized = (data[i] - 128) / 128;
          sumSq += normalized * normalized;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const target =
          rms < noiseFloor ? 0 : Math.min(100, Math.round((rms - noiseFloor) * gain));
        const factor = target > currentRef.current ? attack : release;
        const next = currentRef.current + (target - currentRef.current) * factor;
        currentRef.current = next < 1 ? 0 : next;
        const nextMouth = Math.round(currentRef.current);
        setMouthOpen(nextMouth);

        // Rebuild timeline once real audio duration resolves so sync locks syllable-for-syllable!
        if (cleanText && Number.isFinite(audioEl.duration) && audioEl.duration > 0.25) {
          const exactDurMs = Math.round(audioEl.duration * 1000);
          if (Math.abs(exactDurMs - timelineDurMs) > 120) {
            timelineDurMs = exactDurMs;
            timeline = buildVisemeTimeline(cleanText, exactDurMs);
          }
        }

        if (timeline.length > 0) {
          const sampled = sampleVisemeAt(timeline, audioEl.currentTime * 1000, nextMouth);
          setVisemeState(sampled.viseme, sampled.jawScale);
        } else {
          const fallback = visemeFromMouthOpen(nextMouth);
          setVisemeState(fallback.viseme, fallback.jawScale);
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(tick);
    },
    [attack, gain, noiseFloor, release, setVisemeState, stopLoop, unlockAudioContext]
  );

  /**
   * Drives exact Hindi/Hinglish/English text-synchronized lip-sync with NO audio file required
   * (used for /mascot-preview QA across all 9 moods and graceful fallback previews).
   */
  const startTextLipSync = useCallback(
    (text: string, durationMs?: number) => {
      stopLoop();
      const clean = text.trim();
      if (!clean) return;
      const totalMs = durationMs && durationMs > 200 ? durationMs : estimateSpeechDurationMs(clean);
      const timeline = buildVisemeTimeline(clean, totalMs);
      if (timeline.length === 0) return;

      setIsPlaying(true);
      const startedAt = performance.now();

      const tick = (now: number) => {
        const elapsed = now - startedAt;
        if (elapsed >= totalMs) {
          stopLoop();
          return;
        }
        const sampled = sampleVisemeAt(timeline, elapsed, 0);
        setVisemeState(sampled.viseme, sampled.jawScale);
        const pseudoOpen =
          sampled.viseme === "rest"
            ? 0
            : sampled.viseme === "closed"
              ? 12
              : sampled.viseme === "fv"
                ? 36
                : sampled.viseme === "ee"
                  ? 60
                  : sampled.viseme === "oo"
                    ? 74
                    : 92;
        currentRef.current = pseudoOpen;
        setMouthOpen(pseudoOpen);
        textRafRef.current = requestAnimationFrame(tick);
      };

      textRafRef.current = requestAnimationFrame(tick);
    },
    [setVisemeState, stopLoop]
  );

  /**
   * Simulates lively Hindi syllable amplitude spikes (for /mascot-preview testing without audio).
   */
  const startSimulatedSpeech = useCallback(
    (durationMs = 4000) => {
      stopLoop();
      setIsPlaying(true);
      const startedAt = Date.now();
      simTimerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - startedAt;
        if (elapsed >= durationMs) {
          stopLoop();
          return;
        }
        const wave = Math.sin(elapsed / 95) * 0.5 + 0.5;
        const burst = Math.sin(elapsed / 260) > -0.35 ? 1 : 0.12;
        const jitter = 0.72 + Math.random() * 0.28;
        const target = Math.min(100, Math.round(wave * burst * jitter * 96));
        currentRef.current = target;
        setMouthOpen(target);
        const fb = visemeFromMouthOpen(target);
        setVisemeState(fb.viseme, fb.jawScale);
      }, 45);
    },
    [setVisemeState, stopLoop]
  );

  useEffect(() => {
    return () => {
      stopLoop();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [stopLoop]);

  return {
    mouthOpen,
    setMouthOpen,
    viseme,
    setViseme,
    jawScale,
    isPlaying,
    unlockAudioContext,
    attachAudioElement,
    startTextLipSync,
    startSimulatedSpeech,
    stopLipSync: stopLoop,
  };
}
