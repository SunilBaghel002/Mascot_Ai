"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useLocationStore } from "@/store/location";
import { splitTextForPipelinedTTS } from "@/lib/mascot/normalizer";
import { useAudioLipSync } from "@/lib/mascot-ui/useAudioLipSync";
import { buildGreetingForLanguage, getInitialChipsForLanguage } from "@/components/landing/copy";
import type {
  MascotErrorCode,
  MascotQuickChip,
  MascotSttResponse,
} from "@/types/mascot";
import {
  refreshDeliveryFeeFromLocation,
} from "./MascotActionBridge";
import { sendTurn } from "./chatTurn";
import { useMascotStore, saveSession, RETENTION } from "./useMascotStore";

// Tuned hands-free VAD constants matched verbatim with app/mascot-agent-test/page.tsx
const VAD_SPEECH_THRESHOLD = 0.045; // Ignores laptop fans, clicks, faint background noise
const VAD_TRIGGER_FRAMES = 4; // Require sustained speech before starting recorder
const VAD_MIN_VOICED_FRAMES = 6; // Drop tiny coughs/bumps before calling STT
const VAD_POST_TTS_COOLDOWN_MS = 650; // Prevent speaker echo from re-triggering mic
const VAD_SILENCE_STOP_MS = 1100; // Natural mid-sentence pause tolerance
const VAD_SHORT_UTT_GRACE_MS = 600; // Extra grace on short openers (<1.2s)
const VAD_MIN_SPEECH_MS = 450;
const VAD_MAX_UTTERANCE_MS = 18_000;
const SPEECH_AUDIO_BITRATE = 32_000;
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
const INACTIVITY_TIMEOUT_MS = 90_000;

function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

function buildInitialGreetingHindi(savedName: string): string {
  const istHour = new Date(Date.now() + 5.5 * 60 * 60 * 1000).getUTCHours();
  const periodHindi =
    istHour >= 5 && istHour < 12
      ? "गुड मॉर्निंग"
      : istHour >= 12 && istHour < 17
        ? "गुड आफ्टरनून"
        : "गुड इवनिंग";

  if (savedName) {
    return `नमस्ते ${savedName} जी! ${periodHindi} — आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?`;
  }
  return `नमस्ते! ${periodHindi} — आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?`;
}

export interface UseMascotSessionOptions {
  onFilterMenuInline?: (args: {
    categorySlug?: string;
    categoryName?: string;
    searchQuery?: string;
    isVeg?: boolean;
    maxPrice?: number;
  }) => boolean;
  onOpenItemInline?: (args: { menuItemId: string; itemName: string }) => boolean;
}

export function useMascotSession(options?: UseMascotSessionOptions) {
  const pathname = usePathname();
  const router = useRouter();
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  // Audio playback & lip-sync refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);

  // Continuous hands-free VAD refs (mirrors app/mascot-agent-test/page.tsx)
  const liveVoiceRef = useRef(false);
  const isBusyRef = useRef(false);
  const isSpeakingTtsRef = useRef(false);
  const showCustomerFormRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const vadAudioCtxRef = useRef<AudioContext | null>(null);
  const vadAnalyserRef = useRef<AnalyserNode | null>(null);
  const vadRafRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const speechStartedAtRef = useRef<number | null>(null);
  const lastVoiceAtRef = useRef(0);
  const isRecordingUtteranceRef = useRef(false);
  const triggerFramesRef = useRef(0);
  const voicedFramesRef = useRef(0);
  const ttsEndedAtRef = useRef(0);

  const inactivityTimerRef = useRef<number | null>(null);
  const menuChipsLoadedRef = useRef(false);
  const mountedRef = useRef(true);

  const {
    mouthOpen,
    viseme,
    jawScale,
    unlockAudioContext,
    attachAudioElement,
    stopLipSync,
  } = useAudioLipSync();

  // Keep showCustomerFormRef synced so VAD pauses politely while user types in the form
  const showCustomerForm = useMascotStore((s) => s.showCustomerForm);
  useEffect(() => {
    showCustomerFormRef.current = showCustomerForm;
  }, [showCustomerForm]);

  const stopTts = useCallback(() => {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    isSpeakingTtsRef.current = false;
    useMascotStore.getState().setSpeaking(false);
    stopLipSync();
  }, [stopLipSync]);

  const clearInactivityTimer = useCallback(() => {
    if (inactivityTimerRef.current !== null) {
      window.clearTimeout(inactivityTimerRef.current);
      inactivityTimerRef.current = null;
    }
  }, []);

  const stopLiveVoice = useCallback(
    (nextMood: "idle" | "error_offline" = "idle") => {
      liveVoiceRef.current = false;
      isRecordingUtteranceRef.current = false;
      speechStartedAtRef.current = null;
      triggerFramesRef.current = 0;
      voicedFramesRef.current = 0;

      if (vadRafRef.current !== null) {
        cancelAnimationFrame(vadRafRef.current);
        vadRafRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      recorderRef.current = null;
      chunksRef.current = [];

      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;

      vadAudioCtxRef.current?.close().catch(() => {});
      vadAudioCtxRef.current = null;
      vadAnalyserRef.current = null;

      stopTts();

      const mascot = useMascotStore.getState();
      mascot.setRecording(false);
      mascot.setUserSpeaking(false);
      mascot.setSpeaking(false);
      mascot.setMood(nextMood);
    },
    [stopTts]
  );

  const bumpInactivityTimer = useCallback(() => {
    clearInactivityTimer();
    const state = useMascotStore.getState();
    if (!state.isOpen) return;
    if (state.inactivityPaused) state.setInactivityPaused(false);
    inactivityTimerRef.current = window.setTimeout(() => {
      const current = useMascotStore.getState();
      if (!current.isOpen || isBusyRef.current || isSpeakingTtsRef.current) return;
      if (liveVoiceRef.current) {
        stopLiveVoice("idle");
      }
      current.setInactivityPaused(true);
      current.setMood("idle");
      current.setMascotReply(
        "मैं थोड़ी देर के लिए पॉज़ हो गया हूँ — दोबारा बात करने के लिए माइक दबाएँ या नीचे चिप चुनें।"
      );
    }, INACTIVITY_TIMEOUT_MS);
  }, [clearInactivityTimer, stopLiveVoice]);

  useEffect(() => {
    mountedRef.current = true;
    useMascotStore.getState().hydrateSession();
    const expire = () => {
      const state = useMascotStore.getState();
      if (state.hasGreeted && !state.isBusy && Date.now() - state.updatedAt >= RETENTION) {
        stopLiveVoice();
        state.resetSession();
      }
    };
    const expiration = window.setInterval(expire, 30_000);
    document.addEventListener("visibilitychange", expire);
    return () => {
      document.removeEventListener("visibilitychange", expire);
      window.clearInterval(expiration);
      mountedRef.current = false;
      clearInactivityTimer();
      stopLiveVoice("idle");
    };
  }, [clearInactivityTimer, stopLiveVoice]);

  // Sync persisted location address into mascot form when empty
  const locationAddress = useLocationStore((s) => s.address);
  useEffect(() => {
    if (!locationAddress) return;
    const state = useMascotStore.getState();
    if (useLocationStore.getState().address === locationAddress && !state.deliveryAddress) {
      state.setDeliveryAddress(locationAddress);
    }
  }, [locationAddress]);

  const fetchTtsBlob = useCallback(async (text: string, signal: AbortSignal): Promise<Blob> => {
    const res = await fetch("/api/mascot/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(err.message || `TTS error (${res.status})`);
    }
    return res.blob();
  }, []);

  const playBlobWithLipSync = useCallback(
    async (blob: Blob, signal: AbortSignal, speechText?: string): Promise<void> => {
      const el = audioRef.current;
      if (!el || signal.aborted || useMascotStore.getState().isMuted) return;

      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      el.src = url;
      el.currentTime = 0;

      isSpeakingTtsRef.current = true;
      useMascotStore.getState().setSpeaking(true);

      await new Promise<void>((resolvePlay) => {
        const finish = () => {
          el.removeEventListener("ended", finish);
          el.removeEventListener("error", finish);
          signal.removeEventListener("abort", onAbort);
          stopLipSync();
          resolvePlay();
        };
        const onAbort = () => {
          el.pause();
          finish();
        };
        el.addEventListener("ended", finish);
        el.addEventListener("error", finish);
        signal.addEventListener("abort", onAbort, { once: true });

        el.play()
          .then(() => {
            if (!signal.aborted) {
              void attachAudioElement(el, speechText);
            }
          })
          .catch(finish);
      });
    },
    [attachAudioElement, stopLipSync]
  );

  const speakHindi = useCallback(
    async (text: string) => {
      if (useMascotStore.getState().isMuted || !text.trim()) return;
      stopTts();
      const abortCtrl = new AbortController();
      ttsAbortRef.current = abortCtrl;

      const chunks = splitTextForPipelinedTTS(text);
      if (chunks.length === 0) return;

      isSpeakingTtsRef.current = true;
      useMascotStore.getState().setSpeaking(true);

      try {
        const chunkPromises = chunks.map((chunk) =>
          fetchTtsBlob(chunk, abortCtrl.signal)
        );
        const firstBlob = await chunkPromises[0];
        if (!abortCtrl.signal.aborted && firstBlob) {
          await playBlobWithLipSync(firstBlob, abortCtrl.signal, chunks[0]);
        }
        if (chunkPromises.length > 1 && !abortCtrl.signal.aborted) {
          const secondBlob = await chunkPromises[1];
          if (!abortCtrl.signal.aborted && secondBlob) {
            await playBlobWithLipSync(secondBlob, abortCtrl.signal, chunks[1]);
          }
        }
      } catch {
        // Non-fatal: caption text is already visible even if TTS fails or quota hits
      } finally {
        isSpeakingTtsRef.current = false;
        ttsEndedAtRef.current = Date.now();
        triggerFramesRef.current = 0;
        useMascotStore.getState().setSpeaking(false);
        if (ttsAbortRef.current === abortCtrl) {
          ttsAbortRef.current = null;
        }
      }
    },
    [fetchTtsBlob, playBlobWithLipSync, stopTts]
  );

  const loadDynamicInitialChips = useCallback(async () => {
    if (menuChipsLoadedRef.current) return;
    menuChipsLoadedRef.current = true;
    try {
      const res = await fetch("/api/mascot/menu-context");
      if (!res.ok) return;
      const menu = (await res.json()) as {
        categories?: Array<{ id: string; slug: string; name: string }>;
        items?: Array<{ categoryId?: string; categorySlug?: string }>;
      };
      if (!menu.categories?.length) return;
      const itemCountByCat = new Map<string, number>();
      for (const item of menu.items ?? []) {
        if (item.categoryId) {
          itemCountByCat.set(item.categoryId, (itemCountByCat.get(item.categoryId) ?? 0) + 1);
        }
        if (item.categorySlug) {
          itemCountByCat.set(item.categorySlug, (itemCountByCat.get(item.categorySlug) ?? 0) + 1);
        }
      }
      const cleanCategories = menu.categories.filter((c) => {
        const nameLower = c.name.toLowerCase().trim();
        if (nameLower === "test category" || nameLower === "general") return false;
        const count =
          (itemCountByCat.get(c.id) ?? 0) + (itemCountByCat.get(c.slug) ?? 0);
        return menu.items ? count > 0 : true;
      });
      const priorities: Array<{ test: RegExp; emoji: string; label: string; value: string }> = [
        { test: /pizza/i, emoji: "🍕", label: "Pizza", value: "Pizza dikhao" },
        { test: /burger/i, emoji: "🍔", label: "Burgers", value: "Burger dikhao" },
        { test: /momo|garlic\s*bread|fries/i, emoji: "🥟", label: "Momos", value: "Momos dikhao" },
        { test: /cold\s*drink|beverage|mocktail|shake/i, emoji: "🥤", label: "Drinks", value: "Cold drinks dikhao" },
      ];
      const picked: MascotQuickChip[] = [];
      const usedSlugs = new Set<string>();
      for (const p of priorities) {
        const found = cleanCategories.find((c) => p.test.test(c.name) && !usedSlugs.has(c.slug));
        if (found) {
          usedSlugs.add(found.slug);
          picked.push({
            id: `init-${found.slug}`,
            label: `${p.emoji} ${p.label}`,
            value: p.value,
          });
        }
      }
      for (const c of cleanCategories) {
        if (picked.length >= 4) break;
        if (usedSlugs.has(c.slug)) continue;
        usedSlugs.add(c.slug);
        picked.push({
          id: `init-${c.slug}`,
          label: `🍽️ ${c.name.trim()}`,
          value: `${c.name.trim()} dikhao`,
        });
      }
      if (picked.length > 0 && useMascotStore.getState().history.length <= 1) {
        useMascotStore.getState().setQuickChips(picked);
      }
    } catch {
      // Keep default quick chips on error
    }
  }, []);

  const runChatTurn = useCallback(
    async (transcript: string, retry = false) => {
      const clean = transcript.trim();
      if (!clean || useMascotStore.getState().isBusy) return;
      useMascotStore.getState().hydrateSession();
      stopTts();
      bumpInactivityTimer();
      isBusyRef.current = true;
      try {
        const reply = await sendTurn(
          clean,
          {
            pathname: pathname || "/",
            navigate: (url) => router.push(url),
            onFilterMenuInline: optionsRef.current?.onFilterMenuInline,
            onOpenItemInline: optionsRef.current?.onOpenItemInline,
          },
          retry
        );
        if (reply && mountedRef.current && useMascotStore.getState().isOpen) await speakHindi(reply);
        if (liveVoiceRef.current && mountedRef.current) useMascotStore.getState().setMood("listening");
      } finally {
        isBusyRef.current = false;
        bumpInactivityTimer();
      }
    },
    [bumpInactivityTimer, pathname, router, speakHindi, stopTts]
  );

  const transcribeAndRespond = useCallback(
    async (blob: Blob, durationMs: number, mimeType: string) => {
      const ext = mimeType.includes("mp4")
        ? "mp4"
        : mimeType.includes("ogg")
          ? "ogg"
          : mimeType.includes("wav")
            ? "wav"
            : "webm";

      if (isBusyRef.current || useMascotStore.getState().isBusy) return;
      isBusyRef.current = true;
      useMascotStore.getState().setBusy(true);
      useMascotStore.getState().setMood("thinking");

      try {
        const fd = new FormData();
        fd.append("audio", blob, `voice.${ext}`);
        fd.append("durationMs", String(Math.round(durationMs)));
        const sttRes = await fetch("/api/mascot/stt", { method: "POST", body: fd });
        const sttData = (await sttRes.json()) as MascotSttResponse & { message?: string };

        if (!sttRes.ok) {
          const code = (sttData.errorCode ?? "NETWORK_ERROR") as MascotErrorCode;
          useMascotStore.getState().setError(code, sttData.message || code);
          useMascotStore.getState().setMood("error_offline");
          useMascotStore.getState().setMascotReply(
            "आवाज़ पहचानने में दिक्कत आई — कृपया दोबारा बोलें या टाइप करें।"
          );
          return;
        }

        if (sttData.empty || !sttData.transcript?.trim()) {
          if (liveVoiceRef.current) {
            useMascotStore.getState().setMood("listening");
          } else {
            useMascotStore.getState().setMood("confused");
            useMascotStore.getState().setMascotReply(
              "शोर की वजह से ठीक से सुनाई नहीं दिया — दोबारा बोलिए या नीचे बटन दबाएं।"
            );
          }
          return;
        }

        isBusyRef.current = false;
        useMascotStore.getState().setBusy(false);
        await runChatTurn(sttData.transcript);
      } catch (err) {
        useMascotStore.getState().setMood("error_offline");
        useMascotStore.getState().setError(
          "NETWORK_ERROR",
          err instanceof Error ? err.message : "STT network error."
        );
        useMascotStore.getState().setMascotReply(
          "नेटवर्क दिक्कत आई है — कृपया दोबारा कोशिश करें।"
        );
      } finally {
        isBusyRef.current = false;
        if (mountedRef.current) {
          useMascotStore.getState().setBusy(false);
          if (liveVoiceRef.current && !isSpeakingTtsRef.current) {
            useMascotStore.getState().setMood("listening");
          }
        }
      }
    },
    [runChatTurn]
  );

  const beginUtteranceRecording = useCallback(() => {
    const stream = streamRef.current;
    if (!stream || isRecordingUtteranceRef.current || !liveVoiceRef.current) return;

    chunksRef.current = [];
    const mimeType = pickRecorderMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, {
            mimeType,
            audioBitsPerSecond: SPEECH_AUDIO_BITRATE,
          })
        : new MediaRecorder(stream, { audioBitsPerSecond: SPEECH_AUDIO_BITRATE });
    } catch {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
    }

    const startedAt = Date.now();
    speechStartedAtRef.current = startedAt;
    lastVoiceAtRef.current = startedAt;
    voicedFramesRef.current = VAD_TRIGGER_FRAMES;
    isRecordingUtteranceRef.current = true;
    useMascotStore.getState().setUserSpeaking(true);
    useMascotStore.getState().setMood("listening");
    bumpInactivityTimer();

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
    };

    recorder.onstop = () => {
      const durationMs = Date.now() - startedAt;
      const voicedFrames = voicedFramesRef.current;
      isRecordingUtteranceRef.current = false;
      speechStartedAtRef.current = null;
      triggerFramesRef.current = 0;
      voicedFramesRef.current = 0;
      useMascotStore.getState().setUserSpeaking(false);

      const captured = [...chunksRef.current];
      chunksRef.current = [];

      if (!liveVoiceRef.current || captured.length === 0) return;
      if (durationMs < VAD_MIN_SPEECH_MS || voicedFrames < VAD_MIN_VOICED_FRAMES) {
        return; // Ignore tiny coughs / bumps / fans
      }

      const actualType = recorder.mimeType || mimeType || "audio/webm";
      const blob = new Blob(captured, { type: actualType });
      if (blob.size === 0) return;
      if (blob.size > MAX_AUDIO_BYTES) {
        useMascotStore.getState().setError("AUDIO_TOO_LONG", "Audio clip exceeded 5 MB.");
        return;
      }

      void transcribeAndRespond(blob, durationMs, actualType);
    };

    recorderRef.current = recorder;
    recorder.start();
  }, [bumpInactivityTimer, transcribeAndRespond]);

  const startLiveVoice = useCallback(async () => {
    void unlockAudioContext();
    bumpInactivityTimer();
    stopTts();
    const mascot = useMascotStore.getState();
    mascot.setError(null, null);

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      mascot.setMood("error_offline");
      mascot.setError("MIC_PERMISSION_DENIED", "Microphone is not supported in this browser.");
      mascot.setMascotReply("इस ब्राउज़र में माइक उपलब्ध नहीं है — कृपया टाइप करें या बटन दबाएँ।");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!useMascotStore.getState().isOpen) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume().catch(() => {});
      }
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);

      vadAudioCtxRef.current = audioCtx;
      vadAnalyserRef.current = analyser;
      liveVoiceRef.current = true;
      mascot.setRecording(true);
      mascot.setUserSpeaking(false);
      mascot.setMood("listening");

      const dataArray = new Uint8Array(analyser.fftSize);

      const monitorLoop = () => {
        if (!liveVoiceRef.current || !vadAnalyserRef.current) return;

        vadAnalyserRef.current.getByteTimeDomainData(dataArray);
        let sumSq = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const normalized = (dataArray[i]! - 128) / 128;
          sumSq += normalized * normalized;
        }
        const rms = Math.sqrt(sumSq / dataArray.length);
        const now = Date.now();
        const inEchoCooldown = now - ttsEndedAtRef.current < VAD_POST_TTS_COOLDOWN_MS;

        // Only listen for new speech while NOT busy, NOT playing TTS, NOT in echo cooldown, and form closed
        if (
          !isBusyRef.current &&
          !isSpeakingTtsRef.current &&
          !inEchoCooldown &&
          !showCustomerFormRef.current
        ) {
          if (rms > VAD_SPEECH_THRESHOLD) {
            lastVoiceAtRef.current = now;
            if (!isRecordingUtteranceRef.current) {
              triggerFramesRef.current += 1;
              if (triggerFramesRef.current >= VAD_TRIGGER_FRAMES) {
                triggerFramesRef.current = 0;
                beginUtteranceRecording();
              }
            } else {
              voicedFramesRef.current += 1;
            }
          } else {
            triggerFramesRef.current = 0;
            if (isRecordingUtteranceRef.current) {
              const silentFor = now - lastVoiceAtRef.current;
              const totalFor = now - (speechStartedAtRef.current ?? now);
              const adaptiveStopMs =
                totalFor < 1200
                  ? VAD_SILENCE_STOP_MS + VAD_SHORT_UTT_GRACE_MS
                  : VAD_SILENCE_STOP_MS;
              if (silentFor >= adaptiveStopMs || totalFor >= VAD_MAX_UTTERANCE_MS) {
                if (recorderRef.current && recorderRef.current.state !== "inactive") {
                  recorderRef.current.stop();
                }
              }
            }
          }
        } else {
          triggerFramesRef.current = 0;
        }

        vadRafRef.current = requestAnimationFrame(monitorLoop);
      };

      vadRafRef.current = requestAnimationFrame(monitorLoop);
    } catch {
      stopLiveVoice("error_offline");
      useMascotStore.getState().setError("MIC_PERMISSION_DENIED", "Microphone permission denied.");
      useMascotStore.getState().setMascotReply(
        "माइक की अनुमति नहीं मिली — ब्राउज़र सेटिंग में allow करें या नीचे टाइप करें।"
      );
    }
  }, [beginUtteranceRecording, bumpInactivityTimer, stopLiveVoice, stopTts, unlockAudioContext]);

  const toggleRecord = useCallback(async () => {
    void unlockAudioContext();
    bumpInactivityTimer();
    if (liveVoiceRef.current) {
      stopLiveVoice("idle");
      return;
    }
    await startLiveVoice();
  }, [bumpInactivityTimer, startLiveVoice, stopLiveVoice, unlockAudioContext]);

  const openMascot = useCallback((options?: { skipGreetingSpeech?: boolean }) => {
    void unlockAudioContext();
    useMascotStore.getState().hydrateSession();
    const mascot = useMascotStore.getState();
    const lang = mascot.preferredLanguage ?? "en";
    mascot.setOpen(true);
    void loadDynamicInitialChips();
    bumpInactivityTimer();

    if (!mascot.hasGreeted) {
      const greeting =
        lang === "hi"
          ? buildInitialGreetingHindi(mascot.savedName)
          : buildGreetingForLanguage(lang, mascot.savedName);
      mascot.setHasGreeted(true);
      mascot.setMood("greeting");
      mascot.setMascotReply(greeting);
      mascot.setQuickChips(getInitialChipsForLanguage(lang));
      useMascotStore.setState({
        updatedAt: Date.now(),
        history: [{ id: crypto.randomUUID(), role: "assistant", text: greeting, time: Date.now() }],
      });
      saveSession();
      if (!options?.skipGreetingSpeech) {
        void speakHindi(greeting);
      }
    }
  }, [bumpInactivityTimer, loadDynamicInitialChips, speakHindi, unlockAudioContext]);

  const closeMascot = useCallback(() => {
    clearInactivityTimer();
    stopLiveVoice("idle");
    useMascotStore.getState().setOpen(false);
  }, [clearInactivityTimer, stopLiveVoice]);

  const toggleMute = useCallback(() => {
    const mascot = useMascotStore.getState();
    const nextMuted = !mascot.isMuted;
    mascot.setMuted(nextMuted);
    if (nextMuted) stopTts();
  }, [stopTts]);

  const handleDetectLocation = useCallback(async () => {
    void unlockAudioContext();
    bumpInactivityTimer();
    const locationStore = useLocationStore.getState();
    await locationStore.detectLocation();
    const updated = useLocationStore.getState();
    if (updated.address) {
      useMascotStore.getState().setDeliveryAddress(updated.address);
    }
    await refreshDeliveryFeeFromLocation("DELIVERY");
  }, [bumpInactivityTimer, unlockAudioContext]);

  const handleSubmitCustomerDetails = useCallback(async () => {
    void unlockAudioContext();
    bumpInactivityTimer();
    const mascot = useMascotStore.getState();
    const cleanName = mascot.customerName.trim();
    const cleanPhone = mascot.customerPhone.replace(/\D/g, "");
    const cleanAddr = mascot.deliveryAddress.trim();
    const hasGps = Boolean(useLocationStore.getState().coordinates);

    if (mascot.orderType !== "DINE_IN" && !/^[6-9]\d{9}$/.test(cleanPhone)) {
      mascot.setMood("confused");
      mascot.setError("VALIDATION_FAILED", "Enter a valid 10-digit Indian number (starts with 6–9).");
      return;
    }
    if (mascot.orderType === "DINE_IN" && cleanPhone && !/^[6-9]\d{9}$/.test(cleanPhone)) {
      mascot.setMood("confused");
      mascot.setError("VALIDATION_FAILED", "Enter a valid 10-digit number or leave blank for Dine-In.");
      return;
    }
    if (mascot.orderType === "DELIVERY" && (!cleanAddr || !hasGps)) {
      mascot.setMood("confused");
      mascot.setError("VALIDATION_FAILED", "Please detect GPS and enter your delivery address.");
      return;
    }

    if (cleanName) mascot.setCustomerName(cleanName, true);
    mascot.setError(null, null);

    await runChatTurn("Order summary dikhao");
  }, [bumpInactivityTimer, runChatTurn, unlockAudioContext]);

  const handleConfirmOrder = useCallback(async () => {
    void unlockAudioContext();
    await runChatTurn("Haan, confirm hai, order place kar do");
  }, [runChatTurn, unlockAudioContext]);

  const handleRetryLastTurn = useCallback(() => {
    const last = useMascotStore.getState().lastUserTranscript;
    if (!last || useMascotStore.getState().isBusy) return;
    void unlockAudioContext();
    void runChatTurn(last, true);
  }, [runChatTurn, unlockAudioContext]);

  const handleSelectChip = useCallback(
    (chip: MascotQuickChip) => {
      void unlockAudioContext();
      void runChatTurn(chip.value);
    },
    [runChatTurn, unlockAudioContext]
  );

  const handleSubmitText = useCallback(
    (text: string) => {
      void unlockAudioContext();
      void runChatTurn(text);
    },
    [runChatTurn, unlockAudioContext]
  );

  return {
    audioRef,
    mouthOpen,
    viseme,
    jawScale,
    openMascot,
    closeMascot,
    toggleRecord,
    toggleMute,
    handleSelectChip,
    handleSubmitText,
    handleDetectLocation,
    handleSubmitCustomerDetails,
    handleConfirmOrder,
    handleRetryLastTurn,
    runChatTurn,
  };
}
