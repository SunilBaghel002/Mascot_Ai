"use client";

import { motion, AnimatePresence } from "framer-motion";
import { X, ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MascotMood, MascotQuickChip } from "@/types/mascot";
import { MASCOT_MOOD_MAP } from "@/lib/mascot-ui/moodMeta";
import MascotStage from "./MascotStage";
import MascotCaptions from "./MascotCaptions";
import MascotQuickChips from "./MascotQuickChips";
import MascotMicControls from "./MascotMicControls";
import MascotChatHistory, { type MascotChatMessageItem } from "./MascotChatHistory";
import { isChatHistoryEnabled } from "@/lib/mascot/uiConfig";

interface MascotOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  mood: MascotMood;
  mouthOpen: number;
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
}

export default function MascotOverlay({
  isOpen,
  onClose,
  mood,
  mouthOpen,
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
}: MascotOverlayProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [hasShownBargeHint, setHasShownBargeHint] = useState(false);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const moodMeta = MASCOT_MOOD_MAP[mood];
  const showExpanded = isExpanded || Boolean(expandedContent);

  useEffect(() => {
    if (isSpeaking && !hasShownBargeHint) {
      const t = window.setTimeout(() => setHasShownBargeHint(true), 4500);
      return () => window.clearTimeout(t);
    }
  }, [isSpeaking, hasShownBargeHint]);

  useEffect(() => {
    if (!bodyScrollRef.current) return;
    bodyScrollRef.current.scrollTop = bodyScrollRef.current.scrollHeight;
  }, [chatMessages, mascotReply, expandedContent]);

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
          className={`fixed z-[70] flex flex-col overflow-hidden bg-white/95 backdrop-blur-xl border border-warm-200/80 shadow-2xl
            bottom-0 left-0 right-0 rounded-t-[2rem]
            md:bottom-6 md:right-6 md:left-auto md:w-[380px] md:rounded-[2rem]
            ${showExpanded ? "max-h-[78vh] md:max-h-[84vh]" : "max-h-[46vh] md:max-h-[70vh]"}`}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-warm-100 shrink-0">
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  mood === "error_offline" ? "bg-warning" : "bg-success animate-pulse"
                }`}
              />
              <div>
                <p className="text-sm font-extrabold text-warm-900 leading-none">
                  Pizzo Bot
                </p>
                <p className="text-[10px] font-bold text-warm-500 mt-0.5">
                  {moodMeta.hindiStatus} • Hello Pizza AI
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              {onResetChat && chatMessages && chatMessages.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear conversation"
                  title="New conversation"
                  onClick={onResetChat}
                  className="w-8 h-8 rounded-full bg-warm-100 hover:bg-warm-200 text-warm-600 flex items-center justify-center cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                aria-label={isExpanded ? "Compact mascot drawer" : "Expand mascot drawer"}
                onClick={() => setIsExpanded((v) => !v)}
                className="md:hidden w-8 h-8 rounded-full bg-warm-100 hover:bg-warm-200 text-warm-600 flex items-center justify-center cursor-pointer"
              >
                {showExpanded ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronUp className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                aria-label="Close mascot assistant"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-warm-100 hover:bg-warm-200 text-warm-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div ref={bodyScrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
            <div
              className={`rounded-3xl transition-all duration-300 ${
                isUserSpeaking
                  ? "ring-2 ring-emerald-400/80 bg-emerald-50/40"
                  : mood === "happy_cart"
                    ? "ring-2 ring-emerald-400/60 bg-emerald-50/30"
                    : mood === "confused"
                      ? "ring-1 ring-amber-300/80"
                      : ""
              }`}
            >
              <MascotStage
                mood={mood}
                mouthOpen={mouthOpen}
                isMicActive={isMicActive}
                useFallbackSvg={useFallbackSvg}
                size={expandedContent || (isChatHistoryEnabled() && chatMessages && chatMessages.length > 0) ? "sm" : "md"}
              />
            </div>

            {isBusy && (
              <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-warm-500 py-0.5">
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

            {isChatHistoryEnabled() && chatMessages && chatMessages.length > 0 && onResetChat ? (
              <MascotChatHistory
                embedded
                messages={chatMessages}
                onResetChat={onResetChat}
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
            />
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
