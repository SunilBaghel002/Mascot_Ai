"use client";

import { useState } from "react";
import { Mic, Square, Volume2, VolumeX, Keyboard, Send } from "lucide-react";
import { motion } from "framer-motion";

interface MascotMicControlsProps {
  isRecording: boolean;
  isUserSpeaking?: boolean;
  isSpeaking?: boolean;
  isBusy?: boolean;
  isMuted?: boolean;
  defaultShowTextInput?: boolean;
  placeholder?: string;
  idleButtonLabel?: string;
  onToggleRecord: () => void;
  onToggleMute?: () => void;
  onSubmitText?: (text: string) => void;
  onInputFocusChange?: (focused: boolean) => void;
}

export default function MascotMicControls({
  isRecording,
  isUserSpeaking = false,
  isSpeaking = false,
  isBusy = false,
  isMuted = false,
  defaultShowTextInput = false,
  placeholder = "टाइप करें — जैसे: Pizza dikhao...",
  idleButtonLabel = "Start Live Voice • बोलिए",
  onToggleRecord,
  onToggleMute,
  onSubmitText,
  onInputFocusChange,
}: MascotMicControlsProps) {
  const [showTextInput, setShowTextInput] = useState(defaultShowTextInput);
  const [draft, setDraft] = useState("");

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed || !onSubmitText) return;
    onSubmitText(trimmed);
    setDraft("");
  };

  return (
    <div className="space-y-2.5">
      {showTextInput && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={() => onInputFocusChange?.(true)}
            onBlur={() => onInputFocusChange?.(false)}
            placeholder={placeholder}
            className="flex-1 px-3.5 py-2.5 rounded-xl bg-warm-100 border border-warm-200 text-sm font-medium text-warm-900 placeholder:text-warm-400 focus:outline-none focus:ring-2 focus:ring-primary/25 focus:bg-white"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Send message"
            className="w-10 h-10 rounded-xl bg-warm-900 text-white flex items-center justify-center hover:bg-black transition-colors cursor-pointer disabled:opacity-40"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      )}

      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setShowTextInput((v) => !v)}
          aria-label={showTextInput ? "Hide keyboard input" : "Type instead of speaking"}
          className={`w-11 h-11 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
            showTextInput
              ? "bg-warm-900 text-white border-warm-900"
              : "bg-warm-100 text-warm-600 border-warm-200 hover:bg-warm-200"
          }`}
        >
          <Keyboard className="w-4 h-4" />
        </button>

        <motion.button
          type="button"
          disabled={isBusy && !isRecording}
          onClick={onToggleRecord}
          aria-label={isRecording ? "End live voice mode" : "Start live voice conversation in Hindi"}
          whileTap={{ scale: 0.94 }}
          className={`relative flex-1 h-[52px] rounded-2xl font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer disabled:opacity-50 ${
            isRecording
              ? isUserSpeaking
                ? "bg-primary text-white ring-4 ring-primary/35"
                : "bg-warm-900 text-white ring-4 ring-success/35"
              : "bg-primary text-white hover:bg-[#cc1530]"
          }`}
        >
          {isRecording ? (
            <>
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  isUserSpeaking
                    ? "bg-white animate-ping"
                    : isSpeaking || isBusy
                      ? "bg-warning animate-pulse"
                      : "bg-success animate-pulse"
                }`}
              />
              <span>
                {isUserSpeaking
                  ? "Listening… pause to send"
                  : isSpeaking
                    ? "Speaking… tap to end"
                    : isBusy
                      ? "Thinking… tap to end"
                      : "Live Voice ON • बोलिए"}
              </span>
              <Square className="w-3.5 h-3.5 fill-white/80 ml-0.5 shrink-0" />
            </>
          ) : (
            <>
              <Mic className="w-4 h-4" />
              <span>{isBusy ? "सुन / सोच रहा हूँ..." : idleButtonLabel}</span>
            </>
          )}
        </motion.button>

        <button
          type="button"
          onClick={onToggleMute}
          aria-label={isMuted ? "Unmute mascot voice" : "Mute mascot voice"}
          className={`w-11 h-11 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
            isMuted
              ? "bg-warning/15 text-warning border-warning/30"
              : "bg-warm-100 text-warm-600 border-warm-200 hover:bg-warm-200"
          }`}
        >
          {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}
