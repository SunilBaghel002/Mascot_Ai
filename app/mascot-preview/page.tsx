"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Mic, Play, Square, Upload, Sparkles, Volume2, VolumeX, Maximize2, X } from "lucide-react";
import {
  MASCOT_MOOD_INDEX,
  type MascotCartItemSnapshot,
  type MascotMood,
  type MascotOrderType,
  type MascotQuickChip,
} from "@/types/mascot";
import { MASCOT_MOOD_LIST, MASCOT_MOOD_MAP } from "@/lib/mascot-ui/moodMeta";
import { useAudioLipSync } from "@/lib/mascot-ui/useAudioLipSync";
import type { MascotViseme } from "@/lib/mascot-ui/textVisemeSync";
import type { BunnyFacing } from "@/components/mascot/BunnyMascotCanvas";
import MascotStage from "@/components/mascot/MascotStage";
import TalkToMascotButton from "@/components/mascot/TalkToMascotButton";
import MascotOverlay from "@/components/mascot/MascotOverlay";
import MascotSummaryCard from "@/components/mascot/MascotSummaryCard";
import MascotCustomerForm from "@/components/mascot/MascotCustomerForm";

const SAMPLE_CART: MascotCartItemSnapshot[] = [
  {
    cartItemId: "demo-1",
    menuItemId: "pizza-farmhouse",
    name: "Farmhouse Supreme Pizza",
    variantId: "med",
    variantName: "Medium",
    addOns: [{ id: "cheese", name: "Extra Cheese", price: 45, quantity: 1 }],
    quantity: 1,
    unitPrice: 349,
    totalPrice: 394,
  },
  {
    cartItemId: "demo-2",
    menuItemId: "cold-coffee",
    name: "Classic Cold Coffee",
    addOns: [],
    quantity: 1,
    unitPrice: 129,
    totalPrice: 129,
  },
];

const SAMPLE_CHIPS: MascotQuickChip[] = [
  { id: "pizza", label: "🍕 Pizza", value: "Pizza dikhao" },
  { id: "burger", label: "🍔 Burger", value: "Burger dikhao" },
  { id: "cheese", label: "🧀 Extra Cheese", value: "Extra cheese daal do" },
  { id: "checkout", label: "✅ Checkout", value: "Checkout kar do" },
];

export default function MascotPreviewPage() {
  const [mood, setMood] = useState<MascotMood>("idle");
  const [facing, setFacing] = useState<BunnyFacing>("right");
  const [activeMascot, setActiveMascot] = useState<"bunny" | "pizzobot">("bunny");
  const [isMicActive, setIsMicActive] = useState(false);
  const [useFallbackSvg, setUseFallbackSvg] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [fullScreenOpen, setFullScreenOpen] = useState(false);
  const [showSummaryPreview, setShowSummaryPreview] = useState(false);
  const [userTranscript, setUserTranscript] = useState("मुझे मीडियम पिज़्ज़ा दिखाओ");
  const [orderType, setOrderType] = useState<MascotOrderType>("DINE_IN");
  const [customerName, setCustomerName] = useState("Rahul");
  const [customerPhone, setCustomerPhone] = useState("9876543210");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [speakingLabel, setSpeakingLabel] = useState<string | null>(null);
  const [lipSyncText, setLipSyncText] = useState<string>(MASCOT_MOOD_MAP.idle.sampleCaption);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const {
    mouthOpen,
    setMouthOpen,
    viseme,
    setViseme,
    jawScale,
    isPlaying,
    unlockAudioContext,
    attachAudioElement,
    startTextLipSync,
    stopLipSync,
  } = useAudioLipSync();

  const activeRiveSrc =
    activeMascot === "bunny" ? "/mascot/hello-pizza-bunny.riv" : "/mascot/hello-pizza-mascot.riv";
  const moodMeta = MASCOT_MOOD_MAP[mood];

  const stopAudioOnly = () => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    stopLipSync();
    setSpeakingLabel(null);
  };

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      stopLipSync();
    };
  }, [stopLipSync]);

  const playAudioUrl = async (url: string, label: string, speechText?: string) => {
    if (isMuted) return;
    const el = audioRef.current;
    if (!el) return;
    try {
      stopAudioOnly();
      await unlockAudioContext();
      el.src = url;
      el.currentTime = 0;
      setSpeakingLabel(label);
      await el.play();
      await attachAudioElement(el, speechText);
    } catch {
      setSpeakingLabel(null);
      stopLipSync();
    }
  };

  const playMoodSample = (targetMood: MascotMood) => {
    const meta = MASCOT_MOOD_MAP[targetMood];
    void playAudioUrl(meta.sampleAudioUrl, meta.label, meta.sampleCaption);
  };

  const selectMood = (nextMood: MascotMood, shouldSpeak = autoSpeak) => {
    setMood(nextMood);
    setLipSyncText(MASCOT_MOOD_MAP[nextMood].sampleCaption);
    if (shouldSpeak && !isMuted) {
      playMoodSample(nextMood);
    } else if (isPlaying) {
      stopAudioOnly();
    }
  };

  const handleSimulateSpeech = () => {
    playMoodSample(mood);
  };

  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    const nextUrl = URL.createObjectURL(file);
    setAudioUrl(nextUrl);
  };

  const handlePlayUploadedAudio = async () => {
    if (!audioUrl) return;
    setMood("speaking");
    await playAudioUrl(audioUrl, "Uploaded Audio", lipSyncText);
  };

  const handleStopAudio = () => {
    stopAudioOnly();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape" && fullScreenOpen) {
        setFullScreenOpen(false);
        return;
      }
      const idx = MASCOT_MOOD_LIST.findIndex((m) => m.mood === mood);
      if (e.key === "ArrowRight") {
        const next = MASCOT_MOOD_LIST[(idx + 1) % MASCOT_MOOD_LIST.length];
        selectMood(next.mood);
      } else if (e.key === "ArrowLeft") {
        const prev = MASCOT_MOOD_LIST[(idx - 1 + MASCOT_MOOD_LIST.length) % MASCOT_MOOD_LIST.length];
        selectMood(prev.mood);
      } else if (e.key >= "0" && e.key <= "8") {
        const byNum = MASCOT_MOOD_LIST[Number(e.key)];
        if (byNum) selectMood(byNum.mood);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <div className="min-h-screen bg-warm-50 pb-36">
      {/* Top Dev Header */}
      <div className="sticky top-0 z-40 bg-white/85 backdrop-blur-md border-b border-warm-200 px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="p-2 rounded-xl bg-warm-100 hover:bg-warm-200 text-warm-700 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-base font-extrabold text-warm-900">
                Hello Pizza Mascot — Full-Size QA &amp; Preview Harness
              </h1>
              <p className="text-[11px] font-medium text-warm-500">
                Full-height HD stage · Use keys <code className="font-bold text-warm-700">0–8</code> or{" "}
                <code className="font-bold text-warm-700">← / →</code> to switch all 9 moods ·{" "}
                <code className="text-primary font-bold">
                  {activeMascot === "bunny" ? "Instant WebP GPU Rig (197 KB · 0ms splash)" : activeRiveSrc}
                </code>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setOverlayOpen(true)}
            className="px-4 py-2 rounded-xl bg-primary text-white text-xs font-extrabold hover:bg-[#cc1530] transition-colors cursor-pointer"
          >
            Test Floating Overlay
          </button>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Full-Height Live Mascot Stage (sticky so all 9 moods stay full-size while switching!) */}
        <div className="lg:col-span-6 lg:sticky lg:top-[76px] space-y-3">
          <div className="bg-white rounded-3xl border border-warm-200 p-4 shadow-sm text-center space-y-3">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-full bg-warm-100 border border-warm-200">
                <button
                  type="button"
                  onClick={() => setActiveMascot("bunny")}
                  className={`px-3 py-1 rounded-full text-[11px] font-extrabold cursor-pointer transition-colors ${
                    activeMascot === "bunny"
                      ? "bg-primary text-white shadow-sm"
                      : "text-warm-700 hover:text-warm-900"
                  }`}
                >
                  Bunny (9/9 Moods)
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMascot("pizzobot")}
                  className={`px-3 py-1 rounded-full text-[11px] font-extrabold cursor-pointer transition-colors ${
                    activeMascot === "pizzobot"
                      ? "bg-primary text-white shadow-sm"
                      : "text-warm-700 hover:text-warm-900"
                  }`}
                >
                  Pizzo Bot (v1)
                </button>
              </div>

              <div className="inline-flex items-center gap-1 p-1 rounded-full bg-warm-100 border border-warm-200">
                {(
                  [
                    { id: "right", label: "Left (→)" },
                    { id: "front", label: "Center" },
                    { id: "left", label: "Right (←)" },
                  ] as Array<{ id: BunnyFacing; label: string }>
                ).map((z) => (
                  <button
                    key={z.id}
                    type="button"
                    onClick={() => setFacing(z.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold cursor-pointer transition-colors ${
                      facing === z.id
                        ? "bg-warm-900 text-white shadow-sm"
                        : "text-warm-700 hover:text-warm-900"
                    }`}
                  >
                    {z.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/8 text-primary text-[11px] font-extrabold">
                <Sparkles className="w-3.5 h-3.5" />
                mood={MASCOT_MOOD_INDEX[mood]} ({mood})
              </div>

              <button
                type="button"
                onClick={() => setFullScreenOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-warm-900 hover:bg-black text-white text-[11px] font-extrabold cursor-pointer transition-colors"
              >
                <Maximize2 className="w-3 h-3" />
                Full-Screen View
              </button>
            </div>

            <div className="w-full max-w-[440px] h-[min(78vh,760px)] min-h-[460px] mx-auto flex items-center justify-center rounded-2xl bg-white border border-warm-100">
              <MascotStage
                mood={mood}
                mouthOpen={mouthOpen}
                viseme={viseme}
                jawScale={jawScale}
                facing={facing}
                enableTurnaround
                isMicActive={isMicActive}
                useFallbackSvg={useFallbackSvg}
                riveSrc={activeRiveSrc}
                className="!w-full !h-full"
              />
            </div>

            {/* Direct 9-mood quick strip right beneath the full-size mascot */}
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {MASCOT_MOOD_LIST.map((item) => {
                const active = mood === item.mood;
                return (
                  <button
                    key={item.mood}
                    type="button"
                    onClick={() => selectMood(item.mood)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border transition-all cursor-pointer ${
                      active
                        ? "bg-primary text-white border-primary shadow-sm"
                        : "bg-warm-50 text-warm-700 border-warm-200 hover:border-primary/40"
                    }`}
                  >
                    #{MASCOT_MOOD_INDEX[item.mood]} {item.label}
                  </button>
                );
              })}
            </div>

            <div className="space-y-0.5">
              <p className="text-sm font-extrabold text-warm-900">
                {moodMeta.label} — {moodMeta.hindiStatus}
              </p>
              <p className="text-xs text-warm-500">{moodMeta.description}</p>
            </div>
          </div>
        </div>

        {/* Right: Controls */}
        <div className="lg:col-span-6 space-y-5">
          <div className="bg-white rounded-2xl border border-warm-200 p-4 text-left space-y-2 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-warm-400">
                Sample Hindi Reply
              </p>
              <button
                type="button"
                onClick={isPlaying ? handleStopAudio : () => playMoodSample(mood)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary text-white text-[10px] font-extrabold hover:bg-[#cc1530] transition-colors cursor-pointer"
              >
                {isPlaying ? <Square className="w-2.5 h-2.5" /> : <Volume2 className="w-3 h-3" />}
                {isPlaying && speakingLabel ? `Stop (${speakingLabel})` : "Listen in Hindi"}
              </button>
            </div>
            <p className="text-sm font-semibold text-warm-900 leading-snug">
              {moodMeta.sampleCaption}
            </p>
          </div>

          {/* Renderer toggle */}
          <div className="bg-white rounded-2xl border border-warm-200 p-4 flex items-center justify-between gap-3 text-xs shadow-sm">
            <div>
              <p className="font-bold text-warm-900">Force SVG Fallback</p>
              <p className="text-warm-500">
                Leave OFF to auto-load Rive `.riv` from `public/mascot/`.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setUseFallbackSvg((v) => !v)}
              className={`px-3 py-1.5 rounded-xl font-extrabold border cursor-pointer transition-colors ${
                useFallbackSvg
                  ? "bg-warm-900 text-white border-warm-900"
                  : "bg-warm-100 text-warm-700 border-warm-200"
              }`}
            >
              {useFallbackSvg ? "SVG ON" : "AUTO"}
            </button>
          </div>
          {/* 9 Mood Buttons */}
          <div className="bg-white rounded-3xl border border-warm-200 p-5 shadow-sm space-y-3">
            <h2 className="text-sm font-extrabold text-warm-900">
              1. Test All 9 Locked Mascot Moods
            </h2>
            <div className="grid grid-cols-3 gap-2">
              {MASCOT_MOOD_LIST.map((item) => {
                const active = mood === item.mood;
                return (
                  <button
                    key={item.mood}
                    type="button"
                    onClick={() => selectMood(item.mood)}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                      active
                        ? "bg-primary text-white border-primary shadow-md"
                        : "bg-warm-50 text-warm-800 border-warm-200 hover:border-primary/40"
                    }`}
                  >
                    <span
                      className={`text-[10px] font-mono font-bold block ${
                        active ? "text-white/80" : "text-warm-400"
                      }`}
                    >
                      #{MASCOT_MOOD_INDEX[item.mood]} {item.mood}
                    </span>
                    <span className="text-xs font-extrabold">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lip-sync controls */}
          <div className="bg-white rounded-3xl border border-warm-200 p-5 shadow-sm space-y-4">
            <h2 className="text-sm font-extrabold text-warm-900">
              2. Text &amp; Audio Lip-Sync (`viseme`: <span className="text-primary">{viseme}</span> · `mouthOpen`: {mouthOpen})
            </h2>

            <div className="space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={lipSyncText}
                  onChange={(e) => setLipSyncText(e.target.value)}
                  placeholder="Type Hindi, Hinglish, or English text to test lip-sync…"
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-warm-50 border border-warm-200 text-xs font-semibold text-warm-900 focus:outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (isPlaying) {
                      stopAudioOnly();
                    } else {
                      startTextLipSync(lipSyncText);
                    }
                  }}
                  className="px-3.5 py-2 rounded-xl bg-primary hover:bg-[#cc1530] text-white text-xs font-extrabold whitespace-nowrap cursor-pointer"
                >
                  {isPlaying ? "Stop" : "Sync Text"}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "rest", label: "Rest" },
                    { id: "closed", label: "M / B / P" },
                    { id: "ee", label: "EE / I / S" },
                    { id: "aa", label: "AA / H" },
                    { id: "oo", label: "OO / U" },
                    { id: "fv", label: "F / V" },
                  ] as Array<{ id: MascotViseme; label: string }>
                ).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      stopAudioOnly();
                      setViseme(v.id);
                    }}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
                      viseme === v.id
                        ? "bg-primary text-white border-primary"
                        : "bg-warm-50 text-warm-700 border-warm-200 hover:border-primary/40"
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="range"
              min={0}
              max={100}
              value={mouthOpen}
              onChange={(e) => {
                const next = Number(e.target.value);
                setMouthOpen(next);
                setViseme(
                  next <= 4 ? "rest" : next < 18 ? "closed" : next < 42 ? "fv" : next < 66 ? "ee" : next < 84 ? "oo" : "aa"
                );
              }}
              aria-label="mouthOpen slider"
              className="w-full accent-primary cursor-pointer"
            />

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={isPlaying ? handleStopAudio : handleSimulateSpeech}
                className="px-4 py-2.5 rounded-xl bg-warm-900 text-white text-xs font-extrabold flex items-center gap-1.5 hover:bg-black cursor-pointer"
              >
                {isPlaying ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {isPlaying ? "Stop" : "Play Hindi Voice"}
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !autoSpeak;
                  setAutoSpeak(next);
                  if (!next) stopAudioOnly();
                }}
                className={`px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border cursor-pointer ${
                  autoSpeak
                    ? "bg-success/10 text-success border-success/30"
                    : "bg-warm-100 text-warm-600 border-warm-200"
                }`}
              >
                {autoSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                {autoSpeak ? "Auto-Speak: ON" : "Auto-Speak: OFF"}
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !isMicActive;
                  setIsMicActive(next);
                  setMood(next ? "listening" : "idle");
                }}
                className={`px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border cursor-pointer ${
                  isMicActive
                    ? "bg-primary text-white border-primary"
                    : "bg-warm-100 text-warm-800 border-warm-200"
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
                {isMicActive ? "Mic Active: ON" : "Mic Active: OFF"}
              </button>

              <label className="px-4 py-2.5 rounded-xl bg-warm-100 hover:bg-warm-200 text-warm-800 border border-warm-200 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Upload MP3/WAV
                <input
                  type="file"
                  accept="audio/*"
                  onChange={handleAudioUpload}
                  className="hidden"
                />
              </label>

              {audioUrl && (
                <button
                  type="button"
                  onClick={handlePlayUploadedAudio}
                  className="px-4 py-2.5 rounded-xl bg-success text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  Play Uploaded Audio
                </button>
              )}
            </div>

            <audio ref={audioRef} onEnded={handleStopAudio} className="hidden" />
          </div>

          {/* Summary & Customer Form Preview */}
          <div className="bg-white rounded-3xl border border-warm-200 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-warm-900">
                3. Summary &amp; Customer Form Preview
              </h2>
              <button
                type="button"
                onClick={() => setShowSummaryPreview((v) => !v)}
                className="text-xs font-extrabold text-primary hover:underline cursor-pointer"
              >
                {showSummaryPreview ? "Hide inside Overlay" : "Show inside Overlay"}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <MascotCustomerForm
                orderType={orderType}
                name={customerName}
                phone={customerPhone}
                deliveryAddress={deliveryAddress}
                onOrderTypeChange={setOrderType}
                onNameChange={setCustomerName}
                onPhoneChange={setCustomerPhone}
                onAddressChange={setDeliveryAddress}
                onDetectLocation={() => setDeliveryAddress("Main Market, Ballabhgarh (mock GPS)")}
              />
              <MascotSummaryCard
                items={SAMPLE_CART}
                orderType={orderType}
                deliveryFee={orderType === "DELIVERY" ? 30 : 0}
                isDryRun
                onConfirmOrder={() => {
                  setMood("order_confirmed");
                  setOverlayOpen(true);
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Live Full-Screen Sharpness QA Modal with direct 9-mood switcher */}
      {fullScreenOpen && (
        <div
          role="dialog"
          aria-label="Full-screen mascot sharpness check"
          className="fixed inset-0 z-[100] bg-white/97 backdrop-blur-md flex flex-col items-center justify-between p-4 gap-2"
        >
          <div className="w-full max-w-4xl flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/8 text-primary text-xs font-extrabold">
              <Sparkles className="w-3.5 h-3.5" />
              #{MASCOT_MOOD_INDEX[mood]} {moodMeta.label} — {moodMeta.hindiStatus}
            </div>
            <button
              type="button"
              onClick={() => setFullScreenOpen(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-warm-900 hover:bg-black text-white text-xs font-extrabold cursor-pointer"
            >
              <X className="w-4 h-4" />
              Close
            </button>
          </div>

          <div className="w-[min(92vw,440px)] flex-1 min-h-0 max-h-[82vh]">
            <MascotStage
              mood={mood}
              mouthOpen={mouthOpen}
              viseme={viseme}
              jawScale={jawScale}
              facing={facing}
              enableTurnaround
              isMicActive={isMicActive}
              useFallbackSvg={useFallbackSvg}
              riveSrc={activeRiveSrc}
              className="!w-full !h-full"
            />
          </div>

          <div className="w-full max-w-4xl flex flex-col items-center gap-1.5">
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {MASCOT_MOOD_LIST.map((item) => {
                const active = mood === item.mood;
                return (
                  <button
                    key={item.mood}
                    type="button"
                    onClick={() => selectMood(item.mood)}
                    className={`px-3 py-1.5 rounded-full text-xs font-extrabold border transition-all cursor-pointer ${
                      active
                        ? "bg-primary text-white border-primary shadow-sm"
                        : "bg-warm-50 text-warm-800 border-warm-200 hover:border-primary/40"
                    }`}
                  >
                    #{MASCOT_MOOD_INDEX[item.mood]} {item.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] font-semibold text-warm-500">
              HD Retina DPR · Press <code className="font-bold">0–8</code> or{" "}
              <code className="font-bold">← / →</code> to switch moods · <code className="font-bold">Esc</code> to close
            </p>
          </div>
        </div>
      )}

      <TalkToMascotButton
        hasCartItems={false}
        isOpen={overlayOpen}
        onClick={() => {
          setOverlayOpen(true);
          selectMood("greeting", true);
        }}
      />

      <MascotOverlay
        isOpen={overlayOpen}
        onClose={() => {
          setOverlayOpen(false);
          stopAudioOnly();
        }}
        mood={mood}
        mouthOpen={mouthOpen}
        viseme={viseme}
        jawScale={jawScale}
        isMicActive={isMicActive}
        isRecording={isMicActive}
        isMuted={isMuted}
        userTranscript={userTranscript}
        mascotReply={moodMeta.sampleCaption}
        quickChips={SAMPLE_CHIPS}
        useFallbackSvg={useFallbackSvg}
        expandedContent={
          showSummaryPreview ? (
            <div className="space-y-3">
              <MascotCustomerForm
                orderType={orderType}
                name={customerName}
                phone={customerPhone}
                deliveryAddress={deliveryAddress}
                onOrderTypeChange={setOrderType}
                onNameChange={setCustomerName}
                onPhoneChange={setCustomerPhone}
                onAddressChange={setDeliveryAddress}
              />
              <MascotSummaryCard
                items={SAMPLE_CART}
                orderType={orderType}
                isDryRun
                onConfirmOrder={() => selectMood("order_confirmed", true)}
              />
            </div>
          ) : undefined
        }
        onToggleRecord={() => {
          const next = !isMicActive;
          setIsMicActive(next);
          if (next) {
            selectMood("listening", false);
          } else {
            selectMood("speaking", true);
          }
        }}
        onToggleMute={() => {
          const next = !isMuted;
          setIsMuted(next);
          if (next) stopAudioOnly();
        }}
        onSelectChip={(chip) => {
          setUserTranscript(chip.value);
          if (chip.id === "checkout") {
            setShowSummaryPreview(true);
            selectMood("speaking", true);
          } else {
            selectMood("happy_cart", true);
          }
        }}
        onSubmitText={(text) => {
          setUserTranscript(text);
          selectMood("speaking", true);
        }}
      />
    </div>
  );
}
