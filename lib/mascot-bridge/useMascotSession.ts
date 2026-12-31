"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useCartStore } from "@/store/cart";
import { useLocationStore } from "@/store/location";
import { splitTextForPipelinedTTS } from "@/lib/mascot/normalizer";
import { useAudioLipSync } from "@/lib/mascot-ui/useAudioLipSync";
import {
  AdaptiveBargeInDetector,
  attachPcmCapture,
  computeSpeechBandEnergyRatio,
  concatFloat32Chunks,
  createSpeechBandpassChain,
  encodePcm16kHzWav,
  MIN_VALID_SPEECH_PEAK_RMS,
  MIN_VOICED_FRAME_MS,
  PcmPreRollRingBuffer,
  POST_TTS_ECHO_COOLDOWN_MS,
  PRE_ROLL_SAMPLES,
  TurnCancellationGuard,
  VAD_MAX_UTTERANCE_MS,
  VAD_SILENCE_STOP_MS,
  type PcmCaptureHandle,
} from "@/lib/mascot/voiceEngine";
import type {
  MascotChatResponse,
  MascotErrorCode,
  MascotOrderType,
  MascotQuickChip,
  MascotSttResponse,
} from "@/types/mascot";
import {
  cartItemsToMascotSnapshot,
  executeMascotToolCalls,
  MASCOT_CLOSE_ITEM_EVENT,
  refreshDeliveryFeeFromLocation,
} from "./MascotActionBridge";
import { formatToolCallsAsActionPills } from "@/components/mascot/MascotChatHistory";
import { useMascotStore, type CustomerFormField } from "./useMascotStore";

// Tuned hands-free VAD constants backed by lib/mascot/voiceEngine.ts
const BARGE_IN_SUSTAIN_MS = 140; // Instant human interrupt (<150ms) matched with voiceEngine.ts
const VAD_POLL_INTERVAL_MS = 20; // Deterministic 20ms polling (never slowed by throttled rAF)
const VAD_SHORT_UTT_GRACE_MS = 500; // Extra grace on short openers (<1.1s)
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
const INACTIVITY_TIMEOUT_MS = 90_000;
const SINGLE_CLIP_TTS_MAX_CHARS = 140; // Keep greetings & short 1-2 sentence replies as 1 seamless MP3
const PLAYBACK_WATCHDOG_MS = 20_000; // Prevents isSpeakingTtsRef from ever sticking true
// Tiny 1-sample silent WAV used once per page load inside a user gesture to unlock HTMLAudioElement autoplay
const SILENT_UNLOCK_WAV =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
void BARGE_IN_SUSTAIN_MS;
void POST_TTS_ECHO_COOLDOWN_MS;
void MIN_VALID_SPEECH_PEAK_RMS;
void MIN_VOICED_FRAME_MS;

interface TurnContextOverrides {
  name?: string;
  phone?: string;
  deliveryAddress?: string;
  hasDeliveryGps?: boolean;
  orderType?: MascotOrderType;
  inputSource?: "voice" | "text" | "chip";
  hasSeenSummary?: boolean;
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

export function useMascotSession() {
  const pathname = usePathname();
  const router = useRouter();

  // Audio playback & lip-sync refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const turnGenerationIdRef = useRef(0);
  const bargeInStartedAtRef = useRef<number | null>(null);

  // Continuous hands-free VAD + PCM pre-roll refs backed by lib/mascot/voiceEngine.ts
  const liveVoiceRef = useRef(false);
  const isBusyRef = useRef(false);
  const isSpeakingTtsRef = useRef(false);
  const showCustomerFormRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const vadAudioCtxRef = useRef<AudioContext | null>(null);
  const vadAnalyserRef = useRef<AnalyserNode | null>(null);
  const vadBandpassCleanupRef = useRef<(() => void) | null>(null);
  const pcmCaptureRef = useRef<PcmCaptureHandle | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const preRollBufferRef = useRef(new PcmPreRollRingBuffer(PRE_ROLL_SAMPLES));
  const utterancePcmRef = useRef<Float32Array[]>([]);
  const bargeInDetectorRef = useRef(new AdaptiveBargeInDetector());
  const turnGuardRef = useRef(new TurnCancellationGuard());
  const speechStartedAtRef = useRef<number | null>(null);
  const lastVoiceAtRef = useRef(0);
  const isRecordingUtteranceRef = useRef(false);
  const voicedFrameMsRef = useRef(0);
  const peakRmsRef = useRef(0);
  const lastMonitorAtRef = useRef(0);
  const consecutiveEmptySttRef = useRef(0);
  const audioUnlockedRef = useRef(false);
  const wasInterruptedRef = useRef(false);

  const inactivityTimerRef = useRef<number | null>(null);
  const menuChipsLoadedRef = useRef(false);
  const mountedRef = useRef(true);

  const {
    mouthOpen,
    unlockAudioContext,
    attachAudioBlob,
    stopLipSync,
  } = useAudioLipSync();

  const isUserTypingInInput = useCallback((): boolean => {
    if (typeof document === "undefined") return false;
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || (el as HTMLElement).isContentEditable;
  }, []);

  // Keep showCustomerFormRef synced (kept for metadata/UI; VAD only pauses when actively typing in an input)
  const showCustomerForm = useMascotStore((s) => s.showCustomerForm);
  useEffect(() => {
    showCustomerFormRef.current = showCustomerForm;
  }, [showCustomerForm]);

  const stopTts = useCallback(
    (isBargeIn = false) => {
      turnGenerationIdRef.current = turnGuardRef.current.interrupt();
      wasInterruptedRef.current = isBargeIn;
      if (ttsAbortRef.current) {
        ttsAbortRef.current.abort();
        ttsAbortRef.current = null;
      }
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
      }
      const el = audioRef.current;
      if (el) {
        el.pause();
        el.currentTime = 0;
        el.removeAttribute("src");
        el.load();
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
      isSpeakingTtsRef.current = false;
      if (isBargeIn) {
        bargeInDetectorRef.current.markBargeInTriggered();
      } else {
        bargeInDetectorRef.current.markNaturalPlaybackEnd(Date.now());
      }
      useMascotStore.getState().setSpeaking(false);
      stopLipSync();
    },
    [stopLipSync]
  );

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
      utterancePcmRef.current = [];
      preRollBufferRef.current.clear();
      bargeInDetectorRef.current.reset();
      turnGuardRef.current.setPhase("idle");

      if (vadTimerRef.current !== null) {
        window.clearInterval(vadTimerRef.current);
        vadTimerRef.current = null;
      }
      pcmCaptureRef.current?.cleanup();
      pcmCaptureRef.current = null;
      vadBandpassCleanupRef.current?.();
      vadBandpassCleanupRef.current = null;

      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;

      vadAudioCtxRef.current?.close().catch(() => {});
      vadAudioCtxRef.current = null;
      vadAnalyserRef.current = null;

      stopTts(false);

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
    useMascotStore.getState().hydrateSavedName();
    useMascotStore.getState().hydrateSessionFromStorage();
    return () => {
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
    if (!state.deliveryAddress) {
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

  const primeAudioElement = useCallback(() => {
    if (audioUnlockedRef.current) return;
    const el = audioRef.current;
    if (!el || isSpeakingTtsRef.current) return;
    audioUnlockedRef.current = true;
    try {
      el.muted = false;
      el.volume = 1.0;
      const prevSrc = el.getAttribute("src");
      if (!prevSrc) {
        el.src = SILENT_UNLOCK_WAV;
        const p = el.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            if (el.src === SILENT_UNLOCK_WAV) {
              el.pause();
              el.currentTime = 0;
            }
          }).catch(() => {
            // Allow retry on next user gesture if browser denied playback
            audioUnlockedRef.current = false;
          });
        }
      }
    } catch {
      audioUnlockedRef.current = false;
    }
  }, []);

  const playBlobWithLipSync = useCallback(
    async (blob: Blob, signal: AbortSignal, genId?: number): Promise<void> => {
      const el = audioRef.current;
      if (
        !el ||
        signal.aborted ||
        useMascotStore.getState().isMuted ||
        (genId !== undefined && !turnGuardRef.current.canPlayTts(genId))
      ) {
        return;
      }

      const prevUrl = audioUrlRef.current;
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      el.src = url;
      el.load();
      el.currentTime = 0;
      el.muted = false;
      el.volume = 1.0;
      if (prevUrl && prevUrl !== url) {
        URL.revokeObjectURL(prevUrl);
      }

      isSpeakingTtsRef.current = true;
      turnGuardRef.current.setPhase("speaking");
      bargeInDetectorRef.current.armPlayback(Date.now());
      useMascotStore.getState().setSpeaking(true);

      await new Promise<void>((resolvePlay) => {
        let settled = false;
        let watchdog: number | null = null;
        const finish = (naturalEnd: boolean) => {
          if (settled) return;
          settled = true;
          if (watchdog !== null) {
            window.clearTimeout(watchdog);
            watchdog = null;
          }
          el.removeEventListener("ended", onEnded);
          el.removeEventListener("error", onError);
          signal.removeEventListener("abort", onAbort);
          if (naturalEnd) {
            bargeInDetectorRef.current.markNaturalPlaybackEnd(Date.now());
          }
          stopLipSync();
          resolvePlay();
        };
        const onEnded = () => finish(true);
        const onError = () => {
          console.warn("[Mascot TTS] HTMLAudioElement error during playback:", el.error);
          finish(false);
        };
        const onAbort = () => {
          el.pause();
          el.currentTime = 0;
          el.removeAttribute("src");
          el.load();
          finish(false);
        };
        watchdog = window.setTimeout(() => {
          console.warn("[Mascot TTS] Playback watchdog expired; releasing speaking lock.");
          el.pause();
          finish(false);
        }, PLAYBACK_WATCHDOG_MS);
        el.addEventListener("ended", onEnded);
        el.addEventListener("error", onError);
        signal.addEventListener("abort", onAbort, { once: true });

        el.play()
          .then(() => {
            audioUnlockedRef.current = true;
            if (!signal.aborted && !settled) {
              bargeInDetectorRef.current.armPlayback(Date.now());
              void attachAudioBlob(el, blob);
            }
          })
          .catch((playErr) => {
            if (playErr?.name !== "AbortError") {
              console.warn("[Mascot TTS] Audio playback blocked or failed:", playErr);
            }
            finish(false);
          });
      });
    },
    [attachAudioBlob, stopLipSync]
  );

  const speakHindi = useCallback(
    async (text: string, expectedGenId?: number) => {
      if (useMascotStore.getState().isMuted || !text.trim()) return;
      // NEVER interrupt the user while they are actively speaking!
      if (
        isRecordingUtteranceRef.current ||
        useMascotStore.getState().isUserSpeaking ||
        turnGuardRef.current.phase === "user_speaking"
      ) {
        return;
      }
      if (expectedGenId !== undefined && !turnGuardRef.current.isCurrentTurn(expectedGenId)) {
        return;
      }

      if (ttsAbortRef.current) {
        ttsAbortRef.current.abort();
        ttsAbortRef.current = null;
      }
      const genId = expectedGenId ?? turnGenerationIdRef.current;
      const abortCtrl = new AbortController();
      ttsAbortRef.current = abortCtrl;

      const trimmed = text.trim();
      const rawChunks = splitTextForPipelinedTTS(trimmed);
      if (rawChunks.length === 0) return;
      // Keep ALL greetings & short replies as 1 seamless MP3 so cache hits 100%
      // and playback never cuts off after a short opener like "नमस्ते!".
      const chunks =
        trimmed.length <= SINGLE_CLIP_TTS_MAX_CHARS || (rawChunks[0]?.length ?? 0) < 18
          ? [trimmed]
          : rawChunks;

      isSpeakingTtsRef.current = true;
      turnGuardRef.current.setPhase("speaking");
      useMascotStore.getState().setSpeaking(true);

      try {
        // Attach .catch immediately so aborting mid-playback never raises an unhandled AbortError
        const chunkPromises = chunks.map((chunk) =>
          fetchTtsBlob(chunk, abortCtrl.signal).catch((err) => {
            if (!abortCtrl.signal.aborted && err?.name !== "AbortError") {
              console.warn("[Mascot TTS] Synthesis request failed:", err);
            }
            return null;
          })
        );
        const firstBlob = await chunkPromises[0];
        if (
          !abortCtrl.signal.aborted &&
          turnGuardRef.current.canPlayTts(genId) &&
          !isRecordingUtteranceRef.current &&
          firstBlob
        ) {
          await playBlobWithLipSync(firstBlob, abortCtrl.signal, genId);
        }
        if (
          chunkPromises.length > 1 &&
          !abortCtrl.signal.aborted &&
          turnGuardRef.current.canPlayTts(genId) &&
          !isRecordingUtteranceRef.current
        ) {
          const secondBlob = await chunkPromises[1];
          if (
            !abortCtrl.signal.aborted &&
            turnGuardRef.current.canPlayTts(genId) &&
            !isRecordingUtteranceRef.current &&
            secondBlob
          ) {
            await playBlobWithLipSync(secondBlob, abortCtrl.signal, genId);
          }
        }
      } catch {
        // Non-fatal: caption text is already visible even if TTS fails or quota hits
      } finally {
        if (genId === turnGenerationIdRef.current) {
          isSpeakingTtsRef.current = false;
          if (!wasInterruptedRef.current) {
            bargeInDetectorRef.current.markNaturalPlaybackEnd(Date.now());
            turnGuardRef.current.setPhase(liveVoiceRef.current ? "listening" : "idle");
          }
          wasInterruptedRef.current = false;
          useMascotStore.getState().setSpeaking(false);
        }
        if (ttsAbortRef.current === abortCtrl) {
          ttsAbortRef.current = null;
        }
      }
    },
    [fetchTtsBlob, playBlobWithLipSync]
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
      if (picked.length > 0 && useMascotStore.getState().history.length === 0) {
        useMascotStore.getState().setQuickChips(picked);
      }
    } catch {
      // Keep default quick chips on error
    }
  }, []);

  const runChatTurn = useCallback(
    async (transcript: string, overrides?: TurnContextOverrides) => {
      const clean = transcript.trim();
      if (!clean) return;

      stopTts();
      bumpInactivityTimer();

      const mascot = useMascotStore.getState();
      const cartItems = useCartStore.getState().items;
      const locationState = useLocationStore.getState();

      mascot.setError(null, null);
      mascot.setUserTranscript(clean);
      mascot.setLastUserTranscript(clean);
      const userTimeLabel = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      mascot.appendMessage({
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        role: "user",
        text: clean,
        timestamp: userTimeLabel,
        inputSource: overrides?.inputSource ?? "voice",
      });
      isBusyRef.current = true;
      mascot.setBusy(true);
      mascot.setMood("thinking");

      const effectiveOrderType = overrides?.orderType ?? mascot.orderType;
      const effectiveName = (overrides?.name ?? mascot.customerName).trim();
      const effectivePhone = (overrides?.phone ?? mascot.customerPhone).trim();
      const effectiveAddress = (
        overrides?.deliveryAddress ??
        mascot.deliveryAddress ??
        locationState.address ??
        ""
      ).trim();
      const effectiveGps = overrides?.hasDeliveryGps ?? Boolean(locationState.coordinates);

      const genId = turnGenerationIdRef.current;
      const chatAbort = new AbortController();
      chatAbortRef.current = chatAbort;
      try {
        const res = await fetch("/api/mascot/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: chatAbort.signal,
          body: JSON.stringify({
            sessionId: mascot.sessionId,
            transcript: clean,
            inputSource: overrides?.inputSource ?? "voice",
            history: mascot.history.slice(-12),
            cartSnapshot: cartItemsToMascotSnapshot(cartItems),
            ...(mascot.confirmationToken ? { confirmationToken: mascot.confirmationToken } : {}),
            ...(mascot.customizationQueue.length > 0
              ? { customizationQueue: mascot.customizationQueue }
              : {}),
            ...(mascot.workingMemory ? { workingMemory: mascot.workingMemory } : {}),
            ...(mascot.checkoutFlow ? { checkoutFlow: mascot.checkoutFlow } : {}),
            customerContext: {
              ...(effectiveName ? { savedName: mascot.savedName || effectiveName, name: effectiveName } : {}),
              ...(effectivePhone ? { phone: effectivePhone } : {}),
              ...(effectiveAddress ? { deliveryAddress: effectiveAddress } : {}),
              ...(effectiveOrderType ? { orderType: effectiveOrderType } : {}),
              hasDeliveryGps: effectiveGps,
              currentPage: pathname || "/",
              hasSeenSummary: overrides?.hasSeenSummary ?? mascot.hasSeenSummary,
            },
          }),
        });

        if (genId !== turnGenerationIdRef.current || chatAbort.signal.aborted) {
          return;
        }
        const serverState = res.headers.get("x-mascot-state");
        const serverSeen = res.headers.get("x-mascot-has-seen-summary");
        const serverPayment = res.headers.get("x-mascot-payment-method");
        const serverDryRun = res.headers.get("x-mascot-dry-run");
        const serverToken = res.headers.get("x-mascot-confirmation-token");
        const wantsCustomerModal =
          res.headers.get("x-mascot-request-customer-modal") === "true";
        const requestedFieldsRaw = res.headers.get("x-mascot-customer-fields");

        if (serverState) mascot.setMachineState(serverState);
        if (serverSeen !== null) mascot.setHasSeenSummary(serverSeen === "true");
        if (serverPayment) mascot.setPaymentMethod(serverPayment);
        if (serverDryRun !== null) mascot.setIsDryRun(serverDryRun !== "false");
        if (serverToken) mascot.setConfirmationToken(serverToken);

        const data = (await res.json()) as Partial<MascotChatResponse> & {
          message?: string;
        };

        if (!res.ok) {
          const code = (data.errorCode ?? "NETWORK_ERROR") as MascotErrorCode;
          // Avoid repeating the exact same English error text in both bubble & banner
          const bubbleText =
            code === "GEMINI_RATE_LIMITED"
              ? "अभी थोड़ी देर रुककर दोबारा बोलें जी — या नीचे बटन दबाएं!"
              : "अभी थोड़ी दिक्कत आ रही है — नीचे बटन से ऑर्डर पूरा कर सकते हैं।";
          const bannerText =
            data.message ||
            (code === "GEMINI_RATE_LIMITED"
              ? "Gemini API rate limit hit (429). Wait a few seconds and tap Retry."
              : code);
          mascot.setMood("error_offline");
          mascot.setError(code, bannerText);
          mascot.setMascotReply(bubbleText);
          if (data.quickChips?.length) mascot.setQuickChips(data.quickChips);
          return;
        }

        const replyHindi = data.replyTextHindi ?? data.displayText ?? "";
        const displayText = data.displayText ?? replyHindi;

        mascot.setMascotReply(displayText);
        mascot.appendHistory(clean, displayText);
        if (data.quickChips?.length) mascot.setQuickChips(data.quickChips);
        if (data.confirmationToken) mascot.setConfirmationToken(data.confirmationToken);
        if (data.customizationQueue) {
          let nextQueue = data.customizationQueue;
          // Belt-and-suspenders: if removeFromCart / replaceCartItem removed a cart item on this turn,
          // strip its matching green "completed" card immediately so it can NEVER linger!
          const preCartItems = useCartStore.getState().items;
          const removedIds = new Set<string>();
          for (const tc of data.toolCalls ?? []) {
            if (tc.name === "removeFromCart") {
              const found = preCartItems.find((i) => i.id === tc.args.cartItemId);
              if (found) removedIds.add(found.menuItemId);
            } else if (tc.name === "replaceCartItem") {
              const found = preCartItems.find((i) => i.id === tc.args.oldCartItemId);
              if (found) removedIds.add(found.menuItemId);
            }
          }
          if (removedIds.size > 0 && nextQueue.length > 0) {
            nextQueue = nextQueue.filter((q) => {
              if (q.status === "completed" && removedIds.has(q.menuItemId)) {
                removedIds.delete(q.menuItemId);
                return false;
              }
              return true;
            });
          }
          // Belt-and-suspenders: keep card add-ons & price in sync on modifyCartItemAddOns
          // so a removed topping (e.g. Jalapeno) NEVER stays shown on a card!
          const modifyCalls = (data.toolCalls ?? []).filter(
            (tc): tc is Extract<typeof tc, { name: "modifyCartItemAddOns" }> =>
              tc.name === "modifyCartItemAddOns"
          );
          if (modifyCalls.length > 0 && nextQueue.length > 0) {
            nextQueue = nextQueue.map((card) => {
              const matching = modifyCalls.filter((mc) => {
                if (mc.args.menuItemId && mc.args.menuItemId === card.menuItemId) return true;
                const line = mc.args.cartItemId
                  ? preCartItems.find((i) => i.id === mc.args.cartItemId)
                  : undefined;
                return Boolean(line && line.menuItemId === card.menuItemId);
              });
              if (matching.length === 0) return card;
              let updatedAddOns = [...card.selectedAddOns];
              for (const mc of matching) {
                for (const op of mc.args.operations) {
                  const idx = updatedAddOns.findIndex((a) => a.addOnId === op.addOnId);
                  if (op.action === "remove") {
                    if (idx >= 0) {
                      const rem =
                        op.quantity !== undefined
                          ? updatedAddOns[idx]!.quantity - op.quantity
                          : 0;
                      if (rem <= 0) updatedAddOns.splice(idx, 1);
                      else {
                        updatedAddOns[idx] = {
                          ...updatedAddOns[idx]!,
                          quantity: rem,
                          lineTotal: updatedAddOns[idx]!.unitPrice * rem,
                        };
                      }
                    }
                  } else if (op.action === "add") {
                    const addQty = Math.max(1, op.quantity ?? 1);
                    if (idx >= 0) {
                      const qty = Math.min(5, updatedAddOns[idx]!.quantity + addQty);
                      updatedAddOns[idx] = {
                        ...updatedAddOns[idx]!,
                        quantity: qty,
                        lineTotal: updatedAddOns[idx]!.unitPrice * qty,
                      };
                    } else if (op.name && typeof op.price === "number") {
                      updatedAddOns.push({
                        addOnId: op.addOnId,
                        name: op.name,
                        quantity: Math.min(5, addQty),
                        unitPrice: op.price,
                        lineTotal: op.price * Math.min(5, addQty),
                      });
                    }
                  } else if (op.action === "set_quantity") {
                    const qty = Math.min(5, Math.max(0, op.quantity ?? 0));
                    if (qty === 0) {
                      if (idx >= 0) updatedAddOns.splice(idx, 1);
                    } else if (idx >= 0) {
                      updatedAddOns[idx] = {
                        ...updatedAddOns[idx]!,
                        quantity: qty,
                        lineTotal: updatedAddOns[idx]!.unitPrice * qty,
                      };
                    }
                  }
                }
              }
              const varPrice =
                card.availableVariants.find((v) => v.id === card.selectedVariantId)?.fullPrice ??
                card.authoritativeUnitPrice;
              const addOnSum = updatedAddOns.reduce((s, a) => s + a.lineTotal, 0);
              const unitPrice = varPrice + addOnSum;
              return {
                ...card,
                selectedAddOns: updatedAddOns,
                authoritativeUnitPrice: unitPrice,
                authoritativeLineTotal: unitPrice * card.itemQuantity,
              };
            });
          }
          mascot.setCustomizationQueue(nextQueue);
          if (nextQueue.length > 0 && typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent(MASCOT_CLOSE_ITEM_EVENT));
          }
        }
        if (data.workingMemory) mascot.setWorkingMemory(data.workingMemory);
        if (data.checkoutFlow) {
          mascot.setCheckoutFlow(data.checkoutFlow);
          if (data.checkoutFlow.paymentMethod) {
            mascot.setPaymentMethod(data.checkoutFlow.paymentMethod);
          }
          if (data.checkoutFlow.orderTypeConfirmed && data.checkoutFlow.orderType) {
            mascot.setOrderType(data.checkoutFlow.orderType);
          }
          if (!data.checkoutFlow.hasSeenSummary && !data.toolCalls?.some((t) => t.name === "showOrderSummary")) {
            mascot.setShowSummaryCard(false);
          }
          // Collapse the full customer form once details are captured (payment step or summary)
          // so the user sees the bot's payment question & a compact 1-line summary bar instead!
          if (data.checkoutFlow.customerInfoCollected && !wantsCustomerModal) {
            mascot.setShowCustomerForm(false);
          }
        }
        const guardrailHdr = res.headers.get("x-mascot-validation-error");
        mascot.appendMessage({
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          role: "assistant",
          text: displayText,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          actionPills: formatToolCallsAsActionPills(
            data.toolCalls ?? [],
            data.workingMemory?.lastCartMutation?.oldItemName
          ),
          ...(guardrailHdr ? { guardrailNotice: guardrailHdr } : {}),
        });
        mascot.persistSessionToStorage();
        if (typeof data.needsConfirmation === "boolean") {
          mascot.setNeedsConfirmation(data.needsConfirmation);
        }

        if (wantsCustomerModal) {
          const parsedFields = (requestedFieldsRaw ?? "name,phone")
            .split(",")
            .map((f) => f.trim())
            .filter(
              (f): f is CustomerFormField =>
                f === "name" || f === "phone" || f === "address" || f === "gps"
            );
          mascot.setShowCustomerForm(
            true,
            parsedFields.length > 0 ? parsedFields : ["name", "phone"]
          );
        }

        const bridgeResult = await executeMascotToolCalls(data.toolCalls ?? [], {
          pathname: pathname || "/",
          navigate: (url) => router.push(url),
        });

        if (bridgeResult.orderResult) {
          if (bridgeResult.orderResult.submitted) {
            mascot.setMood("order_confirmed");
            if (bridgeResult.orderResult.dryRun && bridgeResult.orderResult.orderNumber) {
              const msg = `आपका टेस्ट ऑर्डर ${bridgeResult.orderResult.orderNumber} तैयार है (DRY RUN — असली POS में नहीं गया)।`;
              mascot.setMascotReply(msg);
              await speakHindi(msg);
              return;
            }
            return;
          } else if (bridgeResult.orderResult.error) {
            mascot.setMood("confused");
            mascot.setError("ORDER_FAILED", bridgeResult.orderResult.error);
            mascot.setMascotReply("कृपया ऊपर दी गई जानकारी चेक करके दोबारा कोशिश करें।");
            return;
          }
        }

        if (serverState === "ORDER_SUBMITTED") {
          // Server-side dry-run completion returns X-Mascot-State: ORDER_SUBMITTED with toolCalls: []
          const matchedOrder =
            data.dryRunOrderNumber ||
            displayText.match(/TEST-\d{6}\d+/i)?.[0] ||
            "TEST-ORDER";
          useCartStore.getState().clearCart();
          mascot.setDryRunOrderNumber(matchedOrder);
          mascot.setNeedsConfirmation(false);
          mascot.setConfirmationToken(null);
          mascot.setCustomizationQueue([]);
          mascot.setShowCustomerForm(false);
          mascot.setShowSummaryCard(false);
          mascot.setMood("order_confirmed");
          await speakHindi(replyHindi);
          if (liveVoiceRef.current && mountedRef.current) {
            useMascotStore.getState().setMood("listening");
          }
          return;
        }

        if (serverState === "FINAL_SUMMARY") {
          mascot.setShowSummaryCard(true);
          if (!wantsCustomerModal) {
            mascot.setShowCustomerForm(false);
          }
        }

        if (genId !== turnGenerationIdRef.current) return;
        mascot.setMood(data.mood ?? "speaking");
        await speakHindi(replyHindi, genId);

        // Automatically reopen listening indicator when Live Voice mode is active
        if (liveVoiceRef.current && mountedRef.current) {
          useMascotStore.getState().setMood("listening");
        }
      } catch (err) {
        if (chatAbort.signal.aborted || genId !== turnGenerationIdRef.current) {
          return;
        }
        const msg =
          err instanceof Error ? err.message : "Network error while contacting mascot.";
        mascot.setMood("error_offline");
        mascot.setError("NETWORK_ERROR", msg);
        mascot.setMascotReply(
          "कनेक्शन में दिक्कत आई है — दोबारा बोलें या नीचे मेनू बटन दबाएँ।"
        );
      } finally {
        isBusyRef.current = false;
        if (mountedRef.current) {
          useMascotStore.getState().setBusy(false);
          bumpInactivityTimer();
        }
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
          consecutiveEmptySttRef.current += 1;
          if (liveVoiceRef.current) {
            useMascotStore.getState().setMood("listening");
            if (consecutiveEmptySttRef.current >= 2) {
              useMascotStore.getState().setMascotReply(
                "आवाज़ थोड़ी धीमी आई — थोड़ा पास से बोलिए या नीचे टाइप करें।"
              );
            }
          } else {
            useMascotStore.getState().setMood("confused");
            useMascotStore.getState().setMascotReply(
              "शोर की वजह से ठीक से सुनाई नहीं दिया — दोबारा बोलिए या नीचे बटन दबाएं।"
            );
          }
          return;
        }
        consecutiveEmptySttRef.current = 0;

        isBusyRef.current = false;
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

  const beginUtteranceRecording = useCallback(
    (initialRms: number) => {
      if (isRecordingUtteranceRef.current || !liveVoiceRef.current) return;
      // Pre-load the rolling 450ms PCM ring buffer so the interrupting word ("Ruko"/"Nahi") is NEVER clipped!
      const preRoll = preRollBufferRef.current.snapshot();
      utterancePcmRef.current = preRoll.length > 0 ? [preRoll] : [];
      preRollBufferRef.current.clear();

      const startedAt = Date.now();
      speechStartedAtRef.current = startedAt;
      lastVoiceAtRef.current = startedAt;
      voicedFrameMsRef.current = 80; // onset sustain already elapsed
      peakRmsRef.current = initialRms;
      lastMonitorAtRef.current = startedAt;
      isRecordingUtteranceRef.current = true;
      turnGuardRef.current.setPhase("user_speaking");
      useMascotStore.getState().setUserSpeaking(true);
      useMascotStore.getState().setMood("listening");
      bumpInactivityTimer();
    },
    [bumpInactivityTimer]
  );

  const finishPcmUtterance = useCallback(() => {
    if (!isRecordingUtteranceRef.current) return;
    const startedAt = speechStartedAtRef.current ?? Date.now();
    const durationMs = Date.now() - startedAt;
    const voicedFrameMs = voicedFrameMsRef.current;
    const peakRms = peakRmsRef.current;
    const chunks = utterancePcmRef.current;
    utterancePcmRef.current = [];
    isRecordingUtteranceRef.current = false;
    speechStartedAtRef.current = null;
    voicedFrameMsRef.current = 0;
    peakRmsRef.current = 0;
    turnGuardRef.current.setPhase(liveVoiceRef.current ? "listening" : "idle");
    useMascotStore.getState().setUserSpeaking(false);

    if (!liveVoiceRef.current || chunks.length === 0) return;
    // Reject clicks, coughs, and low-energy silence silently before calling /api/mascot/stt
    if (
      durationMs < 250 ||
      voicedFrameMs < MIN_VOICED_FRAME_MS ||
      peakRms < MIN_VALID_SPEECH_PEAK_RMS
    ) {
      return;
    }

    const pcm = concatFloat32Chunks(chunks);
    if (pcm.length === 0) return;
    const wavBuffer = encodePcm16kHzWav(pcm);
    const wavBlob = new Blob([wavBuffer], { type: "audio/wav" });
    if (wavBlob.size > MAX_AUDIO_BYTES) {
      useMascotStore.getState().setError("AUDIO_TOO_LONG", "Audio clip exceeded 5 MB.");
      return;
    }
    const approxDurationMs = Math.max(durationMs, Math.round((pcm.length / 16_000) * 1000));
    turnGuardRef.current.setPhase("thinking");
    void transcribeAndRespond(wavBlob, approxDurationMs, "audio/wav");
  }, [transcribeAndRespond]);

  const startLiveVoice = useCallback(async () => {
    void unlockAudioContext();
    bumpInactivityTimer();
    stopTts(false);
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
          channelCount: 1,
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
      const { analyser, cleanup: cleanupBandpass } = createSpeechBandpassChain(audioCtx, source);
      vadBandpassCleanupRef.current = cleanupBandpass;

      // Rolling 450ms PCM capture (AudioWorklet with automatic ScriptProcessorNode fallback)
      const pcmHandle = await attachPcmCapture(audioCtx, source, (frame16k) => {
        if (isRecordingUtteranceRef.current) {
          utterancePcmRef.current.push(frame16k);
        } else {
          preRollBufferRef.current.push(frame16k);
        }
      });
      pcmCaptureRef.current = pcmHandle;

      vadAudioCtxRef.current = audioCtx;
      vadAnalyserRef.current = analyser;
      liveVoiceRef.current = true;
      lastMonitorAtRef.current = Date.now();
      turnGuardRef.current.setPhase("listening");
      mascot.setRecording(true);
      mascot.setUserSpeaking(false);
      mascot.setMood("listening");

      const timeData = new Uint8Array(analyser.fftSize);
      const freqData = new Uint8Array(analyser.frequencyBinCount);

      vadTimerRef.current = window.setInterval(() => {
        if (!liveVoiceRef.current || !vadAnalyserRef.current) return;

        vadAnalyserRef.current.getByteTimeDomainData(timeData);
        vadAnalyserRef.current.getByteFrequencyData(freqData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const normalized = (timeData[i]! - 128) / 128;
          sumSq += normalized * normalized;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const speechBandRatio = computeSpeechBandEnergyRatio(
          freqData,
          audioCtx.sampleRate,
          analyser.fftSize
        );
        const now = Date.now();
        const frameDeltaMs = Math.min(100, Math.max(1, now - (lastMonitorAtRef.current || now)));
        lastMonitorAtRef.current = now;

        // Pause politely ONLY while the user has focused a text input/textarea to type manually
        if (isUserTypingInInput()) return;

        // Track active utterance silence endpoint
        if (isRecordingUtteranceRef.current) {
          if (rms > bargeInDetectorRef.current.idleThreshold) {
            lastVoiceAtRef.current = now;
            voicedFrameMsRef.current += frameDeltaMs;
            if (rms > peakRmsRef.current) peakRmsRef.current = rms;
          } else {
            const silentFor = now - lastVoiceAtRef.current;
            const totalFor = now - (speechStartedAtRef.current ?? now);
            const adaptiveStopMs =
              totalFor < 1100
                ? VAD_SILENCE_STOP_MS + VAD_SHORT_UTT_GRACE_MS
                : VAD_SILENCE_STOP_MS;
            if (silentFor >= adaptiveStopMs || totalFor >= VAD_MAX_UTTERANCE_MS) {
              finishPcmUtterance();
            }
          }
          return;
        }

        const event = bargeInDetectorRef.current.step({
          rms,
          frameMs: frameDeltaMs,
          nowMs: now,
          isSpeaking: isSpeakingTtsRef.current,
          isRecording: isRecordingUtteranceRef.current,
          isBusy: isBusyRef.current,
          speechBandRatio,
        });

        if (event === "trigger_barge_in") {
          // Atomic <150ms interrupt: kill TTS/audio/fetches, 0ms cooldown, preserve 450ms pre-roll!
          stopTts(true);
          isBusyRef.current = false;
          useMascotStore.getState().setBusy(false);
          beginUtteranceRecording(rms);
        } else if (event === "start_idle") {
          beginUtteranceRecording(rms);
        }
      }, VAD_POLL_INTERVAL_MS);
    } catch {
      stopLiveVoice("error_offline");
      useMascotStore.getState().setError("MIC_PERMISSION_DENIED", "Microphone permission denied.");
      useMascotStore.getState().setMascotReply(
        "माइक की अनुमति नहीं मिली — ब्राउज़र सेटिंग में allow करें या नीचे टाइप करें।"
      );
    }
  }, [
    beginUtteranceRecording,
    bumpInactivityTimer,
    finishPcmUtterance,
    isUserTypingInInput,
    stopLiveVoice,
    stopTts,
    unlockAudioContext,
  ]);

  const toggleRecord = useCallback(async () => {
    primeAudioElement();
    void unlockAudioContext();
    bumpInactivityTimer();
    if (liveVoiceRef.current) {
      stopLiveVoice("idle");
      return;
    }
    await startLiveVoice();
  }, [bumpInactivityTimer, primeAudioElement, startLiveVoice, stopLiveVoice, unlockAudioContext]);

  const openMascot = useCallback(() => {
    primeAudioElement();
    void unlockAudioContext();
    const mascot = useMascotStore.getState();
    mascot.hydrateSavedName();
    mascot.setOpen(true);
    mascot.setError(null, null);
    void loadDynamicInitialChips();
    bumpInactivityTimer();

    if (!mascot.hasGreeted) {
      const greeting = buildInitialGreetingHindi(
        useMascotStore.getState().savedName
      );
      mascot.setHasGreeted(true);
      mascot.setMood("greeting");
      mascot.setMascotReply(greeting);
      void speakHindi(greeting);
    }
  }, [bumpInactivityTimer, loadDynamicInitialChips, primeAudioElement, speakHindi, unlockAudioContext]);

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
    if (mascot.orderType === "DELIVERY" && !cleanAddr && !hasGps) {
      mascot.setMood("confused");
      mascot.setError("VALIDATION_FAILED", "Please detect GPS or enter your delivery address.");
      return;
    }

    if (cleanName) mascot.setCustomerName(cleanName, true);
    mascot.setError(null, null);
    // Collapse the big form immediately and blur focused input so Live Voice resumes right away!
    mascot.setShowCustomerForm(false);
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    const parts = [
      cleanName ? `Mera naam ${cleanName} hai` : "",
      cleanPhone ? `phone number ${cleanPhone}` : "phone skip",
      mascot.orderType === "DELIVERY" && cleanAddr ? `address ${cleanAddr}` : "",
    ].filter(Boolean);

    await runChatTurn(parts.join(", "), {
      orderType: mascot.orderType,
      name: cleanName || undefined,
      phone: cleanPhone || undefined,
      deliveryAddress: cleanAddr || undefined,
      hasDeliveryGps: hasGps,
    });
  }, [bumpInactivityTimer, runChatTurn, unlockAudioContext]);

  const handleConfirmOrder = useCallback(async () => {
    void unlockAudioContext();
    bumpInactivityTimer();
    const mascot = useMascotStore.getState();
    const cleanPhone = mascot.customerPhone.replace(/\D/g, "");

    if (mascot.orderType !== "DINE_IN" && !/^[6-9]\d{9}$/.test(cleanPhone)) {
      mascot.setShowCustomerForm(
        true,
        mascot.orderType === "DELIVERY" ? ["name", "phone", "address", "gps"] : ["name", "phone"]
      );
      mascot.setMood("confused");
      mascot.setMascotReply("कृपया पहले सही 10 अंकों का मोबाइल नंबर डालें जी।");
      return;
    }

    if (mascot.orderType === "DELIVERY") {
      const loc = useLocationStore.getState();
      if (!loc.coordinates || !(mascot.deliveryAddress || loc.address)?.trim()) {
        mascot.setShowCustomerForm(true, ["phone", "address", "gps"]);
        mascot.setMood("confused");
        mascot.setMascotReply("डिलीवरी के लिए कृपया अपनी लोकेशन डिटेक्ट करें और पता लिखें जी।");
        return;
      }
    }

    await runChatTurn("Haan, confirm hai, order place kar do", {
      name: mascot.customerName || undefined,
      phone: cleanPhone || undefined,
      deliveryAddress: mascot.deliveryAddress || useLocationStore.getState().address || undefined,
      hasDeliveryGps: Boolean(useLocationStore.getState().coordinates),
      orderType: mascot.orderType,
      hasSeenSummary: true,
    });
  }, [bumpInactivityTimer, runChatTurn, unlockAudioContext]);

  const handleRetryLastTurn = useCallback(() => {
    const last = useMascotStore.getState().lastUserTranscript;
    if (!last || isBusyRef.current) return;
    void unlockAudioContext();
    void runChatTurn(last);
  }, [runChatTurn, unlockAudioContext]);

  const handleSelectChip = useCallback(
    (chip: MascotQuickChip) => {
      primeAudioElement();
      void unlockAudioContext();
      void runChatTurn(chip.value, { inputSource: "chip" });
    },
    [primeAudioElement, runChatTurn, unlockAudioContext]
  );

  const handleSubmitText = useCallback(
    (text: string) => {
      primeAudioElement();
      void unlockAudioContext();
      void runChatTurn(text, { inputSource: "text" });
    },
    [primeAudioElement, runChatTurn, unlockAudioContext]
  );

  return {
    audioRef,
    mouthOpen,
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
