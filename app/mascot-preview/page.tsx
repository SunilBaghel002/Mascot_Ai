"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Mic, Play, Square, Upload, Sparkles, Volume2, VolumeX } from "lucide-react";
import {
  MASCOT_MOOD_INDEX,
  type MascotCartItemSnapshot,
  type MascotMood,
  type MascotOrderType,
  type MascotQuickChip,
} from "@/types/mascot";
import { MASCOT_MOOD_LIST, MASCOT_MOOD_MAP } from "@/lib/mascot-ui/moodMeta";
import { useAudioLipSync } from "@/lib/mascot-ui/useAudioLipSync";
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
  const [mood, setMood] = useState<MascotMood>("greeting");
  const [isMicActive, setIsMicActive] = useState(false);
  const [useFallbackSvg, setUseFallbackSvg] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);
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
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const {
    mouthOpen,
    setMouthOpen,
    isPlaying,
    unlockAudioContext,
    attachAudioElement,
    stopLipSync,
  } = useAudioLipSync();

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

  const playAudioUrl = async (url: string, label: string) => {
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
      await attachAudioElement(el);
    } catch {
      setSpeakingLabel(null);
      stopLipSync();
    }
  };

  const playMoodSample = (targetMood: MascotMood) => {
    const meta = MASCOT_MOOD_MAP[targetMood];
    void playAudioUrl(meta.sampleAudioUrl, meta.label);
  };

  const selectMood = (nextMood: MascotMood, shouldSpeak = autoSpeak) => {
    setMood(nextMood);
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
    await playAudioUrl(audioUrl, "Uploaded Audio");
  };

  const handleStopAudio = () => {
    stopAudioOnly();
  };

  return (
    <div className="min-h-screen bg-warm-50 pb-36">
      {/* Top Dev Header */}
      <div className="sticky top-0 z-40 bg-white/85 backdrop-blur-md border-b border-warm-200 px-4 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="p-2 rounded-xl bg-warm-100 hover:bg-warm-200 text-warm-700 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-base font-extrabold text-warm-900">
                Pizzo Bot — Rive &amp; UI Preview Harness
              </h1>
              <p className="text-[11px] font-medium text-warm-500">
                Track B standalone playground · Auto-detects{" "}
                <code className="text-primary font-bold">/mascot/hello-pizza-mascot.riv</code>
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

      <div className="max-w-5xl mx-auto px-4 py-8 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Live Mascot Stage */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white rounded-3xl border border-warm-200 p-6 shadow-sm text-center space-y-4">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/8 text-primary text-[11px] font-extrabold">
              <Sparkles className="w-3.5 h-3.5" />
              mood={MASCOT_MOOD_INDEX[mood]} ({mood})
            </div>

            <MascotStage
              mood={mood}
              mouthOpen={mouthOpen}
              isMicActive={isMicActive}
              useFallbackSvg={useFallbackSvg}
              size="lg"
            />

            <div className="space-y-1">
              <p className="text-sm font-extrabold text-warm-900">
                {moodMeta.label} — {moodMeta.hindiStatus}
              </p>
              <p className="text-xs text-warm-500">{moodMeta.description}</p>
            </div>

            <div className="rounded-2xl bg-warm-50 border border-warm-200 p-3 text-left space-y-2">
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
          </div>

          {/* Renderer toggle */}
          <div className="bg-white rounded-2xl border border-warm-200 p-4 flex items-center justify-between gap-3 text-xs">
            <div>
              <p className="font-bold text-warm-900">Force SVG Fallback</p>
              <p className="text-warm-500">
                Leave OFF to auto-load Rive `.riv` once placed in `public/mascot/`.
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
        </div>

        {/* Right: Controls */}
        <div className="lg:col-span-7 space-y-5">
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
              2. Lip-Sync &amp; Mic Controls (`mouthOpen`: {mouthOpen})
            </h2>

            <input
              type="range"
              min={0}
              max={100}
              value={mouthOpen}
              onChange={(e) => setMouthOpen(Number(e.target.value))}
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

      {/* Live Floating Button + Overlay */}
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
