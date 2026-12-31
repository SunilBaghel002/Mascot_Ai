"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
  const [isPlaying, setIsPlaying] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const currentRef = useRef(0);
  const simTimerRef = useRef<number | null>(null);
  const decodeTokenRef = useRef(0);

  const stopLoop = useCallback(() => {
    decodeTokenRef.current += 1;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (simTimerRef.current !== null) {
      window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    currentRef.current = 0;
    setMouthOpen(0);
    setIsPlaying(false);
  }, []);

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
    (audioEl: HTMLAudioElement, token: number) => {
      const startedAt = Date.now();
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
        setMouthOpen(Math.round(currentRef.current));
        rafRef.current = requestAnimationFrame(tick);
      };
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(tick);
    },
    [attack, release, stopLoop]
  );

  /**
   * Drives mouthOpen (0..100) from decoded PCM RMS envelope synced to audioEl.currentTime.
   * NEVER hijacks audioEl via createMediaElementSource, guaranteeing crystal-clear native
   * speaker playback across React Strict Mode, HMR, iOS Safari, Chrome, and Edge.
   */
  const attachAudioBlob = useCallback(
    async (audioEl: HTMLAudioElement, blob: Blob) => {
      stopLoop();
      const token = decodeTokenRef.current;
      // Start smooth fallback immediately so lip-sync begins with zero delay
      runFallbackPulseLoop(audioEl, token);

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
          setMouthOpen(Math.round(currentRef.current));
          rafRef.current = requestAnimationFrame(tick);
        };

        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(tick);
      } catch {
        // Keep fallback syllable animation running; native <audio> playback is untouched.
      }
    },
    [attack, gain, noiseFloor, release, runFallbackPulseLoop, stopLoop, unlockAudioContext]
  );

  /**
   * Backward-compatible non-destructive attachment for an HTMLAudioElement.
   * Deliberately avoids createMediaElementSource so native audio playback can never break.
   */
  const attachAudioElement = useCallback(
    async (audioEl: HTMLAudioElement) => {
      stopLoop();
      const token = decodeTokenRef.current;
      runFallbackPulseLoop(audioEl, token);
    },
    [runFallbackPulseLoop, stopLoop]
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
      }, 45);
    },
    [stopLoop]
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
    isPlaying,
    unlockAudioContext,
    attachAudioBlob,
    attachAudioElement,
    startSimulatedSpeech,
    stopLipSync: stopLoop,
  };
}
