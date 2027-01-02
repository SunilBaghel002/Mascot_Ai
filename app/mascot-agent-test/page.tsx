"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Mic,
  MicOff,
  Send,
  Volume2,
  VolumeX,
  RotateCcw,
  ShoppingCart,
  ShoppingBag,
  Trash2,
  MapPin,
  Sparkles,
  CheckCircle2,
  Radio,
  Pizza,
  Smile,
  AudioLines,
  HelpCircle,
  WifiOff,
  Phone,
  User,
  X,
  Pencil,
  type LucideIcon,
} from "lucide-react";
import {
  normalizeHindiPhoneNumber,
  splitTextForPipelinedTTS,
} from "@/lib/mascot/normalizer";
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
  type PcmCaptureHandle,
  type VoicePhase,
} from "@/lib/mascot/voiceEngine";
import MascotCustomizationDock from "@/components/mascot/MascotCustomizationDock";
import { isChatHistoryEnabled } from "@/lib/mascot/uiConfig";
import type {
  CheckoutFlowState,
  MascotCartItemSnapshot,
  MascotChatResponse,
  MascotCustomizationQueueItem,
  MascotHistoryTurn,
  MascotInputSource,
  MascotMood,
  MascotOrderType,
  MascotQuickChip,
  MascotToolCall,
  SessionWorkingMemory,
} from "@/types/mascot";

interface TurnLatencies {
  vadStopMs?: number;
  sttMs?: number;
  chatMs?: number;
  ttsFirstAudioMs?: number;
  ttsTotalMs?: number;
  fastPathHit?: boolean;
  ttsCacheHit?: boolean;
  totalPerceivedMs?: number;
}

interface LogMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  mood?: MascotMood;
  toolCalls?: MascotToolCall[];
  latencies?: TurnLatencies;
}

interface MoodVisual {
  label: string;
  subtitle: string;
  Icon: LucideIcon;
  gradient: string;
  ring: string;
  badgeBg: string;
  barColor: string;
}

const MOOD_VISUALS: Record<MascotMood, MoodVisual> = {
  idle: {
    label: "Ready",
    subtitle: "Tap Live Voice once or type below",
    Icon: Pizza,
    gradient: "from-orange-400 via-rose-500 to-red-600",
    ring: "ring-orange-200",
    badgeBg: "bg-warm-100 text-warm-700 border-warm-200",
    barColor: "bg-orange-400",
  },
  greeting: {
    label: "Greeting",
    subtitle: "Namaste! Welcoming you to Hello Pizza Cafe",
    Icon: Smile,
    gradient: "from-amber-400 via-orange-500 to-rose-500",
    ring: "ring-amber-200",
    badgeBg: "bg-amber-50 text-amber-800 border-amber-200",
    barColor: "bg-amber-500",
  },
  listening: {
    label: "Listening",
    subtitle: "Go ahead, I'm listening — pause when done",
    Icon: AudioLines,
    gradient: "from-emerald-400 via-teal-500 to-cyan-600",
    ring: "ring-emerald-300",
    badgeBg: "bg-emerald-50 text-emerald-800 border-emerald-200",
    barColor: "bg-emerald-500",
  },
  thinking: {
    label: "Thinking",
    subtitle: "Checking live menu & preparing reply...",
    Icon: Sparkles,
    gradient: "from-violet-500 via-purple-500 to-indigo-600",
    ring: "ring-violet-300",
    badgeBg: "bg-violet-50 text-violet-800 border-violet-200",
    barColor: "bg-violet-500",
  },
  speaking: {
    label: "Speaking",
    subtitle: "Answering you — mic reopens automatically",
    Icon: Volume2,
    gradient: "from-rose-500 via-red-500 to-orange-500",
    ring: "ring-rose-300",
    badgeBg: "bg-rose-50 text-rose-800 border-rose-200",
    barColor: "bg-rose-500",
  },
  happy_cart: {
    label: "Added to Cart",
    subtitle: "Item added at live DB price!",
    Icon: ShoppingBag,
    gradient: "from-lime-400 via-emerald-500 to-teal-500",
    ring: "ring-lime-300",
    badgeBg: "bg-emerald-50 text-emerald-800 border-emerald-200",
    barColor: "bg-emerald-500",
  },
  order_confirmed: {
    label: "Order Confirmed",
    subtitle: "Dry-run test order placed successfully!",
    Icon: CheckCircle2,
    gradient: "from-green-500 via-emerald-500 to-teal-600",
    ring: "ring-green-300",
    badgeBg: "bg-green-50 text-green-800 border-green-200",
    barColor: "bg-green-500",
  },
  confused: {
    label: "Need Clarification",
    subtitle: "Didn't catch that clearly — please repeat",
    Icon: HelpCircle,
    gradient: "from-amber-400 via-yellow-500 to-orange-500",
    ring: "ring-amber-300",
    badgeBg: "bg-amber-50 text-amber-800 border-amber-200",
    barColor: "bg-amber-500",
  },
  error_offline: {
    label: "Issue / Offline",
    subtitle: "Check error banner or use quick buttons",
    Icon: WifiOff,
    gradient: "from-red-500 via-rose-600 to-red-700",
    ring: "ring-red-300",
    badgeBg: "bg-red-50 text-red-800 border-red-200",
    barColor: "bg-red-500",
  },
};

const BARGE_IN_SUSTAIN_MS = 140; // Instant human interrupt (<150ms) backed by voiceEngine.ts
const VAD_POLL_INTERVAL_MS = 20;
const SINGLE_CLIP_TTS_MAX_CHARS = 140; // Keep greetings & short replies as 1 seamless MP3
const PLAYBACK_WATCHDOG_MS = 20_000;
const DEFAULT_VAD_SILENCE_STOP_MS = 750; // Snappy turn-taking endpoint (tunable in dock)
const VAD_SHORT_UTT_GRACE_MS = 500; // Extra grace on short openers ("हमें...") so speech isn't cut off
const VAD_MAX_UTTERANCE_MS = 30_000;
const VISUALIZER_BAR_COUNT = 12;
void BARGE_IN_SUSTAIN_MS;
void POST_TTS_ECHO_COOLDOWN_MS;
void MIN_VALID_SPEECH_PEAK_RMS;
void MIN_VOICED_FRAME_MS;

interface VoicePresetOption {
  id: string;
  label: string;
  pitch: number;
  pace: number;
}

const VOICE_PRESETS: VoicePresetOption[] = [
  { id: "shalini_enhi_companion", label: "Shalini · Locked (p0 · 16kHz)", pitch: 0, pace: 1.0 },
];

type CustomerModalField = "name" | "phone" | "address" | "gps";

interface ChatContextOverrides {
  name?: string;
  phone?: string;
  deliveryAddress?: string;
  hasDeliveryGps?: boolean;
  orderType?: MascotOrderType;
}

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

async function reverseGeocodeAddress(lat: number, lng: number): Promise<string | null> {
  const mapsKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";
  if (mapsKey) {
    try {
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${mapsKey}&language=en`
      );
      if (res.ok) {
        const data = await res.json();
        const precise = data.results?.[0]?.formatted_address;
        if (data.status === "OK" && typeof precise === "string" && precise.trim()) {
          return precise.replace(/, India$/i, "").trim();
        }
      }
    } catch {
      // Fallback to Nominatim below
    }
  }

  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&addressdetails=1&zoom=19`,
      { headers: { "Accept-Language": "en" } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const addr = data?.address ?? {};
    const parts = [
      addr.house_number,
      addr.building || addr.amenity,
      addr.road || addr.residential,
      addr.suburb || addr.neighbourhood || addr.quarter,
      addr.city_district || addr.city || addr.town || addr.village,
      addr.state,
      addr.postcode,
    ].filter(Boolean);
    if (parts.length > 0) return parts.join(", ");
    if (typeof data?.display_name === "string" && data.display_name.trim()) {
      return data.display_name.replace(/, India$/i, "").trim();
    }
  } catch {
    return null;
  }
  return null;
}

export default function MascotAgentTestPage() {
  const [sessionId, setSessionId] = useState("dev-session-init");
  const [messages, setMessages] = useState<LogMessage[]>([]);
  const [history, setHistory] = useState<MascotHistoryTurn[]>([]);
  const [cart, setCart] = useState<MascotCartItemSnapshot[]>([]);
  const [quickChips, setQuickChips] = useState<MascotQuickChip[]>([
    { id: "q1", label: "🍕 Pizza dikhao", value: "Mujhe pizza dekhna hai" },
    { id: "q2", label: "🍔 Burger dikhao", value: "Burger dikhao" },
    { id: "q3", label: "🥤 Drinks dikhao", value: "Cold drinks dikhao" },
  ]);
  const [mood, setMood] = useState<MascotMood>("idle");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [hasDeliveryGps, setHasDeliveryGps] = useState(false);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [isDetectingLocation, setIsDetectingLocation] = useState(false);
  const [deliveryFeeInfo, setDeliveryFeeInfo] = useState<string | null>(null);
  const [orderType, setOrderType] = useState<MascotOrderType | undefined>();
  const [hasSeenSummary, setHasSeenSummary] = useState(false);
  const [confirmationToken, setConfirmationToken] = useState<string | null>(null);
  const [customizationQueue, setCustomizationQueue] = useState<MascotCustomizationQueueItem[]>([]);
  const [workingMemory, setWorkingMemory] = useState<SessionWorkingMemory | null>(null);
  const [checkoutFlow, setCheckoutFlow] = useState<CheckoutFlowState | null>(null);
  const [machineState, setMachineState] = useState("GREETING");
  const [paymentMethod, setPaymentMethod] = useState<string | null>(null);

  const [textInput, setTextInput] = useState("");
  const [isLiveVoiceOn, setIsLiveVoiceOn] = useState(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [voiceTelemetry, setVoiceTelemetry] = useState<{
    micRms: number;
    noiseFloor: number;
    bargeInThreshold: number;
    voicePhase: VoicePhase;
    lastBargeInCutMs: number | null;
    replyCharCount: number;
  }>({
    micRms: 0,
    noiseFloor: 0.008,
    bargeInThreshold: 0.032,
    voicePhase: "idle",
    lastBargeInCutMs: null,
    replyCharCount: 0,
  });
  const [statusLabel, setStatusLabel] = useState("Ready — tap Live Voice once or type");
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [vadSilenceMs, setVadSilenceMs] = useState(DEFAULT_VAD_SILENCE_STOP_MS);
  const [voiceSpeaker] = useState("shalini_enhi_companion");
  const [voicePitch] = useState(0);
  const [voicePace] = useState(1.0);
  const [activeFilter, setActiveFilter] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showTools, setShowTools] = useState(true);

  // Quick Customer Details Pop-up Modal (Voice + Typing)
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [modalFields, setModalFields] = useState<CustomerModalField[]>(["name", "phone"]);
  const [modalName, setModalName] = useState("");
  const [modalPhone, setModalPhone] = useState("");
  const [modalAddress, setModalAddress] = useState("");
  const [modalOrderType, setModalOrderType] = useState<MascotOrderType>("PICKUP");
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalRecordingField, setModalRecordingField] = useState<"name" | "phone" | "address" | null>(null);
  const modalRecorderRef = useRef<MediaRecorder | null>(null);
  const modalStreamRef = useRef<MediaStream | null>(null);
  const modalPhoneInputRef = useRef<HTMLInputElement | null>(null);

  // Refs for fresh state inside async VAD & audio callbacks
  const liveVoiceRef = useRef(false);
  const isBusyRef = useRef(false);
  const isSpeakingTtsRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const bandpassCleanupRef = useRef<(() => void) | null>(null);
  const pcmCaptureRef = useRef<PcmCaptureHandle | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const preRollBufferRef = useRef(new PcmPreRollRingBuffer(PRE_ROLL_SAMPLES));
  const utterancePcmRef = useRef<Float32Array[]>([]);
  const bargeInDetectorRef = useRef(new AdaptiveBargeInDetector());
  const turnGuardRef = useRef(new TurnCancellationGuard());
  const lastMeterUpdateAtRef = useRef(0);
  const speechStartedAtRef = useRef<number | null>(null);
  const lastVoiceAtRef = useRef<number>(0);
  const isRecordingUtteranceRef = useRef(false);
  const voicedFrameMsRef = useRef(0);
  const peakRmsRef = useRef(0);
  const lastMonitorAtRef = useRef(0);
  const isCustomerModalOpenRef = useRef(false);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const turnGenerationIdRef = useRef(0);
  const vadSilenceMsRef = useRef(DEFAULT_VAD_SILENCE_STOP_MS);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const gpsRequestInFlightRef = useRef(false);

  const stateSnapshotRef = useRef({
    sessionId: "dev-session-init",
    history: [] as MascotHistoryTurn[],
    cart: [] as MascotCartItemSnapshot[],
    confirmationToken: null as string | null,
    customizationQueue: [] as MascotCustomizationQueueItem[],
    workingMemory: null as SessionWorkingMemory | null,
    checkoutFlow: null as CheckoutFlowState | null,
    customerName: "",
    customerPhone: "",
    deliveryAddress: "",
    hasDeliveryGps: false,
    orderType: undefined as MascotOrderType | undefined,
    hasSeenSummary: false,
    autoSpeak: true,
    voiceSpeaker: "shalini_enhi_companion",
    voicePitch: 0,
    voicePace: 1.0,
  });

  useEffect(() => {
    stateSnapshotRef.current = {
      sessionId,
      history,
      cart,
      confirmationToken,
      customizationQueue,
      workingMemory,
      checkoutFlow,
      customerName,
      customerPhone,
      deliveryAddress,
      hasDeliveryGps,
      orderType,
      hasSeenSummary,
      autoSpeak,
      voiceSpeaker,
      voicePitch,
      voicePace,
    };
  }, [
    sessionId,
    history,
    cart,
    confirmationToken,
    customizationQueue,
    workingMemory,
    checkoutFlow,
    customerName,
    customerPhone,
    deliveryAddress,
    hasDeliveryGps,
    orderType,
    hasSeenSummary,
    autoSpeak,
    voiceSpeaker,
    voicePitch,
    voicePace,
  ]);

  useEffect(() => {
    isCustomerModalOpenRef.current = isCustomerModalOpen;
  }, [isCustomerModalOpen]);

  useEffect(() => {
    vadSilenceMsRef.current = vadSilenceMs;
  }, [vadSilenceMs]);

  // Locked to Shalini (pitch 0, 16 kHz MP3) — ignore legacy localStorage voice overrides
  useEffect(() => {
    try {
      localStorage.removeItem("mascot_tts_speaker");
      localStorage.removeItem("mascot_tts_pitch");
      localStorage.removeItem("mascot_tts_speaker_v2");
      localStorage.removeItem("mascot_tts_pitch_v2");
      localStorage.removeItem("mascot_tts_pace_v2");
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    setSessionId(`dev-${Date.now()}`);
    // Hydrate initial quick chips dynamically from live DB categories (no static Pizza-only list!)
    fetch("/api/mascot/menu-context")
      .then((r) => (r.ok ? r.json() : null))
      .then((menu) => {
        if (!menu?.categories?.length) return;
        const emojiMap: Record<string, string> = {
          pizza: "🍕",
          burgers: "🍔",
          beverages: "🥤",
          sides: "🍟",
          pasta: "🍝",
          desserts: "🍰",
        };
        setQuickChips(
          menu.categories.slice(0, 4).map((c: { slug: string; name: string }) => ({
            id: `init-${c.slug}`,
            label: `${emojiMap[c.slug.toLowerCase()] ?? "🍽️"} ${c.name}`,
            value: `${c.name} dikhao`,
          }))
        );
      })
      .catch(() => {});
    return () => {
      liveVoiceRef.current = false;
      if (vadTimerRef.current !== null) {
        window.clearInterval(vadTimerRef.current);
        vadTimerRef.current = null;
      }
      pcmCaptureRef.current?.cleanup();
      pcmCaptureRef.current = null;
      bandpassCleanupRef.current?.();
      bandpassCleanupRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close().catch(() => {});
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, []);

  // Scroll ONLY the inner chat transcript container — never jump the whole browser window!
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  const stopLiveVoice = useCallback(() => {
    liveVoiceRef.current = false;
    setIsLiveVoiceOn(false);
    setIsUserSpeaking(false);
    setAudioLevel(0);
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
    bandpassCleanupRef.current?.();
    bandpassCleanupRef.current = null;

    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    analyserRef.current = null;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current.removeAttribute("src");
      audioRef.current.load();
    }
    isSpeakingTtsRef.current = false;
    setVoiceTelemetry((prev) => ({ ...prev, micRms: 0, voicePhase: "idle" }));
    setMood("idle");
    setStatusLabel("Voice chat paused — tap Live Voice to resume");
  }, []);

  const detectUserLocation = useCallback(async (): Promise<{ ok: boolean; address?: string }> => {
    if (gpsRequestInFlightRef.current) return { ok: false };
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setErrorMsg("Geolocation is not supported in this browser.");
      setMessages((prev) => [
        ...prev,
        {
          id: `s-gps-${Date.now()}`,
          role: "system",
          text: "⚠️ इस ब्राउज़र में GPS Location उपलब्ध नहीं है। आप Self Pickup या Dine-In चुन सकते हैं।",
        },
      ]);
      return { ok: false };
    }

    gpsRequestInFlightRef.current = true;
    setIsDetectingLocation(true);
    setErrorMsg(null);
    setStatusLabel("Requesting GPS location permission...");

    return new Promise((resolvePromise) => {
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          const lat = position.coords.latitude;
          const lng = position.coords.longitude;
          setGpsCoords({ lat, lng });
          setHasDeliveryGps(true);

          const resolvedAddress = await reverseGeocodeAddress(lat, lng);
          if (resolvedAddress) setDeliveryAddress(resolvedAddress);

          let feeNote = "";
          try {
            const currentSubtotal = stateSnapshotRef.current.cart.reduce(
              (s, i) => s + i.totalPrice,
              0
            );
            const feeRes = await fetch("/api/delivery-fee", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ lat, lng, orderTotal: currentSubtotal }),
            });
            if (feeRes.ok) {
              const feeData = await feeRes.json();
              if (typeof feeData.distanceKm === "number" && typeof feeData.deliveryFee === "number") {
                feeNote = ` · ${feeData.distanceKm.toFixed(1)} km · ₹${feeData.deliveryFee} delivery fee`;
                setDeliveryFeeInfo(feeNote);
              }
            }
          } catch {
            // fee preview is optional
          }

          gpsRequestInFlightRef.current = false;
          setIsDetectingLocation(false);
          setMessages((prev) => [
            ...prev,
            {
              id: `s-gps-ok-${Date.now()}`,
              role: "system",
              text: resolvedAddress
                ? `📍 Location detected: ${resolvedAddress}${feeNote}`
                : `📍 GPS Location detected (${lat.toFixed(5)}, ${lng.toFixed(5)})${feeNote}`,
            },
          ]);
          setStatusLabel(
            liveVoiceRef.current
              ? "Live Voice active — listening..."
              : "Location detected!"
          );
          resolvePromise({ ok: true, address: resolvedAddress ?? undefined });
        },
        (geoErr) => {
          gpsRequestInFlightRef.current = false;
          setIsDetectingLocation(false);
          const msg =
            geoErr.code === geoErr.PERMISSION_DENIED
              ? "Location permission denied. Allow location in browser site settings (lock icon near URL) and try again."
              : "Could not detect GPS location. Try again or switch to Self Pickup / Dine-In.";
          setErrorMsg(msg);
          setMessages((prev) => [
            ...prev,
            { id: `s-gps-err-${Date.now()}`, role: "system", text: `⚠️ ${msg}` },
          ]);
          resolvePromise({ ok: false });
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    });
  }, []);

  const applyToolCallsLocally = useCallback(
    (toolCalls: MascotToolCall[]) => {
      for (const tc of toolCalls) {
        switch (tc.name) {
          case "requestDeliveryLocation":
            void detectUserLocation();
            break;
          case "filterMenu": {
            const parts = [
              tc.args.categorySlug ? `category=${tc.args.categorySlug}` : "",
              tc.args.searchQuery ? `q=${tc.args.searchQuery}` : "",
              tc.args.isVeg !== undefined ? `veg=${tc.args.isVeg}` : "",
              tc.args.maxPrice ? `max=₹${tc.args.maxPrice}` : "",
            ].filter(Boolean);
            setActiveFilter(parts.join(" · ") || "All items");
            break;
          }
          case "addToCart": {
            setCart((prev) => {
              const addOns = tc.args.addOns ?? [];
              const addonsTotal = addOns.reduce(
                (sum, a) => sum + a.price * a.quantity,
                0
              );
              const newItem: MascotCartItemSnapshot = {
                cartItemId: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                menuItemId: tc.args.menuItemId,
                name: tc.args.itemName,
                variantId: tc.args.variantId,
                variantName: tc.args.variantName,
                addOns,
                quantity: tc.args.quantity,
                unitPrice: tc.args.authoritativeUnitPrice,
                totalPrice:
                  (tc.args.authoritativeUnitPrice + addonsTotal) * tc.args.quantity,
              };
              return [...prev, newItem];
            });
            break;
          }
          case "updateCartItem": {
            setCart((prev) =>
              tc.args.quantity <= 0
                ? prev.filter((i) => i.cartItemId !== tc.args.cartItemId)
                : prev.map((i) => {
                    if (i.cartItemId !== tc.args.cartItemId) return i;
                    const addonsTotal = i.addOns.reduce(
                      (sum, a) => sum + a.price * a.quantity,
                      0
                    );
                    return {
                      ...i,
                      quantity: tc.args.quantity,
                      totalPrice: (i.unitPrice + addonsTotal) * tc.args.quantity,
                    };
                  })
            );
            break;
          }
          case "removeFromCart":
            setCart((prev) => prev.filter((i) => i.cartItemId !== tc.args.cartItemId));
            break;
          case "replaceCartItem": {
            setCart((prev) => {
              const oldLine =
                (tc.args.oldCartItemId
                  ? prev.find((i) => i.cartItemId === tc.args.oldCartItemId)
                  : undefined) ??
                (tc.args.oldMenuItemId
                  ? prev.find((i) => i.menuItemId === tc.args.oldMenuItemId)
                  : undefined);
              const remaining = oldLine
                ? prev.filter((i) => i.cartItemId !== oldLine.cartItemId)
                : [...prev];
              const addOns = (tc.args.newAddOns ?? [])
                .filter((a): a is typeof a & { name: string; price: number } =>
                  Boolean(a.name && typeof a.price === "number")
                )
                .map((a) => ({
                  id: a.addOnId ?? a.id ?? "",
                  name: a.name,
                  price: a.price,
                  quantity: Math.max(1, a.quantity || 1),
                }));
              const unitPrice = tc.args.newAuthoritativeUnitPrice ?? 0;
              const addOnSum = addOns.reduce((s, a) => s + a.price * a.quantity, 0);
              const qty = tc.args.newQuantity ?? oldLine?.quantity ?? 1;
              remaining.push({
                cartItemId: `r-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                menuItemId: tc.args.newMenuItemId,
                name: tc.args.newItemName ?? "Item",
                ...(tc.args.newVariantId ? { variantId: tc.args.newVariantId } : {}),
                ...(tc.args.newVariantName ? { variantName: tc.args.newVariantName } : {}),
                addOns,
                quantity: qty,
                unitPrice,
                totalPrice: (unitPrice + addOnSum) * qty,
              });
              return remaining;
            });
            setHasSeenSummary(false);
            setConfirmationToken(null);
            break;
          }
          case "modifyCartItemAddOns": {
            setCart((prev) =>
              prev.map((item) => {
                const targetId =
                  tc.args.cartItemId ??
                  (tc.args.menuItemId
                    ? [...prev].reverse().find((x) => x.menuItemId === tc.args.menuItemId)?.cartItemId
                    : undefined);
                if (item.cartItemId !== targetId) return item;
                const addOns = item.addOns.map((a) => ({ ...a }));
                for (const op of tc.args.operations) {
                  const idx = addOns.findIndex((a) => a.id === op.addOnId);
                  const delta = Math.max(1, Math.min(5, Math.round(op.quantity ?? 1)));
                  if (op.action === "remove" && idx >= 0) {
                    if (op.quantity !== undefined && addOns[idx]!.quantity > delta) {
                      addOns[idx]!.quantity -= delta;
                    } else {
                      addOns.splice(idx, 1);
                    }
                  } else if (op.action === "add") {
                    if (idx >= 0) {
                      addOns[idx]!.quantity = Math.min(5, addOns[idx]!.quantity + delta);
                      if (typeof op.price === "number") addOns[idx]!.price = op.price;
                    } else if (op.name && typeof op.price === "number") {
                      addOns.push({
                        id: op.addOnId,
                        name: op.name,
                        price: op.price,
                        quantity: delta,
                      });
                    }
                  } else if (op.action === "set_quantity" && idx >= 0) {
                    if ((op.quantity ?? 0) <= 0) addOns.splice(idx, 1);
                    else addOns[idx]!.quantity = Math.min(5, op.quantity!);
                  }
                }
                const addOnsSum = addOns.reduce((s, a) => s + a.price * a.quantity, 0);
                return {
                  ...item,
                  addOns,
                  totalPrice: (item.unitPrice + addOnsSum) * item.quantity,
                };
              })
            );
            break;
          }
          case "setOrderType":
            setOrderType(tc.args.orderType);
            if (tc.args.paymentMethod) setPaymentMethod(tc.args.paymentMethod);
            break;
          case "clearCart":
            setCart([]);
            setCustomizationQueue([]);
            setWorkingMemory(null);
            setCheckoutFlow(null);
            setHasSeenSummary(false);
            setConfirmationToken(null);
            setPaymentMethod(null);
            break;
          case "setCustomerInfo":
            if (tc.args.name) setCustomerName(tc.args.name);
            if (tc.args.phone) setCustomerPhone(tc.args.phone);
            if (tc.args.orderType) setOrderType(tc.args.orderType);
            if (tc.args.deliveryAddress) setDeliveryAddress(tc.args.deliveryAddress);
            break;
          case "showOrderSummary":
            setHasSeenSummary(true);
            break;
          default:
            break;
        }
      }
    },
    [detectUserLocation]
  );

  const fetchTtsChunk = useCallback(
    async (
      chunkText: string,
      signal: AbortSignal
    ): Promise<{ blob: Blob; cacheHit: boolean; ms: number }> => {
      const t0 = performance.now();
      const res = await fetch("/api/mascot/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          text: chunkText,
          speaker: stateSnapshotRef.current.voiceSpeaker,
          pitch: stateSnapshotRef.current.voicePitch,
          pace: stateSnapshotRef.current.voicePace,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `TTS failed (${res.status})`);
      }
      const cacheHit = res.headers.get("x-mascot-cache") === "HIT";
      const blob = await res.blob();
      return { blob, cacheHit, ms: Math.round(performance.now() - t0) };
    },
    []
  );

  const playBlobAndWait = useCallback(
    async (blob: Blob, signal: AbortSignal, genId: number): Promise<void> => {
      const audioEl = audioRef.current;
      if (!audioEl || signal.aborted || !turnGuardRef.current.canPlayTts(genId)) return;
      const prevUrl = audioUrlRef.current;
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      audioEl.src = url;
      audioEl.load();
      audioEl.currentTime = 0;
      audioEl.muted = false;
      audioEl.volume = 1.0;
      if (prevUrl && prevUrl !== url) {
        URL.revokeObjectURL(prevUrl);
      }
      isSpeakingTtsRef.current = true;
      turnGuardRef.current.setPhase("speaking");
      bargeInDetectorRef.current.armPlayback(Date.now());
      setMood("speaking");
      setStatusLabel(
        liveVoiceRef.current
          ? "Speaking... interrupt anytime by speaking"
          : "Speaking..."
      );
      await new Promise<void>((resolvePlay) => {
        let settled = false;
        let watchdog: number | null = null;
        const done = (naturalEnd: boolean) => {
          if (settled) return;
          settled = true;
          if (watchdog !== null) {
            window.clearTimeout(watchdog);
            watchdog = null;
          }
          audioEl.removeEventListener("ended", onEnded);
          audioEl.removeEventListener("error", onError);
          signal.removeEventListener("abort", onAbort);
          if (naturalEnd) {
            bargeInDetectorRef.current.markNaturalPlaybackEnd(Date.now());
          }
          resolvePlay();
        };
        const onEnded = () => done(true);
        const onError = () => {
          console.warn("[Mascot TTS] HTMLAudioElement error while playing blob.");
          done(false);
        };
        const onAbort = () => {
          audioEl.pause();
          audioEl.currentTime = 0;
          audioEl.removeAttribute("src");
          audioEl.load();
          done(false);
        };
        watchdog = window.setTimeout(() => {
          console.warn("[Mascot TTS] Playback watchdog expired; releasing speaking lock.");
          audioEl.pause();
          done(false);
        }, PLAYBACK_WATCHDOG_MS);
        audioEl.addEventListener("ended", onEnded);
        audioEl.addEventListener("error", onError);
        signal.addEventListener("abort", onAbort, { once: true });
        audioEl
          .play()
          .then(() => {
            bargeInDetectorRef.current.armPlayback(Date.now());
          })
          .catch((playErr) => {
            if (playErr?.name !== "AbortError") {
              console.warn("[Mascot TTS] Audio playback blocked or failed:", playErr);
            }
            done(false);
          });
      });
    },
    []
  );

  /**
   * Sentence-by-sentence pipelined TTS playback:
   * keeps short greetings/replies (<= 140 chars) as 1 seamless MP3 for 100% cache hit & zero cutoff;
   * splits longer replies into 2 concurrent chunks.
   */
  const playTtsAndWait = useCallback(
    async (
      text: string
    ): Promise<{ ttsFirstAudioMs: number; ttsTotalMs: number; cacheHit: boolean } | undefined> => {
      if (!stateSnapshotRef.current.autoSpeak || !text.trim()) return undefined;
      if (turnGuardRef.current.phase === "user_speaking") return undefined;
      if (ttsAbortRef.current) {
        ttsAbortRef.current.abort();
      }
      const abortCtrl = new AbortController();
      ttsAbortRef.current = abortCtrl;
      const genId = turnGuardRef.current.generationId;

      const trimmed = text.trim();
      setVoiceTelemetry((prev) => ({ ...prev, replyCharCount: trimmed.length }));
      const rawChunks = splitTextForPipelinedTTS(trimmed);
      if (rawChunks.length === 0) return undefined;
      const chunks =
        trimmed.length <= SINGLE_CLIP_TTS_MAX_CHARS || (rawChunks[0]?.length ?? 0) < 18
          ? [trimmed]
          : rawChunks;
      const tStart = performance.now();

      try {
        const chunkPromises = chunks.map((chunk) =>
          fetchTtsChunk(chunk, abortCtrl.signal)
        );
        const first = await chunkPromises[0]!;
        const ttsFirstAudioMs = Math.round(performance.now() - tStart);

        let synthTotalMs = ttsFirstAudioMs;
        const allSynthDone = Promise.all(chunkPromises)
          .then((all) => {
            synthTotalMs = Math.round(performance.now() - tStart);
            return all;
          })
          .catch(() => null);

        if (turnGuardRef.current.canPlayTts(genId) && !abortCtrl.signal.aborted) {
          await playBlobAndWait(first.blob, abortCtrl.signal, genId);
        }

        let allCacheHit = first.cacheHit;
        if (
          chunkPromises.length > 1 &&
          !abortCtrl.signal.aborted &&
          turnGuardRef.current.canPlayTts(genId)
        ) {
          const second = await chunkPromises[1]!;
          allCacheHit = allCacheHit && second.cacheHit;
          if (!abortCtrl.signal.aborted && turnGuardRef.current.canPlayTts(genId)) {
            await playBlobAndWait(second.blob, abortCtrl.signal, genId);
          }
        }
        await allSynthDone.catch(() => {});

        return { ttsFirstAudioMs, ttsTotalMs: synthTotalMs, cacheHit: allCacheHit };
      } catch (err) {
        if (abortCtrl.signal.aborted) return undefined;
        throw err;
      } finally {
        if (genId === turnGuardRef.current.generationId) {
          isSpeakingTtsRef.current = false;
          turnGuardRef.current.setPhase(liveVoiceRef.current ? "listening" : "idle");
        }
        if (ttsAbortRef.current === abortCtrl) {
          ttsAbortRef.current = null;
        }
      }
    },
    [fetchTtsChunk, playBlobAndWait]
  );

  const openCustomerDetailsModal = useCallback(
    (fields: CustomerModalField[] = ["name", "phone"], overrideType?: MascotOrderType) => {
      const snap = stateSnapshotRef.current;
      setModalFields(fields);
      setModalName(snap.customerName);
      setModalPhone(snap.customerPhone);
      setModalAddress(snap.deliveryAddress);
      setModalOrderType(overrideType ?? snap.orderType ?? "PICKUP");
      setModalError(null);
      setIsCustomerModalOpen(true);
      // Auto-focus phone field when opening so user can immediately type or tap mic
      setTimeout(() => modalPhoneInputRef.current?.focus(), 80);
    },
    []
  );

  const stopModalMic = useCallback(() => {
    if (modalRecorderRef.current && modalRecorderRef.current.state !== "inactive") {
      try {
        modalRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    modalRecorderRef.current = null;
    modalStreamRef.current?.getTracks().forEach((t) => t.stop());
    modalStreamRef.current = null;
    setModalRecordingField(null);
  }, []);

  const toggleModalMic = useCallback(
    async (field: "name" | "phone" | "address") => {
      if (modalRecordingField === field) {
        stopModalMic();
        return;
      }
      stopModalMic();
      // Pause background live voice while recording directly into modal field
      if (liveVoiceRef.current) {
        isBusyRef.current = true;
      }
      setModalError(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        modalStreamRef.current = stream;
        const mimeType = pickRecorderMimeType();
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);
        const chunks: BlobPart[] = [];
        const startedAt = Date.now();
        setModalRecordingField(field);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onstop = async () => {
          const durationMs = Date.now() - startedAt;
          stream.getTracks().forEach((t) => t.stop());
          modalStreamRef.current = null;
          modalRecorderRef.current = null;
          setModalRecordingField(null);

          const actualType = recorder.mimeType || mimeType || "audio/webm";
          const ext = actualType.includes("mp4")
            ? "mp4"
            : actualType.includes("ogg")
              ? "ogg"
              : actualType.includes("wav")
                ? "wav"
                : "webm";
          const blob = new Blob(chunks, { type: actualType });
          if (blob.size === 0 || durationMs < 250) {
            isBusyRef.current = false;
            return;
          }

          try {
            const fd = new FormData();
            fd.append("audio", blob, `modal-${field}.${ext}`);
            fd.append("durationMs", String(Math.round(durationMs)));
            const res = await fetch("/api/mascot/stt", { method: "POST", body: fd });
            const data = await res.json();
            if (!res.ok || data.empty || !data.transcript?.trim()) {
              setModalError("Didn't catch that clearly — tap mic again or type.");
              return;
            }
            const rawText = String(data.transcript).trim();
            if (field === "phone") {
              const parsed = normalizeHindiPhoneNumber(rawText);
              if (parsed.normalized) {
                setModalPhone(parsed.normalized);
              } else {
                const digitsOnly = rawText.replace(/\D/g, "");
                setModalPhone(digitsOnly || rawText);
                setModalError("Please speak or type a 10-digit mobile number starting with 6–9.");
              }
            } else if (field === "name") {
              const cleaned = rawText
                .replace(/^(mera\s+naam|my\s+name\s+is|i\s+am|naam)\s+/i, "")
                .replace(/\s+(hai|hoon|hu|ji)\.?$/i, "")
                .replace(/[.!?।]+$/g, "")
                .trim();
              setModalName(cleaned || rawText);
            } else {
              setModalAddress(rawText.replace(/[.!?।]+$/g, "").trim());
            }
          } catch {
            setModalError("Speech service error — you can type directly.");
          } finally {
            isBusyRef.current = false;
          }
        };

        modalRecorderRef.current = recorder;
        recorder.start();
        // Auto-stop after 8 seconds for quick snappy capture
        setTimeout(() => {
          if (modalRecorderRef.current === recorder && recorder.state !== "inactive") {
            recorder.stop();
          }
        }, 8000);
      } catch {
        setModalError("Mic permission denied — please type instead.");
        isBusyRef.current = false;
      }
    },
    [modalRecordingField, stopModalMic]
  );

  const runChatTurn = useCallback(
    async (
      transcript: string,
      sttMs?: number,
      contextOverrides?: ChatContextOverrides & { inputSource?: MascotInputSource }
    ) => {
      const clean = transcript.trim();
      if (!clean) return;

      const snap = stateSnapshotRef.current;
      const isDetectLocationPhrase =
        /(detect\s*(my\s*)?location|share\s*(my\s*)?location|get\s*(my\s*)?location|meri\s+location|location\s+detect|लोकेशन\s+डिटेक्ट|मेरी\s+लोकेशन)/i.test(
          clean
        );
      let effectiveGps = contextOverrides?.hasDeliveryGps ?? snap.hasDeliveryGps;
      let effectiveAddress = (contextOverrides?.deliveryAddress ?? snap.deliveryAddress).trim();
      const effectiveName = (contextOverrides?.name ?? snap.customerName).trim();
      const effectivePhone = (contextOverrides?.phone ?? snap.customerPhone).trim();
      const effectiveOrderType = contextOverrides?.orderType ?? snap.orderType;

      if (isDetectLocationPhrase) {
        const gpsResult = await detectUserLocation();
        effectiveGps = gpsResult.ok;
        if (gpsResult.address) effectiveAddress = gpsResult.address;
        if (!effectiveGps) return;
      }

      setErrorMsg(null);
      isBusyRef.current = true;
      setIsBusy(true);
      setMood("thinking");
      setStatusLabel("Thinking...");

      setMessages((prev) => [
        ...prev,
        { id: `u-${Date.now()}`, role: "user", text: clean },
      ]);

      try {
        const chatRes = await fetch("/api/mascot/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: snap.sessionId,
            transcript:
              isDetectLocationPhrase && effectiveGps
                ? effectiveAddress
                  ? `Meri location detect ho gayi hai: ${effectiveAddress}`
                  : "Meri GPS location detect ho gayi hai"
                : clean,
            inputSource: contextOverrides?.inputSource ?? (sttMs !== undefined ? "voice" : "text"),
            history: snap.history.slice(-12),
            cartSnapshot: snap.cart,
            ...(snap.confirmationToken ? { confirmationToken: snap.confirmationToken } : {}),
            ...(snap.customizationQueue.length > 0
              ? { customizationQueue: snap.customizationQueue }
              : {}),
            ...(snap.workingMemory ? { workingMemory: snap.workingMemory } : {}),
            ...(snap.checkoutFlow ? { checkoutFlow: snap.checkoutFlow } : {}),
            customerContext: {
              ...(effectiveName
                ? { savedName: effectiveName, name: effectiveName }
                : {}),
              ...(effectivePhone ? { phone: effectivePhone } : {}),
              ...(effectiveAddress ? { deliveryAddress: effectiveAddress } : {}),
              ...(effectiveOrderType ? { orderType: effectiveOrderType } : {}),
              hasDeliveryGps: effectiveGps,
              currentPage: "/menu",
              hasSeenSummary: snap.hasSeenSummary,
            },
          }),
        });

        const serverState = chatRes.headers.get("x-mascot-state");
        const serverSeen = chatRes.headers.get("x-mascot-has-seen-summary");
        const serverPayment = chatRes.headers.get("x-mascot-payment-method");
        const fastPathHit = chatRes.headers.get("x-mascot-fast-path") === "true";
        const shouldOpenCustomerModal =
          chatRes.headers.get("x-mascot-request-customer-modal") === "true";
        const requestedFieldsRaw = chatRes.headers.get("x-mascot-customer-fields");
        if (serverState) setMachineState(serverState);
        if (serverSeen !== null) setHasSeenSummary(serverSeen === "true");
        if (serverPayment) setPaymentMethod(serverPayment);

        const chatData = (await chatRes.json()) as MascotChatResponse & {
          message?: string;
        };
        if (!chatRes.ok) {
          setMood("error_offline");
          setErrorMsg(
            chatData.message || chatData.errorCode || `Chat error ${chatRes.status}`
          );
          setStatusLabel("Error — retry or use quick buttons");
          return;
        }

        const serverToken = chatRes.headers.get("x-mascot-confirmation-token");
        if (serverToken) setConfirmationToken(serverToken);
        if (chatData.confirmationToken) setConfirmationToken(chatData.confirmationToken);
        if (chatData.customizationQueue) setCustomizationQueue(chatData.customizationQueue);
        if (chatData.workingMemory) setWorkingMemory(chatData.workingMemory);
        if (chatData.checkoutFlow) {
          setCheckoutFlow(chatData.checkoutFlow);
          setHasSeenSummary(chatData.checkoutFlow.hasSeenSummary);
          if (chatData.checkoutFlow.orderTypeConfirmed && chatData.checkoutFlow.orderType) {
            setOrderType(chatData.checkoutFlow.orderType);
          }
          if (chatData.checkoutFlow.paymentMethod) {
            setPaymentMethod(chatData.checkoutFlow.paymentMethod);
          }
        }
        applyToolCallsLocally(chatData.toolCalls);
        setMood(chatData.mood);
        if (chatData.quickChips.length > 0) setQuickChips(chatData.quickChips);

        if (shouldOpenCustomerModal) {
          const parsedFields = (requestedFieldsRaw ?? "name,phone")
            .split(",")
            .map((f) => f.trim())
            .filter(
              (f): f is CustomerModalField =>
                f === "name" || f === "phone" || f === "address" || f === "gps"
            );
          const inferredType =
            chatData.toolCalls.find((t) => t.name === "setOrderType")?.args.orderType ??
            chatData.toolCalls.find((t) => t.name === "setCustomerInfo")?.args.orderType ??
            effectiveOrderType;
          openCustomerDetailsModal(
            parsedFields.length > 0 ? parsedFields : ["name", "phone"],
            inferredType
          );
        }

        setHistory((prev) =>
          [
            ...prev,
            { role: "user" as const, text: clean },
            { role: "assistant" as const, text: chatData.displayText },
          ].slice(-12)
        );

        const vadStopMs = sttMs !== undefined ? vadSilenceMsRef.current : 0;
        const msgId = `a-${Date.now()}`;
        setMessages((prev) => [
          ...prev,
          {
            id: msgId,
            role: "assistant",
            text: chatData.displayText,
            mood: chatData.mood,
            toolCalls: chatData.toolCalls,
            latencies: {
              vadStopMs,
              sttMs,
              chatMs: chatData.latencyMs,
              fastPathHit,
            },
          },
        ]);

        try {
          const ttsMetrics = await playTtsAndWait(chatData.replyTextHindi);
          if (ttsMetrics !== undefined) {
            const totalPerceivedMs =
              vadStopMs +
              (sttMs ?? 0) +
              (chatData.latencyMs ?? 0) +
              ttsMetrics.ttsFirstAudioMs;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === msgId
                  ? {
                      ...m,
                      latencies: {
                        vadStopMs,
                        sttMs,
                        chatMs: chatData.latencyMs,
                        fastPathHit,
                        ttsFirstAudioMs: ttsMetrics.ttsFirstAudioMs,
                        ttsTotalMs: ttsMetrics.ttsTotalMs,
                        ttsCacheHit: ttsMetrics.cacheHit,
                        totalPerceivedMs,
                      },
                    }
                  : m
              )
            );
          }
        } catch (ttsErr) {
          setErrorMsg(ttsErr instanceof Error ? ttsErr.message : "TTS playback failed");
        }

        if (liveVoiceRef.current) {
          setMood("listening");
          setStatusLabel("Live Voice active — speak anytime!");
        } else {
          setStatusLabel("Ready — tap Live Voice once or type");
        }
      } catch (err) {
        setMood("error_offline");
        setErrorMsg(err instanceof Error ? err.message : "Network error");
        setStatusLabel("Network error");
      } finally {
        isBusyRef.current = false;
        setIsBusy(false);
      }
    },
    [applyToolCallsLocally, detectUserLocation, openCustomerDetailsModal, playTtsAndWait]
  );

  const handleModalSubmit = async () => {
    stopModalMic();
    setModalError(null);
    const trimmedName = modalName.trim();
    const trimmedAddr = modalAddress.trim();
    const rawPhone = modalPhone.trim();
    const phoneCheck = rawPhone ? normalizeHindiPhoneNumber(rawPhone) : null;

    if (modalOrderType === "PICKUP" || modalOrderType === "DELIVERY") {
      if (!phoneCheck || !phoneCheck.isValid || !phoneCheck.normalized) {
        setModalError(
          phoneCheck?.reason === "INVALID_START_DIGIT"
            ? "Indian mobile numbers must start with 6, 7, 8, or 9."
            : phoneCheck?.digitCount
              ? `Heard ${phoneCheck.digitCount} digits — please enter a valid 10-digit mobile number.`
              : "Please enter a valid 10-digit mobile number (type or tap mic)."
        );
        return;
      }
    } else if (rawPhone && (!phoneCheck || !phoneCheck.isValid || !phoneCheck.normalized)) {
      setModalError("Invalid phone number. Leave blank for Dine-In or enter 10 digits starting with 6–9.");
      return;
    }

    if (modalOrderType === "DELIVERY" && !trimmedAddr && !hasDeliveryGps) {
      setModalError("Please detect GPS location or enter your delivery address.");
      return;
    }

    const finalPhone = phoneCheck?.normalized ?? "";
    setOrderType(modalOrderType);
    if (trimmedName) setCustomerName(trimmedName);
    if (finalPhone) setCustomerPhone(finalPhone);
    if (trimmedAddr) setDeliveryAddress(trimmedAddr);
    setIsCustomerModalOpen(false);

    const summaryParts = [
      trimmedName ? `Mera naam ${trimmedName} hai` : "",
      finalPhone ? `phone number ${finalPhone}` : "phone skip",
      modalOrderType === "DELIVERY" && trimmedAddr ? `address ${trimmedAddr}` : "",
    ].filter(Boolean);

    await runChatTurn(summaryParts.join(", "), undefined, {
      orderType: modalOrderType,
      name: trimmedName || undefined,
      phone: finalPhone || undefined,
      deliveryAddress: trimmedAddr || undefined,
      hasDeliveryGps,
    });
  };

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
      setIsBusy(true);
      setMood("thinking");
      setStatusLabel("Transcribing speech...");

      try {
        const fd = new FormData();
        fd.append("audio", blob, `voice.${ext}`);
        fd.append("durationMs", String(Math.round(durationMs)));
        const sttRes = await fetch("/api/mascot/stt", { method: "POST", body: fd });
        const sttData = await sttRes.json();

        if (!sttRes.ok) {
          setErrorMsg(sttData.message || sttData.errorCode || `STT error ${sttRes.status}`);
          setMood("error_offline");
          return;
        }

        if (sttData.empty || !sttData.transcript?.trim()) {
          if (liveVoiceRef.current) {
            setMood("listening");
            setStatusLabel("Didn't catch that — still listening...");
          } else {
            setMood("confused");
            setStatusLabel("Ready — tap Live Voice once or type");
          }
          return;
        }

        isBusyRef.current = false;
        await runChatTurn(sttData.transcript, sttData.latencyMs);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "STT network error");
        setMood("error_offline");
      } finally {
        isBusyRef.current = false;
        setIsBusy(false);
        if (liveVoiceRef.current && !isSpeakingTtsRef.current) {
          setMood("listening");
          setStatusLabel("Live Voice active — speak anytime!");
        }
      }
    },
    [runChatTurn]
  );

  const beginUtteranceRecording = useCallback((initialRms: number) => {
    if (isRecordingUtteranceRef.current || !liveVoiceRef.current) return;
    const preRoll = preRollBufferRef.current.snapshot();
    utterancePcmRef.current = preRoll.length > 0 ? [preRoll] : [];
    preRollBufferRef.current.clear();

    const startedAt = Date.now();
    speechStartedAtRef.current = startedAt;
    lastVoiceAtRef.current = startedAt;
    voicedFrameMsRef.current = 80;
    peakRmsRef.current = initialRms;
    lastMonitorAtRef.current = startedAt;
    isRecordingUtteranceRef.current = true;
    turnGuardRef.current.setPhase("user_speaking");
    setIsUserSpeaking(true);
    setStatusLabel("Listening... pause when you finish speaking");
  }, []);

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
    setIsUserSpeaking(false);

    if (!liveVoiceRef.current || chunks.length === 0) return;
    if (
      durationMs < 250 ||
      voicedFrameMs < MIN_VOICED_FRAME_MS ||
      peakRms < MIN_VALID_SPEECH_PEAK_RMS
    ) {
      setStatusLabel("Live Voice active — ignored background noise");
      return;
    }

    const pcm = concatFloat32Chunks(chunks);
    if (pcm.length === 0) return;
    const wavBuffer = encodePcm16kHzWav(pcm);
    const wavBlob = new Blob([wavBuffer], { type: "audio/wav" });
    const approxDurationMs = Math.max(durationMs, Math.round((pcm.length / 16_000) * 1000));
    turnGuardRef.current.setPhase("thinking");
    void transcribeAndRespond(wavBlob, approxDurationMs, "audio/wav");
  }, [transcribeAndRespond]);

  const startLiveVoice = useCallback(async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg("Microphone API not supported in this browser.");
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
      streamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume().catch(() => {});
      }
      const source = audioCtx.createMediaStreamSource(stream);
      const { analyser, cleanup: cleanupBandpass } = createSpeechBandpassChain(audioCtx, source);
      bandpassCleanupRef.current = cleanupBandpass;

      const pcmHandle = await attachPcmCapture(audioCtx, source, (frame16k) => {
        if (isRecordingUtteranceRef.current) {
          utterancePcmRef.current.push(frame16k);
        } else {
          preRollBufferRef.current.push(frame16k);
        }
      });
      pcmCaptureRef.current = pcmHandle;

      audioCtxRef.current = audioCtx;
      analyserRef.current = analyser;
      liveVoiceRef.current = true;
      lastMonitorAtRef.current = Date.now();
      turnGuardRef.current.setPhase("listening");
      setIsLiveVoiceOn(true);
      setMood("listening");
      setStatusLabel("Live Voice ON — just start speaking!");

      const timeData = new Uint8Array(analyser.fftSize);
      const freqData = new Uint8Array(analyser.frequencyBinCount);

      vadTimerRef.current = window.setInterval(() => {
        if (!liveVoiceRef.current || !analyserRef.current) return;

        analyserRef.current.getByteTimeDomainData(timeData);
        analyserRef.current.getByteFrequencyData(freqData);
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
        setAudioLevel(Math.min(1, rms * 8));

        const now = Date.now();
        const frameDeltaMs = Math.min(100, Math.max(1, now - (lastMonitorAtRef.current || now)));
        lastMonitorAtRef.current = now;

        if (now - lastMeterUpdateAtRef.current >= 100) {
          lastMeterUpdateAtRef.current = now;
          setVoiceTelemetry((prev) => ({
            ...prev,
            micRms: Number(rms.toFixed(3)),
            noiseFloor: Number(bargeInDetectorRef.current.noiseFloorRms.toFixed(3)),
            bargeInThreshold: Number(bargeInDetectorRef.current.bargeInThreshold.toFixed(3)),
            voicePhase: turnGuardRef.current.phase,
          }));
        }

        if (isCustomerModalOpenRef.current) return;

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
                ? vadSilenceMsRef.current + VAD_SHORT_UTT_GRACE_MS
                : vadSilenceMsRef.current;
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
          const cutStart = performance.now();
          turnGenerationIdRef.current = turnGuardRef.current.interrupt();
          if (ttsAbortRef.current) {
            ttsAbortRef.current.abort();
            ttsAbortRef.current = null;
          }
          if (audioRef.current) {
            audioRef.current.pause();
            audioRef.current.currentTime = 0;
            audioRef.current.removeAttribute("src");
            audioRef.current.load();
          }
          isSpeakingTtsRef.current = false;
          isBusyRef.current = false;
          setIsBusy(false);
          setMood("listening");
          setStatusLabel("सुन रही हूँ... बोलिए!");
          beginUtteranceRecording(rms);
          const cutMs = Math.round(performance.now() - cutStart);
          setVoiceTelemetry((prev) => ({
            ...prev,
            lastBargeInCutMs: cutMs,
            voicePhase: "user_speaking",
          }));
        } else if (event === "start_idle") {
          beginUtteranceRecording(rms);
        }
      }, VAD_POLL_INTERVAL_MS);
    } catch {
      setErrorMsg("Microphone permission denied. Allow mic in browser settings and retry.");
      setMood("error_offline");
    }
  }, [beginUtteranceRecording, finishPcmUtterance]);

  const handleReset = () => {
    stopLiveVoice();
    stopModalMic();
    setIsCustomerModalOpen(false);
    setModalError(null);
    setSessionId(`dev-${Date.now()}`);
    setMessages([]);
    setHistory([]);
    setCart([]);
    setActiveFilter(null);
    setOrderType(undefined);
    setDeliveryAddress("");
    setHasDeliveryGps(false);
    setGpsCoords(null);
    setDeliveryFeeInfo(null);
    setHasSeenSummary(false);
    setCheckoutFlow(null);
    setMachineState("GREETING");
    setPaymentMethod(null);
    setErrorMsg(null);
    setMood("idle");
    setStatusLabel("Ready — tap Live Voice once or type");
  };

  const subtotal = cart.reduce((sum, item) => sum + item.totalPrice, 0);
  const gst = Math.round(subtotal * 0.05);
  const grandTotal = subtotal + gst;
  const moodVisual = MOOD_VISUALS[mood];

  return (
    <div className="lg:h-screen lg:overflow-hidden bg-gradient-to-br from-orange-50/60 via-white to-rose-50/50 text-warm-900 p-3 md:p-4 flex flex-col">
      <div className="max-w-7xl w-full mx-auto flex-1 min-h-0 flex flex-col gap-3">
        {/* Top Header */}
        <header className="shrink-0 bg-white/90 backdrop-blur border border-warm-200 rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-sm">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-primary to-orange-500 text-white flex items-center justify-center shadow-sm shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-bold tracking-tight text-warm-900 truncate">
                Hello Pizza Cafe — Voice Agent Studio
              </h1>
              <p className="text-xs text-warm-500 truncate">
                Hands-Free Sarvam Saaras v4 → Gemini Flash-Lite + 5-Layer Guardrails → Bulbul V4 Flash
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Locked Shalini Voice Badge (pitch 0 · 16 kHz MP3) */}
            <div className="flex items-center gap-2 bg-orange-50/80 border border-orange-200 rounded-full px-3 py-1 text-xs">
              <span className="font-semibold text-orange-950 whitespace-nowrap">
                {VOICE_PRESETS[0]!.label}
              </span>
              <button
                type="button"
                onClick={() =>
                  void playTtsAndWait(
                    "नमस्ते जी! Hello Pizza Cafe में आपका स्वागत है।"
                  ).catch((err) =>
                    setErrorMsg(err instanceof Error ? err.message : "Voice test failed")
                  )
                }
                className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-primary text-white hover:brightness-110 cursor-pointer"
              >
                Test
              </button>
            </div>
            <button
              type="button"
              onClick={() => setAutoSpeak((v) => !v)}
              className={`flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border cursor-pointer transition ${
                autoSpeak
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-warm-100 border-warm-200 text-warm-600"
              }`}
            >
              {autoSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              {autoSpeak ? "Voice On" : "Muted"}
            </button>
            <button
              type="button"
              onClick={() => setShowTools((v) => !v)}
              className="text-xs font-medium px-3 py-1.5 rounded-full border border-warm-200 bg-white hover:bg-warm-100 cursor-pointer"
            >
              {showTools ? "Hide JSON" : "Show JSON"}
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border border-warm-200 bg-white hover:bg-warm-100 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          </div>
        </header>

        {/* Main 2-Column Workspace (locked to viewport height — zero page jump!) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 flex-1 min-h-0">
          {/* LEFT: Conversation + Hands-Free Voice Dock (8 cols) */}
          <div className="lg:col-span-8 min-w-0 bg-white border border-warm-200 rounded-3xl flex flex-col h-[70vh] lg:h-full min-h-0 shadow-sm overflow-hidden">
            {activeFilter && (
              <div className="shrink-0 px-5 py-1.5 bg-orange-50 border-b border-orange-200 text-xs text-orange-900 font-medium flex items-center justify-between">
                <span>
                  Live Menu Filter: <span className="font-mono font-bold">{activeFilter}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveFilter(null)}
                  className="text-[11px] underline opacity-75 hover:opacity-100 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Chat Transcript (independent inner scroll) */}
            <div ref={chatScrollRef} className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              {messages.length === 0 && (
                <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12 space-y-3">
                  <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-orange-100 to-rose-100 flex items-center justify-center text-primary">
                    <Mic className="w-7 h-7" strokeWidth={2} />
                  </div>
                  <h2 className="text-base font-bold text-warm-900">
                    One tap to chat hands-free
                  </h2>
                  <p className="text-sm text-warm-500 max-w-md">
                    Tap <span className="font-semibold text-primary">Start Live Voice</span> once — speak naturally in Hindi or Hinglish, pause when done, and the assistant replies and listens again automatically.
                  </p>
                </div>
              )}

              {(isChatHistoryEnabled() ? messages : messages.filter((m) => m.role === "assistant").slice(-1)).map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed shadow-xs ${
                      m.role === "user"
                        ? "bg-primary text-white rounded-br-md"
                        : m.role === "system"
                          ? "bg-amber-50 border border-amber-200 text-amber-900 text-xs"
                          : "bg-warm-100 text-warm-900 rounded-bl-md border border-warm-200/70"
                    }`}
                  >
                    {m.text}
                  </div>
                  {m.latencies && (
                    <div className="text-[11px] text-warm-400 mt-1 px-1 flex flex-wrap items-center gap-1.5">
                      {m.latencies.vadStopMs ? <span>VAD {m.latencies.vadStopMs}ms ·</span> : null}
                      {m.latencies.sttMs !== undefined ? <span>STT {m.latencies.sttMs}ms ·</span> : null}
                      <span>Chat {m.latencies.chatMs ?? 0}ms</span>
                      {m.latencies.fastPathHit && (
                        <span className="px-1.5 py-px rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold tracking-wide">
                          FAST-PATH
                        </span>
                      )}
                      {m.latencies.ttsFirstAudioMs !== undefined && (
                        <span>
                          · TTS 1st {m.latencies.ttsFirstAudioMs}ms
                          {m.latencies.ttsTotalMs !== undefined &&
                          m.latencies.ttsTotalMs !== m.latencies.ttsFirstAudioMs
                            ? ` (all ${m.latencies.ttsTotalMs}ms)`
                            : ""}
                        </span>
                      )}
                      {m.latencies.ttsCacheHit && (
                        <span className="px-1.5 py-px rounded bg-sky-100 text-sky-800 text-[9px] font-bold tracking-wide">
                          CACHE HIT
                        </span>
                      )}
                      {m.latencies.totalPerceivedMs !== undefined && (
                        <span className="font-semibold text-warm-600">
                          · Perceived {m.latencies.totalPerceivedMs}ms
                        </span>
                      )}
                    </div>
                  )}
                  {showTools && m.toolCalls && m.toolCalls.length > 0 && (
                    <pre className="mt-1.5 max-w-[92%] overflow-x-auto text-[11px] bg-warm-900 text-emerald-300 rounded-xl px-3.5 py-2.5 shadow-xs">
                      {JSON.stringify(m.toolCalls, null, 2)}
                    </pre>
                  )}
                </div>
              ))}
            </div>

            {errorMsg && (
              <div className="px-5 py-2 bg-red-50 border-t border-red-200 text-xs text-red-700 font-medium">
                {errorMsg}
              </div>
            )}

            {/* Quick Chips */}
            {customizationQueue.length > 0 && (
              <div className="px-3 py-2 border-t border-warm-100 bg-orange-50/30">
                <MascotCustomizationDock
                  className="w-full"
                  queue={customizationQueue}
                  disabled={isBusy}
                  onDismiss={() => setCustomizationQueue([])}
                  onSelectVariant={(queueItemId, variantId) => {
                    setCustomizationQueue((prev) =>
                      prev.map((card) => {
                        if (card.queueItemId !== queueItemId) return card;
                        const v = card.availableVariants.find((x) => x.id === variantId);
                        if (!v) return card;
                        const addOnSum = card.selectedAddOns.reduce((s, a) => s + a.lineTotal, 0);
                        const unitPrice = v.fullPrice + addOnSum;
                        return {
                          ...card,
                          selectedVariantId: v.id,
                          selectedVariantName: v.name,
                          needsVariant: false,
                          authoritativeUnitPrice: unitPrice,
                          authoritativeLineTotal: unitPrice * card.itemQuantity,
                        };
                      })
                    );
                  }}
                  onChangeAddOnQty={(queueItemId, addOnId, nextQty) => {
                    setCustomizationQueue((prev) =>
                      prev.map((card) => {
                        if (card.queueItemId !== queueItemId) return card;
                        const meta = card.availableAddOnsForCurrentVariant.find((a) => a.addOnId === addOnId);
                        if (!meta) return card;
                        const others = card.selectedAddOns.filter((a) => a.addOnId !== addOnId);
                        const nextAddOns =
                          nextQty > 0
                            ? [
                                ...others,
                                {
                                  addOnId,
                                  name: meta.name,
                                  quantity: nextQty,
                                  unitPrice: meta.unitPrice,
                                  lineTotal: meta.unitPrice * nextQty,
                                },
                              ]
                            : others;
                        const varPrice =
                          card.availableVariants.find((v) => v.id === card.selectedVariantId)?.fullPrice ??
                          card.authoritativeUnitPrice;
                        const addOnSum = nextAddOns.reduce((s, a) => s + a.lineTotal, 0);
                        const unitPrice = varPrice + addOnSum;
                        return {
                          ...card,
                          selectedAddOns: nextAddOns,
                          needsAddOnCheck: false,
                          authoritativeUnitPrice: unitPrice,
                          authoritativeLineTotal: unitPrice * card.itemQuantity,
                        };
                      })
                    );
                  }}
                  onConfirmCard={(queueItemId) => {
                    const card = customizationQueue.find((c) => c.queueItemId === queueItemId);
                    if (!card || card.needsVariant) return;
                    const nextQueue = customizationQueue.map((c) =>
                      c.queueItemId === queueItemId ? { ...c, status: "completed" as const } : c
                    );
                    setCustomizationQueue(nextQueue);
                    const aoText = card.selectedAddOns.length > 0
                      ? card.selectedAddOns.map((a) => `${a.quantity >= 2 ? `double ` : ""}${a.name}`).join(" and ")
                      : "no add-ons";
                    void runChatTurn(
                      `${card.selectedVariantName ?? ""} ${card.itemName} with ${aoText}, done`,
                      undefined,
                      { inputSource: "chip" }
                    );
                  }}
                />
              </div>
            )}

            <div className="px-5 py-2.5 flex gap-2 overflow-x-auto border-t border-warm-100 bg-warm-50/40">
              {quickChips.map((chip) => (
                <button
                  key={chip.id}
                  disabled={isBusy || isDetectingLocation}
                  onClick={() =>
                    void runChatTurn(chip.value, undefined, { inputSource: "chip" })
                  }
                  className="shrink-0 text-xs font-medium px-3.5 py-1.5 rounded-full bg-white hover:bg-orange-50 hover:border-orange-300 border border-warm-200 disabled:opacity-50 transition cursor-pointer shadow-xs"
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {/* Voice + Text Dock */}
            <div className="p-4 border-t border-warm-100 bg-white space-y-2.5">
              <div className="flex items-center gap-3">
                {/* ChatGPT-style One-Tap Live Voice Button */}
                <button
                  type="button"
                  onClick={isLiveVoiceOn ? stopLiveVoice : () => void startLiveVoice()}
                  aria-label={isLiveVoiceOn ? "Stop live voice chat" : "Start live voice chat"}
                  className={`relative shrink-0 h-14 px-5 rounded-full flex items-center gap-2.5 text-white font-semibold text-sm shadow-lg transition-all cursor-pointer ${
                    isLiveVoiceOn
                      ? "bg-gradient-to-r from-emerald-500 to-teal-600 ring-4 ring-emerald-200 scale-[1.02]"
                      : "bg-gradient-to-r from-primary to-orange-500 hover:brightness-105 hover:scale-[1.02]"
                  }`}
                >
                  {isLiveVoiceOn && (
                    <span
                      className={`absolute -inset-1 rounded-full bg-emerald-400/25 pointer-events-none ${
                        isUserSpeaking ? "animate-ping" : "animate-pulse"
                      }`}
                    />
                  )}
                  {isLiveVoiceOn ? (
                    <>
                      <MicOff className="w-5 h-5 relative" />
                      <span className="relative hidden sm:inline">End Voice</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-5 h-5" />
                      <span className="hidden sm:inline">Live Voice</span>
                    </>
                  )}
                </button>

                {/* Text Input */}
                <form
                  className="flex-1 flex gap-2 min-w-0"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!textInput.trim() || isBusy) return;
                    const val = textInput;
                    setTextInput("");
                    void runChatTurn(val);
                  }}
                >
                  <input
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    placeholder="Type in Hindi / Hinglish (or use Live Voice)..."
                    disabled={isBusy}
                    className="flex-1 min-w-0 px-4 py-3.5 rounded-2xl bg-warm-100 border border-warm-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                  <button
                    type="submit"
                    disabled={isBusy || !textInput.trim()}
                    className="px-4 py-3.5 rounded-2xl bg-warm-900 text-white hover:bg-warm-800 disabled:opacity-40 cursor-pointer transition"
                    aria-label="Send message"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-warm-500 px-1">
                <span className="flex items-center gap-1.5 font-medium">
                  {isLiveVoiceOn && (
                    <Radio className="w-3.5 h-3.5 text-emerald-500 animate-pulse" />
                  )}
                  {statusLabel}
                </span>
                <label className="flex items-center gap-1.5 text-[11px] text-warm-500 whitespace-nowrap">
                  Pause
                  <input
                    type="range"
                    min={800}
                    max={1800}
                    step={100}
                    value={vadSilenceMs}
                    onChange={(e) => setVadSilenceMs(Number(e.target.value))}
                    className="w-16 accent-primary cursor-pointer"
                  />
                  <span className="font-mono text-warm-700 w-10 text-right">
                    {(vadSilenceMs / 1000).toFixed(1)}s
                  </span>
                </label>
                <audio
                  ref={audioRef}
                  onEnded={() => {
                    if (!liveVoiceRef.current) {
                      setMood((prev) => (prev === "speaking" ? "idle" : prev));
                    }
                  }}
                  className="h-6 max-w-[230px]"
                  controls
                />
              </div>
            </div>
          </div>

          {/* RIGHT: Compact Mood Top + Order Summary + Session State (4 cols, fits in view!) */}
          <div className="lg:col-span-4 h-full min-h-0 overflow-y-auto space-y-3 pr-0.5 min-w-0">
            {/* COMPACT PROMINENT MOOD CARD (right at top!) */}
            <div className="bg-white border border-warm-200 rounded-2xl p-3.5 shadow-sm space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider font-bold text-warm-400">
                  Mascot Mood
                </span>
                <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200 text-orange-800">
                  {machineState}
                </span>
              </div>

              <div className="flex items-center gap-3.5">
                {/* Animated Mood Orb */}
                <div className="relative shrink-0">
                  <div
                    className={`w-16 h-16 rounded-full bg-gradient-to-br ${moodVisual.gradient} ring-4 ${moodVisual.ring} shadow-md flex items-center justify-center transition-all duration-300 ${
                      mood === "listening" && isUserSpeaking
                        ? "scale-110"
                        : mood === "speaking" || mood === "thinking"
                          ? "scale-105 animate-pulse"
                          : "scale-100"
                    }`}
                  >
                    <moodVisual.Icon
                      className="w-8 h-8 text-white drop-shadow-sm"
                      strokeWidth={2}
                      aria-label={moodVisual.label}
                    />
                  </div>
                  {isLiveVoiceOn && (
                    <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 px-1.5 py-px rounded-full bg-emerald-600 text-white text-[9px] font-bold tracking-wide shadow">
                      LIVE
                    </span>
                  )}
                </div>

                <div className="min-w-0 flex-1 text-left">
                  <div className="text-lg font-extrabold leading-tight text-warm-900 truncate">
                    {moodVisual.label}
                  </div>
                  <span
                    className={`inline-block mt-0.5 text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border ${moodVisual.badgeBg}`}
                  >
                    mood: {mood}
                  </span>
                  <p className="text-[11px] text-warm-500 mt-1 line-clamp-2 leading-snug">
                    {moodVisual.subtitle}
                  </p>
                </div>
              </div>

              {/* Compact Live Audio Visualizer */}
              <div className="flex items-end justify-center gap-1 h-5 w-full">
                {Array.from({ length: VISUALIZER_BAR_COUNT }, (_, i) => {
                  const wave = Math.sin((i / VISUALIZER_BAR_COUNT) * Math.PI);
                  const heightPct =
                    mood === "listening" && isLiveVoiceOn
                      ? Math.max(20, Math.min(100, (audioLevel * 120 + 18) * (0.55 + wave * 0.6)))
                      : mood === "speaking"
                        ? 30 + ((i * 17) % 65)
                        : mood === "thinking"
                          ? 25 + ((i * 11) % 35)
                          : 20;
                  return (
                    <span
                      key={i}
                      style={{ height: `${heightPct}%` }}
                      className={`w-1.5 rounded-full transition-all duration-100 ${moodVisual.barColor} ${
                        mood === "speaking" || mood === "thinking" ? "animate-pulse" : ""
                      }`}
                    />
                  );
                })}
              </div>

              {/* Live Voice Barge-In & Reply Length Dev Tuning Meter */}
              <div className="grid grid-cols-3 gap-1.5 pt-1 text-[10px] font-mono">
                <div className="rounded-lg bg-warm-50 border border-warm-200 px-2 py-1">
                  <div className="text-warm-400">micRms</div>
                  <div className="font-bold text-warm-900">{voiceTelemetry.micRms.toFixed(3)}</div>
                </div>
                <div className="rounded-lg bg-warm-50 border border-warm-200 px-2 py-1">
                  <div className="text-warm-400">noiseFloor</div>
                  <div className="font-bold text-warm-900">{voiceTelemetry.noiseFloor.toFixed(3)}</div>
                </div>
                <div className="rounded-lg bg-warm-50 border border-warm-200 px-2 py-1">
                  <div className="text-warm-400">bargeThr</div>
                  <div className="font-bold text-warm-900">{voiceTelemetry.bargeInThreshold.toFixed(3)}</div>
                </div>
                <div className="rounded-lg bg-warm-50 border border-warm-200 px-2 py-1 col-span-2 truncate">
                  <div className="text-warm-400">phase</div>
                  <div className="font-bold text-warm-900 truncate">
                    {voiceTelemetry.voicePhase === "speaking"
                      ? "speaking (barge-in armed)"
                      : voiceTelemetry.voicePhase}
                  </div>
                </div>
                <div className="rounded-lg bg-warm-50 border border-warm-200 px-2 py-1">
                  <div className="text-warm-400">cut / len</div>
                  <div className="font-bold text-warm-900">
                    {voiceTelemetry.lastBargeInCutMs !== null ? `${voiceTelemetry.lastBargeInCutMs}ms` : "—"} / {voiceTelemetry.replyCharCount}c
                  </div>
                </div>
              </div>
            </div>

            {/* Order Summary / Simulated Cart (right below Mood!) */}
            <div className="bg-white border border-warm-200 rounded-2xl p-3.5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-bold text-sm flex items-center gap-1.5">
                  <ShoppingCart className="w-4 h-4 text-primary" /> Simulated Cart
                </h2>
                <span className="text-xs text-warm-500 font-medium">
                  {cart.reduce((s, i) => s + i.quantity, 0)} items
                </span>
              </div>

              {cart.length === 0 ? (
                <p className="text-xs text-warm-400 py-1">Cart is empty.</p>
              ) : (
                <div className="space-y-2">
                  {cart.map((item) => (
                    <div
                      key={item.cartItemId}
                      className="flex items-start justify-between gap-2 text-xs border-b border-warm-100 pb-2"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-warm-900">
                          {item.quantity}× {item.name}
                          {item.variantName ? ` (${item.variantName})` : ""}
                        </div>
                        {item.addOns.length > 0 && (
                          <div className="text-warm-500">
                            + {item.addOns
                              .map((a) => {
                                const q = Math.max(1, a.quantity || 1);
                                const line = Math.round(a.price * q * 100) / 100;
                                if (q === 2) return `Double ${a.name} ×2 (₹${line})`;
                                if (q > 2) return `${a.name} ×${q} (₹${line})`;
                                return `${a.name} (₹${line})`;
                              })
                              .join(", ")}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-bold">₹{item.totalPrice}</span>
                        <button
                          onClick={() =>
                            setCart((prev) =>
                              prev.filter((i) => i.cartItemId !== item.cartItemId)
                            )
                          }
                          className="text-warm-400 hover:text-red-600 cursor-pointer"
                          aria-label="Remove item"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  <div className="pt-1 space-y-1 text-xs">
                    <div className="flex justify-between text-warm-500">
                      <span>Subtotal</span>
                      <span>₹{subtotal}</span>
                    </div>
                    <div className="flex justify-between text-warm-500">
                      <span>GST (5%)</span>
                      <span>₹{gst}</span>
                    </div>
                    <div className="flex justify-between font-bold text-sm pt-1 border-t border-warm-200">
                      <span>Total</span>
                      <span>₹{grandTotal}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Session State (Clean, Zero Clipping) */}
            <div className="bg-white border border-warm-200 rounded-2xl p-4 shadow-sm space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-sm">Session State</h2>
                <button
                  type="button"
                  onClick={() =>
                    openCustomerDetailsModal(
                      orderType === "DELIVERY"
                        ? ["name", "phone", "address", "gps"]
                        : ["name", "phone"]
                    )
                  }
                  className="flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                >
                  <Pencil className="w-3 h-3" /> Quick Popup
                </button>
              </div>

              <div className="space-y-1.5 bg-warm-50 border border-warm-100 rounded-xl p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-warm-500">Order Type</span>
                  <span className="font-semibold text-warm-900">{orderType ?? "Not set"}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-warm-500">
                    {orderType === "DELIVERY"
                      ? "Payment (on Delivery)"
                      : orderType === "DINE_IN" || orderType === "PICKUP"
                        ? "Payment (at Counter)"
                        : "Payment"}
                  </span>
                  <span className="font-semibold text-warm-900">
                    {paymentMethod ?? "Not chosen yet"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-warm-500">Summary Seen</span>
                  <span
                    className={`font-semibold flex items-center gap-1 ${
                      hasSeenSummary ? "text-emerald-700" : "text-warm-600"
                    }`}
                  >
                    {hasSeenSummary && <CheckCircle2 className="w-3.5 h-3.5" />}
                    {hasSeenSummary ? "Yes" : "No"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2">
                <div>
                  <label className="block text-warm-500 mb-0.5">Name (optional)</label>
                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Enter your name..."
                    className="w-full px-3 py-1.5 rounded-lg bg-warm-100 border border-warm-200"
                  />
                </div>
                <div>
                  <label className="block text-warm-500 mb-0.5">Phone</label>
                  <input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="10-digit mobile"
                    className="w-full px-3 py-1.5 rounded-lg bg-warm-100 border border-warm-200"
                  />
                </div>
                <div>
                  <label className="block text-warm-500 mb-0.5">Delivery Address</label>
                  <input
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    placeholder="House / street / sector"
                    className="w-full px-3 py-1.5 rounded-lg bg-warm-100 border border-warm-200"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => void detectUserLocation()}
                  disabled={isDetectingLocation}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-primary/10 text-primary border border-primary/20 hover:bg-primary/15 font-semibold disabled:opacity-50 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  {isDetectingLocation
                    ? "Detecting GPS..."
                    : hasDeliveryGps
                      ? "Re-detect GPS Location"
                      : "Detect My Location"}
                </button>
                {gpsCoords && (
                  <div className="text-[11px] text-emerald-700 font-mono break-words">
                    {gpsCoords.lat.toFixed(5)}, {gpsCoords.lng.toFixed(5)}
                    {deliveryFeeInfo ?? ""}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Customer Details Pop-up Modal (Voice OR Typing!) */}
      {isCustomerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              stopModalMic();
              setIsCustomerModalOpen(false);
            }
          }}
        >
          <div className="w-full max-w-md bg-white rounded-3xl border border-warm-200 shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-primary to-orange-500 text-white flex items-center justify-center shrink-0">
                  <Phone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-warm-900">
                    Enter Your Details
                  </h3>
                  <p className="text-xs text-warm-500">
                    Type it or tap the mic to speak — super fast!
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopModalMic();
                  setIsCustomerModalOpen(false);
                }}
                aria-label="Close modal"
                className="p-1.5 rounded-full hover:bg-warm-100 text-warm-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Order Type Pills */}
            <div className="grid grid-cols-3 gap-1.5 bg-warm-100 p-1 rounded-xl">
              {(["DINE_IN", "PICKUP", "DELIVERY"] as MascotOrderType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setModalOrderType(t);
                    setModalError(null);
                  }}
                  className={`py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    modalOrderType === t
                      ? "bg-white text-primary shadow-xs"
                      : "text-warm-600 hover:text-warm-900"
                  }`}
                >
                  {t === "DINE_IN" ? "Dine-In" : t === "PICKUP" ? "Pickup" : "Delivery"}
                </button>
              ))}
            </div>

            {/* Name Input + Mic */}
            <div className="space-y-1">
              <label className="flex items-center gap-1 text-xs font-semibold text-warm-700">
                <User className="w-3.5 h-3.5 text-warm-400" />
                Name <span className="text-warm-400 font-normal">(optional)</span>
              </label>
              <div className="flex gap-2">
                <input
                  value={modalName}
                  onChange={(e) => setModalName(e.target.value)}
                  placeholder="Enter your name..."
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-warm-100 border border-warm-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <button
                  type="button"
                  onClick={() => void toggleModalMic("name")}
                  aria-label="Speak your name"
                  className={`px-3.5 rounded-xl border flex items-center gap-1 text-xs font-semibold cursor-pointer transition ${
                    modalRecordingField === "name"
                      ? "bg-red-500 border-red-500 text-white animate-pulse"
                      : "bg-white border-warm-200 text-warm-700 hover:bg-orange-50"
                  }`}
                >
                  {modalRecordingField === "name" ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Phone Input + Mic + Live Validation */}
            <div className="space-y-1">
              <label className="flex items-center justify-between text-xs font-semibold text-warm-700">
                <span className="flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5 text-warm-400" />
                  Mobile Number{" "}
                  <span className="text-warm-400 font-normal">
                    ({modalOrderType === "DINE_IN" ? "optional" : "10 digits"})
                  </span>
                </span>
                {modalPhone.trim() && (() => {
                  const liveCheck = normalizeHindiPhoneNumber(modalPhone);
                  return liveCheck.isValid ? (
                    <span className="text-emerald-600 font-semibold">10 digits ✓</span>
                  ) : (
                    <span className="text-red-600 font-medium">
                      {liveCheck.digitCount ?? 0}/10
                    </span>
                  );
                })()}
              </label>
              <div className="flex gap-2">
                <input
                  ref={modalPhoneInputRef}
                  type="tel"
                  inputMode="numeric"
                  value={modalPhone}
                  onChange={(e) => {
                    setModalPhone(e.target.value);
                    setModalError(null);
                  }}
                  placeholder="e.g. 9876543210 or tap mic"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-warm-100 border border-warm-200 text-sm font-mono tracking-wide focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                <button
                  type="button"
                  onClick={() => void toggleModalMic("phone")}
                  aria-label="Speak your phone number"
                  className={`px-3.5 rounded-xl border flex items-center gap-1 text-xs font-semibold cursor-pointer transition ${
                    modalRecordingField === "phone"
                      ? "bg-red-500 border-red-500 text-white animate-pulse"
                      : "bg-primary/10 border-primary/25 text-primary hover:bg-primary/15"
                  }`}
                >
                  {modalRecordingField === "phone" ? (
                    <>
                      <MicOff className="w-4 h-4" /> Stop
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" /> Speak
                    </>
                  )}
                </button>
              </div>
              {modalRecordingField === "phone" && (
                <p className="text-[11px] text-primary font-medium">
                  Listening... say your 10-digit number in Hindi or English!
                </p>
              )}
            </div>

            {/* Delivery Address + GPS (only for Delivery or when GPS requested) */}
            {(modalOrderType === "DELIVERY" ||
              modalFields.includes("address") ||
              modalFields.includes("gps")) && (
              <div className="space-y-1.5">
                <label className="flex items-center gap-1 text-xs font-semibold text-warm-700">
                  <MapPin className="w-3.5 h-3.5 text-warm-400" />
                  Delivery Address & GPS
                </label>
                <div className="flex gap-2">
                  <input
                    value={modalAddress}
                    onChange={(e) => setModalAddress(e.target.value)}
                    placeholder="House / street / sector"
                    className="flex-1 px-3.5 py-2 rounded-xl bg-warm-100 border border-warm-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                  <button
                    type="button"
                    onClick={() => void toggleModalMic("address")}
                    aria-label="Speak your address"
                    className={`px-3.5 rounded-xl border flex items-center gap-1 text-xs font-semibold cursor-pointer transition ${
                      modalRecordingField === "address"
                        ? "bg-red-500 border-red-500 text-white animate-pulse"
                        : "bg-white border-warm-200 text-warm-700 hover:bg-orange-50"
                    }`}
                  >
                    {modalRecordingField === "address" ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await detectUserLocation();
                    if (res.address) setModalAddress(res.address);
                  }}
                  disabled={isDetectingLocation}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  {isDetectingLocation
                    ? "Detecting GPS..."
                    : hasDeliveryGps
                      ? "GPS Location Ready ✓ (Re-detect)"
                      : "Detect My GPS Location"}
                </button>
              </div>
            )}

            {modalError && (
              <div className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                {modalError}
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  stopModalMic();
                  setIsCustomerModalOpen(false);
                }}
                className="px-4 py-2.5 rounded-xl border border-warm-200 text-xs font-semibold text-warm-700 hover:bg-warm-100 cursor-pointer"
              >
                Skip
              </button>
              <button
                type="button"
                onClick={() => void handleModalSubmit()}
                disabled={isBusy}
                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-primary to-orange-500 text-white text-sm font-bold shadow-md hover:brightness-105 disabled:opacity-50 cursor-pointer"
              >
                Save & Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
