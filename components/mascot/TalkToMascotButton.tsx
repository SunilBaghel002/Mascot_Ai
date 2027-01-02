"use client";

import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { Mic } from "lucide-react";

interface TalkToMascotButtonProps {
  href?: string;
  onClick?: () => void;
  hasCartItems?: boolean;
  isOpen?: boolean;
  hidden?: boolean;
}

export default function TalkToMascotButton({
  href,
  onClick,
  hasCartItems = false,
  isOpen = false,
  hidden = false,
}: TalkToMascotButtonProps) {
  const prefersReducedMotion = useReducedMotion();

  if (hidden || isOpen) return null;

  const pillContent = (
    <motion.span
      whileHover={prefersReducedMotion ? undefined : { y: -2, scale: 1.02 }}
      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
      className="group relative flex items-center gap-3 pl-1.5 pr-1.5 py-1.5 sm:pl-2 sm:pr-2 sm:py-1.5 rounded-full bg-white/95 backdrop-blur-md text-warm-900 border border-[#efd9dc] hover:border-primary/45 shadow-[0_14px_34px_-10px_rgba(28,25,23,0.18),0_4px_14px_-4px_rgba(227,24,55,0.16)] hover:shadow-[0_18px_38px_-10px_rgba(227,24,55,0.28)] transition-all whitespace-nowrap cursor-pointer"
    >
      {/* Bunny avatar with subtle live status dot */}
      <span className="relative w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#fff5f6] ring-2 ring-primary/15 flex items-center justify-center shrink-0">
        <span className="w-full h-full rounded-full overflow-hidden block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/mascot/bunny-avatar.webp"
            alt=""
            className="w-full h-full object-cover object-top scale-110"
          />
        </span>
        <span
          aria-hidden="true"
          className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white"
        />
      </span>

      {/* Label stack */}
      <span className="text-left leading-tight pr-0.5">
        <span className="block text-[13px] sm:text-[13.5px] font-extrabold tracking-tight text-warm-900 group-hover:text-primary transition-colors">
          Talk to AI Mascot
        </span>
        <span className="block text-[10.5px] sm:text-[11px] font-semibold text-warm-500 mt-0.5">
          बोलकर ऑर्डर करें
        </span>
      </span>

      {/* Brand-red circular mic CTA with subtle calm pulse ring */}
      <span className="relative flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-primary group-hover:bg-[#cc1530] text-white shadow-[0_6px_14px_-4px_rgba(227,24,55,0.55)] transition-colors shrink-0">
        {!prefersReducedMotion && (
          <span
            aria-hidden="true"
            className="absolute inset-0 rounded-full bg-primary/35 animate-ping opacity-35 pointer-events-none"
          />
        )}
        <Mic className="relative w-4 h-4 sm:w-[18px] sm:h-[18px]" />
      </span>
    </motion.span>
  );

  return (
    <div
      className={`fixed z-[55] transition-all duration-300 ${
        hasCartItems
          ? "bottom-24 left-1/2 -translate-x-1/2 md:translate-x-0 md:left-auto md:bottom-24 md:right-6"
          : "bottom-5 left-1/2 -translate-x-1/2 md:translate-x-0 md:left-auto md:bottom-6 md:right-6"
      }`}
    >
      {href ? (
        <Link
          href={href}
          onClick={onClick}
          aria-label="Talk to our AI Mascot to order by voice"
          className="inline-block rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2"
        >
          {pillContent}
        </Link>
      ) : (
        <button
          type="button"
          onClick={onClick}
          aria-label="Talk to our AI Mascot to order by voice"
          className="inline-block rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2 cursor-pointer"
        >
          {pillContent}
        </button>
      )}
    </div>
  );
}
