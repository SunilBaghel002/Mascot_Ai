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
  type LucideIcon,
} from "lucide-react";
import type {
  MascotCartItemSnapshot,
  MascotChatResponse,
  MascotHistoryTurn,
  MascotMood,
  MascotOrderType,
  MascotQuickChip,
  MascotToolCall,
} from "@/types/mascot";

interface LogMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  mood?: MascotMood;
  toolCalls?: MascotToolCall[];
  latencies?: { sttMs?: number; chatMs?: number; ttsMs?: number };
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

const VAD_SPEECH_THRESHOLD = 0.024;
const VAD_SILENCE_STOP_MS = 1250;
const VAD_MIN_SPEECH_MS = 380;
const VAD_MAX_UTTERANCE_MS = 18_000;
const VISUALIZER_BAR_COUNT = 12;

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
  const [machineState, setMachineState] = useState("GREETING");
  const [paymentMethod, setPaymentMethod] = useState<string | null>(null);

  const [textInput, setTextInput] = useState("");
  const [isLiveVoiceOn, setIsLiveVoiceOn] = useState(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [statusLabel, setStatusLabel] = useState("Ready — tap Live Voice once or type");
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [activeFilter, setActiveFilter] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showTools, setShowTools] = useState(true);

  // Refs for fresh state inside async VAD & audio callbacks
  const liveVoiceRef = useRef(false);
  const isBusyRef = useRef(false);
  const isSpeakingTtsRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const vadRafRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const speechStartedAtRef = useRef<number | null>(null);
  const lastVoiceAtRef = useRef<number>(0);
  const isRecordingUtteranceRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const gpsRequestInFlightRef = useRef(false);

  const stateSnapshotRef = useRef({
    sessionId: "dev-session-init",
    history: [] as MascotHistoryTurn[],
    cart: [] as MascotCartItemSnapshot[],
    customerName: "",
    customerPhone: "",
    deliveryAddress: "",
    hasDeliveryGps: false,
    orderType: undefined as MascotOrderType | undefined,
    hasSeenSummary: false,
    autoSpeak: true,
  });

  useEffect(() => {
    stateSnapshotRef.current = {
      sessionId,
      history,
      cart,
      customerName,
      customerPhone,
      deliveryAddress,
      hasDeliveryGps,
      orderType,
      hasSeenSummary,
      autoSpeak,
    };
  }, [
    sessionId,
    history,
    cart,
    customerName,
    customerPhone,
    deliveryAddress,
    hasDeliveryGps,
    orderType,
    hasSeenSummary,
    autoSpeak,
  ]);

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
      if (vadRafRef.current) cancelAnimationFrame(vadRafRef.current);
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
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

    if (vadRafRef.current) {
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
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    analyserRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
    }
    isSpeakingTtsRef.current = false;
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
              if (typeof feeData.distanceKm === "number" && typeof feeData.fee === "number") {
                feeNote = ` · ${feeData.distanceKm.toFixed(1)} km · ₹${feeData.fee} delivery fee`;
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
          case "setOrderType":
            setOrderType(tc.args.orderType);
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

  const playTtsAndWait = useCallback(async (text: string): Promise<number | undefined> => {
    if (!stateSnapshotRef.current.autoSpeak || !text.trim()) return undefined;
    const t0 = performance.now();
    const res = await fetch("/api/mascot/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `TTS failed (${res.status})`);
    }
    const blob = await res.blob();
    const ttsMs = Math.round(performance.now() - t0);
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    const url = URL.createObjectURL(blob);
    audioUrlRef.current = url;

    const audioEl = audioRef.current;
    if (!audioEl) return ttsMs;

    audioEl.src = url;
    isSpeakingTtsRef.current = true;
    setMood("speaking");
    setStatusLabel(
      liveVoiceRef.current
        ? "Speaking... I'll listen again automatically"
        : "Speaking..."
    );

    await new Promise<void>((resolvePlay) => {
      const done = () => {
        isSpeakingTtsRef.current = false;
        audioEl.removeEventListener("ended", done);
        audioEl.removeEventListener("error", done);
        resolvePlay();
      };
      audioEl.addEventListener("ended", done);
      audioEl.addEventListener("error", done);
      audioEl.play().catch(done);
    });

    return ttsMs;
  }, []);

  const runChatTurn = useCallback(
    async (transcript: string, sttMs?: number) => {
      const clean = transcript.trim();
      if (!clean) return;

      const snap = stateSnapshotRef.current;
      const isDetectLocationPhrase =
        /(detect\s*(my\s*)?location|share\s*(my\s*)?location|get\s*(my\s*)?location|meri\s+location|location\s+detect|लोकेशन\s+डिटेक्ट|मेरी\s+लोकेशन)/i.test(
          clean
        );
      let effectiveGps = snap.hasDeliveryGps;
      let effectiveAddress = snap.deliveryAddress.trim();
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
            history: snap.history.slice(-12),
            cartSnapshot: snap.cart,
            customerContext: {
              ...(snap.customerName.trim()
                ? { savedName: snap.customerName.trim(), name: snap.customerName.trim() }
                : {}),
              ...(snap.customerPhone.trim() ? { phone: snap.customerPhone.trim() } : {}),
              ...(effectiveAddress ? { deliveryAddress: effectiveAddress } : {}),
              ...(snap.orderType ? { orderType: snap.orderType } : {}),
              hasDeliveryGps: effectiveGps,
              currentPage: "/menu",
              hasSeenSummary: snap.hasSeenSummary,
            },
          }),
        });

        const serverState = chatRes.headers.get("x-mascot-state");
        const serverSeen = chatRes.headers.get("x-mascot-has-seen-summary");
        const serverPayment = chatRes.headers.get("x-mascot-payment-method");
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

        applyToolCallsLocally(chatData.toolCalls);
        setMood(chatData.mood);
        if (chatData.quickChips.length > 0) setQuickChips(chatData.quickChips);

        setHistory((prev) =>
          [
            ...prev,
            { role: "user" as const, text: clean },
            { role: "assistant" as const, text: chatData.displayText },
          ].slice(-12)
        );

        const msgId = `a-${Date.now()}`;
        setMessages((prev) => [
          ...prev,
          {
            id: msgId,
            role: "assistant",
            text: chatData.displayText,
            mood: chatData.mood,
            toolCalls: chatData.toolCalls,
            latencies: { sttMs, chatMs: chatData.latencyMs },
          },
        ]);

        try {
          const ttsMs = await playTtsAndWait(chatData.replyTextHindi);
          if (ttsMs !== undefined) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === msgId
                  ? { ...m, latencies: { sttMs, chatMs: chatData.latencyMs, ttsMs } }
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
    [applyToolCallsLocally, detectUserLocation, playTtsAndWait]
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

  const beginUtteranceRecording = useCallback(() => {
    const stream = streamRef.current;
    if (!stream || isRecordingUtteranceRef.current || !liveVoiceRef.current) return;

    chunksRef.current = [];
    const mimeType = pickRecorderMimeType();
    const recorder = mimeType
      ? new MediaRecorder(stream, { mimeType })
      : new MediaRecorder(stream);

    const startedAt = Date.now();
    speechStartedAtRef.current = startedAt;
    lastVoiceAtRef.current = startedAt;
    isRecordingUtteranceRef.current = true;
    setIsUserSpeaking(true);
    setStatusLabel("Listening... pause when you finish speaking");

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
    };

    recorder.onstop = () => {
      const durationMs = Date.now() - startedAt;
      isRecordingUtteranceRef.current = false;
      speechStartedAtRef.current = null;
      setIsUserSpeaking(false);

      if (!liveVoiceRef.current && chunksRef.current.length === 0) return;
      if (durationMs < VAD_MIN_SPEECH_MS) return;

      const actualType = recorder.mimeType || mimeType || "audio/webm";
      const blob = new Blob(chunksRef.current, { type: actualType });
      chunksRef.current = [];
      if (blob.size > 0 && liveVoiceRef.current) {
        void transcribeAndRespond(blob, durationMs, actualType);
      }
    };

    recorderRef.current = recorder;
    recorder.start();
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
        },
      });
      streamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);

      audioCtxRef.current = audioCtx;
      analyserRef.current = analyser;
      liveVoiceRef.current = true;
      setIsLiveVoiceOn(true);
      setMood("listening");
      setStatusLabel("Live Voice ON — just start speaking!");

      const dataArray = new Uint8Array(analyser.fftSize);

      const monitorLoop = () => {
        if (!liveVoiceRef.current || !analyserRef.current) return;

        analyserRef.current.getByteTimeDomainData(dataArray);
        let sumSq = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const normalized = (dataArray[i]! - 128) / 128;
          sumSq += normalized * normalized;
        }
        const rms = Math.sqrt(sumSq / dataArray.length);
        setAudioLevel(Math.min(1, rms * 8));

        const now = Date.now();
        // Only listen for new speech while NOT transcribing/thinking/playing TTS
        if (!isBusyRef.current && !isSpeakingTtsRef.current) {
          if (rms > VAD_SPEECH_THRESHOLD) {
            lastVoiceAtRef.current = now;
            if (!isRecordingUtteranceRef.current) {
              beginUtteranceRecording();
            }
          } else if (isRecordingUtteranceRef.current) {
            const silentFor = now - lastVoiceAtRef.current;
            const totalFor = now - (speechStartedAtRef.current ?? now);
            if (silentFor >= VAD_SILENCE_STOP_MS || totalFor >= VAD_MAX_UTTERANCE_MS) {
              if (recorderRef.current && recorderRef.current.state !== "inactive") {
                recorderRef.current.stop();
              }
            }
          }
        }

        vadRafRef.current = requestAnimationFrame(monitorLoop);
      };

      vadRafRef.current = requestAnimationFrame(monitorLoop);
    } catch {
      setErrorMsg("Microphone permission denied. Allow mic in browser settings and retry.");
      setMood("error_offline");
    }
  }, [beginUtteranceRecording]);

  const handleReset = () => {
    stopLiveVoice();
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
          <div className="lg:col-span-8 bg-white border border-warm-200 rounded-3xl flex flex-col h-[70vh] lg:h-full min-h-0 shadow-sm overflow-hidden">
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

              {messages.map((m) => (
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
                    <div className="text-[11px] text-warm-400 mt-1 px-1 flex items-center gap-1.5">
                      {m.latencies.sttMs !== undefined ? `STT ${m.latencies.sttMs}ms · ` : ""}
                      Chat {m.latencies.chatMs ?? 0}ms
                      {m.latencies.ttsMs !== undefined ? ` · TTS ${m.latencies.ttsMs}ms` : ""}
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
            <div className="px-5 py-2.5 flex gap-2 overflow-x-auto border-t border-warm-100 bg-warm-50/40">
              {quickChips.map((chip) => (
                <button
                  key={chip.id}
                  disabled={isBusy || isDetectingLocation}
                  onClick={() => void runChatTurn(chip.value)}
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
                            + {item.addOns.map((a) => `${a.name} (₹${a.price})`).join(", ")}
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
              <h2 className="font-bold text-sm">Session State</h2>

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
    </div>
  );
}
