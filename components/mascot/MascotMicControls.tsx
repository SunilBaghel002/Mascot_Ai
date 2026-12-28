"use client";

import { useState } from "react";
import { Mic, Square, Volume2, VolumeX, Keyboard, Send } from "lucide-react";
import { motion } from "framer-motion";

interface MascotMicControlsProps {
  isRecording: boolean;
  isBusy?: boolean;
  isMuted?: boolean;
  onToggleRecord: () => void;
  onToggleMute?: () => void;
  onSubmitText?: (text: string) => void;
}

export default function MascotMicControls({
  isRecording,
  isBusy = false,
  isMuted = false,
  onToggleRecord,
  onToggleMute,
  onSubmitText,
}: MascotMicControlsProps) {
  const [showTextInput, setShowTextInput] = useState(false);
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
            placeholder="टाइप करें — जैसे: Pizza dikhao..."
            className="flex-1 px-3.5 py-2.5 rounded-xl bg-warm-100 border border-warm-200 text-sm font-medium text-warm-900 placeholder:text-warm-400 focus:outline-none focus:ring-2 focus:ring-primary/25 focus:bg-white"
          />
          <button
            type="submit"
            disabled={!draft.trim() || isBusy}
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
          disabled={isBusy}
          onClick={onToggleRecord}
          aria-label={isRecording ? "Stop recording" : "Tap to speak in Hindi"}
          whileTap={{ scale: 0.94 }}
          className={`relative flex-1 h-[52px] rounded-2xl font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer disabled:opacity-50 ${
            isRecording
              ? "bg-warm-900 text-white ring-4 ring-primary/30"
              : "bg-primary text-white hover:bg-[#cc1530]"
          }`}
        >
          {isRecording ? (
            <>
              <Square className="w-4 h-4 fill-white" />
              <span>Stop • भेजें</span>
            </>
          ) : (
            <>
              <Mic className="w-4 h-4" />
              <span>{isBusy ? "सुन / सोच रहा हूँ..." : "Tap to Speak • बोलिए"}</span>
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
