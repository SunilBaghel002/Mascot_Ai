"use client";

import { motion, AnimatePresence } from "framer-motion";
import { RotateCcw, X, ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MascotMood, MascotQuickChip } from "@/types/mascot";
import type { MascotViseme } from "@/lib/mascot-ui/textVisemeSync";
import { MASCOT_MOOD_MAP } from "@/lib/mascot-ui/moodMeta";
import { isChatHistoryEnabled } from "@/lib/mascot/uiConfig";
import type { BunnyFacing } from "./BunnyMascotCanvas";
import MascotStage from "./MascotStage";
import MascotCaptions from "./MascotCaptions";
import MascotQuickChips from "./MascotQuickChips";
import MascotMicControls from "./MascotMicControls";
import MascotChatHistory, { type MascotChatMessageItem } from "./MascotChatHistory";

interface MascotOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  onReset?: () => void;
  mood: MascotMood;
  mouthOpen: number;
  viseme?: MascotViseme;
  jawScale?: number;
  facing?: BunnyFacing;
  isMicActive: boolean;
  isRecording: boolean;
  isUserSpeaking?: boolean;
  isSpeaking?: boolean;
  isBusy?: boolean;
  isMuted?: boolean;
  userTranscript?: string;
  mascotReply: string;
  chatMessages?: MascotChatMessageItem[];
  onResetChat?: () => void;
  quickChips?: MascotQuickChip[];
  expandedContent?: ReactNode;
  useFallbackSvg?: boolean;
  onToggleRecord: () => void;
  onToggleMute?: () => void;
  onSelectChip: (chip: MascotQuickChip) => void;
  onSubmitText?: (text: string) => void;
  onInputFocusChange?: (focused: boolean) => void;
}

export default function MascotOverlay({
  isOpen,
  onClose,
  onReset,
  mood,
  mouthOpen,
  viseme,
  jawScale,
  facing = "front",
  isMicActive,
  isRecording,
  isUserSpeaking = false,
  isSpeaking = false,
  isBusy = false,
  isMuted = false,
  userTranscript,
  mascotReply,
  chatMessages,
  onResetChat,
  quickChips = [],
  expandedContent,
  useFallbackSvg = false,
  onToggleRecord,
  onToggleMute,
  onSelectChip,
  onSubmitText,
  onInputFocusChange,
}: MascotOverlayProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [hasShownBargeHint, setHasShownBargeHint] = useState(false);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const moodMeta = MASCOT_MOOD_MAP[mood];
  const showExpanded = isExpanded || Boolean(expandedContent);
  const handleReset = onReset ?? onResetChat;

  useEffect(() => {
    if (isSpeaking && !hasShownBargeHint) {
      const t = window.setTimeout(() => setHasShownBargeHint(true), 4500);
      return () => window.clearTimeout(t);
    }
  }, [isSpeaking, hasShownBargeHint]);

  useEffect(() => {
    const body = bodyScrollRef.current;
    if (!body) return;
    if ((chatMessages?.length ?? 0) > 1 || isBusy || Boolean(expandedContent)) {
      body.scrollTop = body.scrollHeight;
    } else {
      body.scrollTop = 0;
    }
  }, [chatMessages, mascotReply, isBusy, expandedContent]);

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
            ${showExpanded ? "max-h-[78vh] md:max-h-[84vh]" : "max-h-[46vh] md:max-h-[72vh]"}`}
        >
          {/* Header — dark pizza-cafe hero & red brand accent */}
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
              {handleReset && (
                <button
                  type="button"
                  aria-label="New conversation"
                  title="New conversation"
                  disabled={isBusy}
                  onClick={handleReset}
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
          <div ref={bodyScrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
            <MascotStage
              mood={mood}
              mouthOpen={mouthOpen}
              viseme={viseme}
              jawScale={jawScale}
              facing={facing}
              isMicActive={isMicActive}
              useFallbackSvg={useFallbackSvg}
              className={
                expandedContent
                  ? "!w-full !h-28 md:!h-36 shrink-0"
                  : "!w-full !h-36 md:!h-52 shrink-0"
              }
            />

            {isBusy && (
              <div
                role="status"
                className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 border border-primary/20 px-3 py-1 text-[11px] font-bold text-primary"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.2s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.1s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" />
                <span className="ml-1">Samajh rahi hoon...</span>
              </div>
            )}

            {isSpeaking && !hasShownBargeHint && (
              <p className="text-center text-[10px] font-semibold text-warm-500">
                Bol kar beech me rok sakte hain
              </p>
            )}

            {isChatHistoryEnabled() && chatMessages && chatMessages.length > 0 && handleReset ? (
              <MascotChatHistory
                embedded
                messages={chatMessages}
                onResetChat={handleReset}
              />
            ) : (
              <MascotCaptions
                userTranscript={userTranscript}
                mascotReply={mascotReply}
              />
            )}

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
              onInputFocusChange={onInputFocusChange}
            />
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
