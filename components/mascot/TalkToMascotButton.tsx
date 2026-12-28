"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Mic } from "lucide-react";
import PizzoBotSvg from "./PizzoBotSvg";

interface TalkToMascotButtonProps {
  onClick: () => void;
  hasCartItems?: boolean;
  isOpen?: boolean;
  hidden?: boolean;
}

export default function TalkToMascotButton({
  onClick,
  hasCartItems = false,
  isOpen = false,
  hidden = false,
}: TalkToMascotButtonProps) {
  const prefersReducedMotion = useReducedMotion();

  if (hidden || isOpen) return null;

  return (
    <div
      className={`fixed z-[85] transition-all duration-300 ${
        hasCartItems
          ? "bottom-24 left-1/2 -translate-x-1/2 md:translate-x-0 md:left-auto md:bottom-24 md:right-6"
          : "bottom-5 left-1/2 -translate-x-1/2 md:translate-x-0 md:left-auto md:bottom-6 md:right-6"
      }`}
    >
      <motion.button
        type="button"
        onClick={onClick}
        aria-label="Talk to our Pizzo Bot mascot"
        whileHover={prefersReducedMotion ? undefined : { scale: 1.04, y: -2 }}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
        className="group relative flex items-center gap-3 pl-2 pr-5 py-2 rounded-full bg-warm-900 text-white shadow-2xl border border-white/15 hover:bg-black transition-colors cursor-pointer"
      >
        {!prefersReducedMotion && (
          <span className="absolute inset-0 rounded-full border-2 border-primary/50 animate-ping opacity-25 pointer-events-none" />
        )}
        <div className="w-11 h-11 rounded-full bg-warm-50 flex items-center justify-center overflow-hidden shrink-0 border-2 border-primary">
          <PizzoBotSvg mood="idle" mouthOpen={12} isMicActive={false} className="w-12 h-12" />
        </div>
        <div className="text-left leading-tight">
          <div className="flex items-center gap-1.5 text-sm font-extrabold tracking-tight">
            <span>Talk to Our Mascot</span>
            <Mic className="w-3.5 h-3.5 text-primary" />
          </div>
          <span className="block text-[11px] font-medium text-warm-300">
            बोलकर ऑर्डर करें • Hindi AI
          </span>
        </div>
      </motion.button>
    </div>
  );
}
