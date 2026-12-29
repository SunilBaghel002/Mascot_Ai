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
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceMapRef = useRef<WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>>(new WeakMap());
  const rafRef = useRef<number | null>(null);
  const currentRef = useRef(0);
  const simTimerRef = useRef<number | null>(null);

  const stopLoop = useCallback(() => {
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
   * Attach an HTMLAudioElement and drive mouthOpen (0..100) from real-time RMS volume.
   */
  const attachAudioElement = useCallback(
    async (audioEl: HTMLAudioElement) => {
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
        setMouthOpen(Math.round(currentRef.current));
        rafRef.current = requestAnimationFrame(tick);
      };

      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(tick);
    },
    [attack, gain, noiseFloor, release, stopLoop, unlockAudioContext]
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
    attachAudioElement,
    startSimulatedSpeech,
    stopLipSync: stopLoop,
  };
}
