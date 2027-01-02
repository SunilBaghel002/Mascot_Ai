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
  const [viseme, setVisemeRaw] = useState<MascotViseme>("rest");
  const [jawScale, setJawScale] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const textRafRef = useRef<number | null>(null);
  const currentRef = useRef(0);
  const visemeRef = useRef<MascotViseme>("rest");
  const jawRef = useRef(0);
  const simTimerRef = useRef<number | null>(null);
  const decodeTokenRef = useRef(0);

  const setVisemeState = useCallback((nextViseme: MascotViseme, nextJaw: number) => {
    const roundedJaw = Math.round(nextJaw * 100) / 100;
    if (visemeRef.current !== nextViseme) {
      visemeRef.current = nextViseme;
      setVisemeRaw(nextViseme);
    }
    if (Math.abs(jawRef.current - roundedJaw) >= 0.02) {
      jawRef.current = roundedJaw;
      setJawScale(roundedJaw);
    }
  }, []);

  const setViseme = useCallback(
    (nextViseme: MascotViseme) => {
      const defaultJaw =
        nextViseme === "rest"
          ? 0
          : nextViseme === "closed"
            ? 0.08
            : nextViseme === "fv"
              ? 0.35
              : nextViseme === "ee"
                ? 0.65
                : nextViseme === "oo"
                  ? 0.78
                  : 1;
      setVisemeState(nextViseme, defaultJaw);
    },
    [setVisemeState]
  );

  const stopLoop = useCallback(() => {
    decodeTokenRef.current += 1;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (textRafRef.current !== null) {
      cancelAnimationFrame(textRafRef.current);
      textRafRef.current = null;
    }
    if (simTimerRef.current !== null) {
      window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    currentRef.current = 0;
    setMouthOpen(0);
    setVisemeState("rest", 0);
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

    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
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
   * Non-destructive syllable animation tied strictly to an HTMLAudioElement's
   * playback state (never calls createMediaElementSource, so native audio
   * output can never be silenced by a closed/suspended AudioContext or Strict Mode).
   */
  const runFallbackPulseLoop = useCallback(
    (audioEl: HTMLAudioElement, token: number, speechText?: string) => {
      const startedAt = Date.now();
      const cleanText = speechText?.trim() ?? "";
      let timelineDurMs = cleanText ? estimateSpeechDurationMs(cleanText) : 0;
      let timeline: VisemeKeyframe[] = cleanText
        ? buildVisemeTimeline(cleanText, timelineDurMs)
        : [];
      setIsPlaying(true);

      const tick = () => {
        if (decodeTokenRef.current !== token || audioEl.paused || audioEl.ended) {
          if (decodeTokenRef.current === token) stopLoop();
          return;
        }
        const elapsed = Date.now() - startedAt;
        const wave = Math.sin(elapsed / 90) * 0.5 + 0.5;
        const burst = Math.sin(elapsed / 250) > -0.3 ? 1 : 0.14;
        const target = Math.min(100, Math.round(wave * burst * 88));
        const factor = target > currentRef.current ? attack : release;
        const next = currentRef.current + (target - currentRef.current) * factor;
        currentRef.current = next < 1 ? 0 : next;
        const nextMouth = Math.round(currentRef.current);
        setMouthOpen(nextMouth);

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
    [attack, release, setVisemeState, stopLoop]
  );

  /**
   * Drives mouthOpen (0..100) AND text-synchronized viseme/jawScale from a decoded
   * PCM RMS envelope synced to audioEl.currentTime. NEVER calls createMediaElementSource.
   */
  const attachAudioBlob = useCallback(
    async (audioEl: HTMLAudioElement, blob: Blob, speechText?: string) => {
      stopLoop();
      const token = decodeTokenRef.current;
      // Start smooth fallback immediately so lip-sync begins with zero delay
      runFallbackPulseLoop(audioEl, token, speechText);

      try {
        const ctx = await unlockAudioContext();
        if (!ctx || decodeTokenRef.current !== token || audioEl.paused || audioEl.ended) {
          return;
        }
        const arrayBuffer = await blob.arrayBuffer();
        const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
        if (decodeTokenRef.current !== token || audioEl.paused || audioEl.ended) {
          return;
        }

        const cleanText = speechText?.trim() ?? "";
        const exactDurMs = Math.max(200, Math.round(audioBuffer.duration * 1000));
        const timeline: VisemeKeyframe[] = cleanText
          ? buildVisemeTimeline(cleanText, exactDurMs)
          : [];

        // Precompute 25ms RMS envelope frames from channel 0
        const samples = audioBuffer.getChannelData(0);
        const frameSize = Math.max(1, Math.floor(audioBuffer.sampleRate * 0.025));
        const frameCount = Math.ceil(samples.length / frameSize);
        const envelope = new Float32Array(frameCount);
        for (let f = 0; f < frameCount; f++) {
          const start = f * frameSize;
          const end = Math.min(samples.length, start + frameSize);
          let sumSq = 0;
          for (let i = start; i < end; i++) {
            const s = samples[i]!;
            sumSq += s * s;
          }
          envelope[f] = Math.sqrt(sumSq / Math.max(1, end - start));
        }

        const tick = () => {
          if (decodeTokenRef.current !== token || audioEl.paused || audioEl.ended) {
            if (decodeTokenRef.current === token) stopLoop();
            return;
          }
          const idx = Math.min(
            frameCount - 1,
            Math.max(0, Math.floor((audioEl.currentTime * audioBuffer.sampleRate) / frameSize))
          );
          const rms = envelope[idx] ?? 0;
          const target =
            rms < noiseFloor ? 0 : Math.min(100, Math.round((rms - noiseFloor) * gain));
          const factor = target > currentRef.current ? attack : release;
          const next = currentRef.current + (target - currentRef.current) * factor;
          currentRef.current = next < 1 ? 0 : next;
          const nextMouth = Math.round(currentRef.current);
          setMouthOpen(nextMouth);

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
      } catch {
        // Keep fallback syllable animation running; native <audio> playback is untouched.
      }
    },
    [attack, gain, noiseFloor, release, runFallbackPulseLoop, setVisemeState, stopLoop, unlockAudioContext]
  );

  /**
   * Drives mouthOpen (0..100) AND text-synchronized viseme/jawScale directly from
   * a Web Audio AnalyserNode during AudioBufferSourceNode playback.
   */
  const startAnalyserLipSync = useCallback(
    (
      analyser: AnalyserNode,
      durationMs: number,
      speechText?: string,
      isStillPlaying?: () => boolean
    ) => {
      stopLoop();
      const token = decodeTokenRef.current;
      const cleanText = speechText?.trim() ?? "";
      const safeDurMs = Math.max(200, Math.round(durationMs));
      const timeline: VisemeKeyframe[] = cleanText
        ? buildVisemeTimeline(cleanText, safeDurMs)
        : [];
      const data = new Uint8Array(analyser.fftSize);
      const startedAt = performance.now();
      setIsPlaying(true);

      const tick = (now: number) => {
        if (decodeTokenRef.current !== token) return;
        const elapsed = now - startedAt;
        if (elapsed >= safeDurMs + 150 || (isStillPlaying && !isStillPlaying())) {
          stopLoop();
          return;
        }
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i]! - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const target =
          rms < noiseFloor ? 0 : Math.min(100, Math.round((rms - noiseFloor) * gain));
        const factor = target > currentRef.current ? attack : release;
        const next = currentRef.current + (target - currentRef.current) * factor;
        currentRef.current = next < 1 ? 0 : next;
        const nextMouth = Math.round(currentRef.current);
        setMouthOpen(nextMouth);

        if (timeline.length > 0) {
          const sampled = sampleVisemeAt(timeline, elapsed, nextMouth);
          setVisemeState(sampled.viseme, sampled.jawScale);
        } else {
          const fallback = visemeFromMouthOpen(nextMouth);
          setVisemeState(fallback.viseme, fallback.jawScale);
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [attack, gain, noiseFloor, release, setVisemeState, stopLoop]
  );

  /**
   * Backward-compatible non-destructive attachment for an HTMLAudioElement.
   * Deliberately avoids createMediaElementSource so native audio playback can never break.
   */
  const attachAudioElement = useCallback(
    async (audioEl: HTMLAudioElement, speechText?: string) => {
      stopLoop();
      const token = decodeTokenRef.current;
      runFallbackPulseLoop(audioEl, token, speechText);
    },
    [runFallbackPulseLoop, stopLoop]
  );

  /**
   * Drives exact Hindi/Hinglish/English text-synchronized lip-sync with NO audio file required
   * (used for /mascot-preview QA and browser speechSynthesis 402 fallback).
   */
  const startTextLipSync = useCallback(
    (text: string, durationMs?: number) => {
      stopLoop();
      const clean = text.trim();
      if (!clean) return;
      const totalMs =
        durationMs && durationMs > 200 ? durationMs : estimateSpeechDurationMs(clean);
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
    attachAudioBlob,
    attachAudioElement,
    startAnalyserLipSync,
    startTextLipSync,
    startSimulatedSpeech,
    stopLipSync: stopLoop,
  };
}
