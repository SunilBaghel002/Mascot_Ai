"use client";

import { motion, AnimatePresence } from "framer-motion";
import type { Message } from "@/lib/mascot-bridge/useMascotStore";
import { RotateCcw, X, ChevronDown, ChevronUp } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { MascotMood, MascotQuickChip } from "@/types/mascot";
import type { MascotViseme } from "@/lib/mascot-ui/textVisemeSync";
import { MASCOT_MOOD_MAP } from "@/lib/mascot-ui/moodMeta";
import MascotStage from "./MascotStage";
import MascotCaptions from "./MascotCaptions";
import MascotQuickChips from "./MascotQuickChips";
import MascotMicControls from "./MascotMicControls";

interface MascotOverlayProps {
  history?: Message[];
  onReset?: () => void;
  isOpen: boolean;
  onClose: () => void;
  mood: MascotMood;
  mouthOpen: number;
  viseme?: MascotViseme;
  jawScale?: number;
  isMicActive: boolean;
  isRecording: boolean;
  isUserSpeaking?: boolean;
  isSpeaking?: boolean;
  isBusy?: boolean;
  isMuted?: boolean;
  userTranscript?: string;
  mascotReply: string;
  quickChips?: MascotQuickChip[];
  expandedContent?: ReactNode;
  useFallbackSvg?: boolean;
  onToggleRecord: () => void;
  onToggleMute?: () => void;
  onSelectChip: (chip: MascotQuickChip) => void;
  onSubmitText?: (text: string) => void;
}

export default function MascotOverlay({
  history,
  onReset,
  isOpen,
  onClose,
  mood,
  mouthOpen,
  viseme,
  jawScale,
  isMicActive,
  isRecording,
  isUserSpeaking = false,
  isSpeaking = false,
  isBusy = false,
  isMuted = false,
  userTranscript,
  mascotReply,
  quickChips = [],
  expandedContent,
  useFallbackSvg = false,
  onToggleRecord,
  onToggleMute,
  onSelectChip,
  onSubmitText,
}: MascotOverlayProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const moodMeta = MASCOT_MOOD_MAP[mood];
  const showExpanded = isExpanded || Boolean(expandedContent);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          key="mascot-overlay"
          role="dialog"
          aria-label="Hello Pizza Cafe AI Mascot"
          initial={{ y: 40, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 40, opacity: 0 }}
          transition={{ type: "spring", damping: 28, stiffness: 320 }}
          className={`fixed z-[90] flex flex-col overflow-hidden bg-white/95 backdrop-blur-xl border border-warm-200/80 shadow-2xl
            bottom-0 left-0 right-0 rounded-t-[2rem]
            md:bottom-6 md:right-6 md:left-auto md:w-[380px] md:rounded-[2rem]
            ${showExpanded ? "max-h-[78vh] md:max-h-[84vh]" : "max-h-[46vh] md:max-h-[70vh]"}`}
        >
          {/* Header — matched to dark pizza-cafe hero & red brand accent */}
          <div className="flex items-center justify-between px-4 py-3 bg-warm-900 text-white border-b-2 border-primary shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="relative w-9 h-9 rounded-full bg-[#fbf7f0] border-2 border-primary/80 overflow-hidden shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/mascot/bunny-avatar.webp"
                  alt="Hello Pizza AI Host"
                  className="w-full h-full object-cover object-top scale-110"
                />
                <span
                  className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-warm-900 ${
                    mood === "error_offline" ? "bg-warning" : "bg-success"
                  }`}
                />
              </div>
              <div>
                <p className="text-sm font-extrabold text-white leading-none">
                  Hello Pizza AI Host
                </p>
                <p className="text-[10px] font-semibold text-warm-300 mt-0.5">
                  {moodMeta.hindiStatus} • Live Ordering
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label={isExpanded ? "Compact mascot drawer" : "Expand mascot drawer"}
                onClick={() => setIsExpanded((v) => !v)}
                className="md:hidden w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                {showExpanded ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronUp className="w-4 h-4" />
                )}
              </button>
              {onReset && (
                <button
                  type="button"
                  aria-label="New conversation"
                  disabled={isBusy}
                  onClick={onReset}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors disabled:opacity-45"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                aria-label="Close mascot assistant"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
            <MascotStage
              mood={mood}
              mouthOpen={mouthOpen}
              viseme={viseme}
              jawScale={jawScale}
              isMicActive={isMicActive}
              useFallbackSvg={useFallbackSvg}
              className={
                expandedContent
                  ? "!w-full !h-28 md:!h-36 shrink-0"
                  : "!w-full !h-36 md:!h-56 shrink-0"
              }
            />

            <MascotCaptions
              history={history}
              isBusy={isBusy}
              userTranscript={userTranscript}
              mascotReply={mascotReply}
            />

            {expandedContent}
          </div>

          {/* Sticky Footer Controls */}
          <div className="px-4 pt-2 pb-[calc(0.9rem+var(--safe-area-bottom))] bg-white border-t border-warm-100 space-y-2 shrink-0">
            <MascotQuickChips
              chips={quickChips}
              onSelect={onSelectChip}
              disabled={isBusy}
            />
            <MascotMicControls
              isRecording={isRecording}
              isUserSpeaking={isUserSpeaking}
              isSpeaking={isSpeaking}
              isBusy={isBusy}
              isMuted={isMuted}
              onToggleRecord={onToggleRecord}
              onToggleMute={onToggleMute}
              onSubmitText={onSubmitText}
            />
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
