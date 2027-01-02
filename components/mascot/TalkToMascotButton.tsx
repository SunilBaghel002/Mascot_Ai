"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Mic } from "lucide-react";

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
        aria-label="Talk to our Hello Pizza AI Host"
        whileHover={prefersReducedMotion ? undefined : { scale: 1.04, y: -2 }}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
        className="group relative flex items-center gap-2.5 sm:gap-3 pl-1.5 pr-4 py-1.5 sm:pl-2 sm:pr-5 sm:py-2 rounded-full bg-warm-900 text-white shadow-[0_14px_32px_-8px_rgba(28,25,23,0.55)] border border-primary/40 hover:bg-black hover:border-primary/70 transition-colors cursor-pointer whitespace-nowrap"
      >
        {!prefersReducedMotion && (
          <span className="absolute inset-0 rounded-full border-2 border-primary/50 animate-ping opacity-25 pointer-events-none" />
        )}
        <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#fbf7f0] flex items-center justify-center overflow-hidden shrink-0 border-2 border-primary">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/mascot/bunny-avatar.webp"
            alt="Hello Pizza AI Host"
            className="w-full h-full object-cover object-top scale-110"
          />
        </div>
        <div className="text-left leading-tight">
          <div className="flex items-center gap-1.5 text-[13px] sm:text-sm font-extrabold tracking-tight">
            <span>Talk to Our Mascot</span>
            <Mic className="w-3.5 h-3.5 text-primary shrink-0" />
          </div>
          <span className="block text-[10.5px] sm:text-[11px] font-medium text-warm-300">
            बोलकर ऑर्डर करें • AI Host
          </span>
        </div>
      </motion.button>
    </div>
  );
}
