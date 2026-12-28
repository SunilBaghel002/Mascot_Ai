"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { MascotMood } from "@/types/mascot";

interface PizzoBotSvgProps {
  mood: MascotMood;
  mouthOpen: number;
  isMicActive: boolean;
  className?: string;
}

const WAVE_WEIGHTS = [0.42, 0.72, 0.94, 1.0, 0.9, 0.68, 0.4];
const BAR_X = [129, 138, 147, 156, 165, 174, 183];

export default function PizzoBotSvg({
  mood,
  mouthOpen,
  isMicActive,
  className = "",
}: PizzoBotSvgProps) {
  const prefersReducedMotion = useReducedMotion();
  const [blink, setBlink] = useState(false);

  // Periodic natural blink in idle/listening/speaking moods
  useEffect(() => {
    if (prefersReducedMotion || mood === "error_offline" || mood === "happy_cart") {
      setBlink(false);
      return;
    }
    const id = window.setInterval(() => {
      setBlink(true);
      window.setTimeout(() => setBlink(false), 140);
    }, 3800);
    return () => window.clearInterval(id);
  }, [mood, prefersReducedMotion]);

  const clampedMouth = Math.max(0, Math.min(100, mouthOpen));
  const mouthFactor =
    mood === "speaking"
      ? Math.max(0.18, clampedMouth / 100)
      : mood === "greeting" || mood === "happy_cart" || mood === "order_confirmed"
      ? Math.max(0.32, clampedMouth / 100)
      : clampedMouth / 100;

  const bodyAnimate = prefersReducedMotion
    ? {}
    : mood === "happy_cart"
    ? { y: [0, -14, 0, -6, 0], scale: [1, 1.04, 1] }
    : mood === "order_confirmed"
    ? { y: [0, -18, 0, -10, 0], rotate: [0, -3, 3, 0] }
    : mood === "confused"
    ? { rotate: [0, -8, -5] }
    : mood === "listening"
    ? { y: [0, -3, 0], scale: 1.03 }
    : mood === "thinking"
    ? { y: [0, -4, 0], rotate: [0, 2, -2, 0] }
    : mood === "error_offline"
    ? { y: [0, 2, 0], opacity: 0.9 }
    : { y: [0, -5, 0] };

  const bodyTransition =
    mood === "happy_cart" || mood === "order_confirmed"
      ? { duration: 0.9, ease: "easeInOut" as const }
      : mood === "confused"
      ? { duration: 0.45, ease: "easeOut" as const }
      : { duration: 2.6, repeat: Infinity, ease: "easeInOut" as const };

  const rightArmAnimate = prefersReducedMotion
    ? {}
    : mood === "greeting"
    ? { rotate: [0, -24, 12, -22, 0] }
    : mood === "order_confirmed"
    ? { rotate: [-28, -42, -24] }
    : mood === "happy_cart"
    ? { rotate: [0, -22, 0] }
    : { rotate: [0, -6, 0] };

  const leftArmAnimate = prefersReducedMotion
    ? {}
    : mood === "order_confirmed"
    ? { rotate: [18, 32, 16] }
    : mood === "happy_cart"
    ? { rotate: [0, 10, 0] }
    : { rotate: [0, 3, 0] };

  const renderEyes = () => {
    if (blink && (mood === "idle" || mood === "speaking" || mood === "listening")) {
      return (
        <g stroke="#facc15" strokeWidth="4.5" strokeLinecap="round">
          <line x1="126" y1="129" x2="146" y2="129" />
          <line x1="170" y1="129" x2="190" y2="129" />
        </g>
      );
    }

    switch (mood) {
      case "listening":
        return (
          <g>
            <circle cx="136" cy="128" r="10.5" fill="#fde047" />
            <circle cx="180" cy="128" r="10.5" fill="#fde047" />
            <circle cx="139" cy="124" r="3" fill="#fffbeb" />
            <circle cx="183" cy="124" r="3" fill="#fffbeb" />
          </g>
        );
      case "thinking":
        return (
          <g>
            <ellipse cx="141" cy="124" rx="7.5" ry="9" fill="#fde047" />
            <ellipse cx="184" cy="124" rx="7.5" ry="9" fill="#fde047" />
            {!prefersReducedMotion ? (
              <motion.g
                animate={{ opacity: [0.35, 1, 0.35] }}
                transition={{ duration: 1.1, repeat: Infinity }}
              >
                <circle cx="195" cy="111" r="3" fill="#f97316" />
                <circle cx="204" cy="105" r="2.2" fill="#facc15" />
              </motion.g>
            ) : (
              <circle cx="195" cy="111" r="3" fill="#f97316" />
            )}
          </g>
        );
      case "happy_cart":
      case "order_confirmed":
        return (
          <g fill="#fde047">
            <path d="M136 116 L139 124 L147 127 L139 130 L136 138 L133 130 L125 127 L133 124 Z" />
            <path d="M180 116 L183 124 L191 127 L183 130 L180 138 L177 130 L169 127 L177 124 Z" />
          </g>
        );
      case "confused":
        return (
          <g>
            <path
              d="M126 131 Q136 121 146 131"
              fill="none"
              stroke="#fde047"
              strokeWidth="5"
              strokeLinecap="round"
            />
            <circle cx="180" cy="129" r="8" fill="#fde047" />
            <path
              d="M170 114 Q180 109 190 115"
              fill="none"
              stroke="#facc15"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
          </g>
        );
      case "error_offline":
        return (
          <g stroke="#a8a29e" strokeWidth="4.5" strokeLinecap="round" fill="none">
            <path d="M126 127 Q136 134 146 127" />
            <path d="M170 127 Q180 134 190 127" />
          </g>
        );
      case "idle":
      case "greeting":
      case "speaking":
      default:
        return (
          <g
            fill="none"
            stroke="#fde047"
            strokeWidth="6"
            strokeLinecap="round"
          >
            <path d="M125 133 Q136 118 147 133" />
            <path d="M169 133 Q180 118 191 133" />
          </g>
        );
    }
  };

  const renderMouth = () => {
    if (mood === "error_offline") {
      return (
        <line
          x1="138"
          y1="154"
          x2="178"
          y2="154"
          stroke="#a8a29e"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      );
    }

    if (mood === "confused") {
      return (
        <path
          d="M142 155 Q150 150 158 155 Q166 160 174 155"
          fill="none"
          stroke="#facc15"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      );
    }

    if (mood === "thinking") {
      return (
        <g>
          {[144, 158, 172].map((cx, i) => (
            <motion.circle
              key={cx}
              cx={cx}
              cy={154}
              r={3.5}
              fill="#fde047"
              animate={
                prefersReducedMotion
                  ? {}
                  : { y: [0, -5, 0], opacity: [0.4, 1, 0.4] }
              }
              transition={{
                duration: 0.75,
                repeat: Infinity,
                delay: i * 0.16,
              }}
            />
          ))}
        </g>
      );
    }

    // 7-bar glowing soundwave smile driven smoothly by mouthOpen (0..100)
    return (
      <g>
        {BAR_X.map((x, idx) => {
          const baseH = mood === "listening" ? 5 : 4;
          const activeH = mouthFactor * 20 * WAVE_WEIGHTS[idx];
          const h = Math.max(3, Math.round(baseH + activeH));
          const y = 154 - h / 2;
          return (
            <rect
              key={x}
              x={x}
              y={y}
              width={4.8}
              height={h}
              rx={2.4}
              fill={mood === "listening" && isMicActive ? "#fb923c" : "#fde047"}
            />
          );
        })}
      </g>
    );
  };

  return (
    <div className={`relative inline-flex items-center justify-center select-none ${className}`}>
      {/* Active mic pulse ring behind Pizzo Bot */}
      {(isMicActive || mood === "listening") && (
        <motion.div
          className="absolute inset-3 rounded-full border-2 border-primary/50 pointer-events-none"
          animate={
            prefersReducedMotion
              ? { opacity: 0.6 }
              : { scale: [0.92, 1.14, 0.92], opacity: [0.7, 0.15, 0.7] }
          }
          transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
        />
      )}

      {/* Celebratory confetti on order_confirmed / happy_cart */}
      {(mood === "order_confirmed" || mood === "happy_cart") && (
        <motion.div
          className="absolute inset-0 pointer-events-none"
          initial={{ opacity: 0, scale: 0.7 }}
          animate={{ opacity: [0, 1, 0], scale: [0.85, 1.15, 1.25] }}
          transition={{ duration: 1.1, repeat: mood === "order_confirmed" ? Infinity : 0 }}
        >
          <span className="absolute top-3 left-6 w-2.5 h-2.5 rounded-full bg-warning" />
          <span className="absolute top-5 right-7 w-2.5 h-2.5 rounded-full bg-success" />
          <span className="absolute bottom-14 left-4 w-2 h-2 rounded-full bg-primary" />
          <span className="absolute top-12 right-3 w-2 h-2 rounded-full bg-accent-orange" />
        </motion.div>
      )}

      <motion.svg
        viewBox="0 0 320 320"
        className="w-full h-full drop-shadow-sm"
        role="img"
        aria-label={`Pizzo Bot mascot is ${mood}`}
        animate={bodyAnimate}
        transition={bodyTransition}
      >
        <defs>
          <linearGradient id="pb-red" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ef233c" />
            <stop offset="100%" stopColor="#c8102e" />
          </linearGradient>
          <linearGradient id="pb-cream" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fffdf7" />
            <stop offset="100%" stopColor="#f5e9cf" />
          </linearGradient>
          <linearGradient id="pb-visor" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2e2321" />
            <stop offset="100%" stopColor="#140f0e" />
          </linearGradient>
        </defs>

        {/* Ground contact shadow */}
        <ellipse cx="160" cy="296" rx="52" ry="8" fill="#1c1917" opacity="0.1" />

        {/* Wheels */}
        <rect x="128" y="274" width="16" height="18" rx="7" fill="#57534e" stroke="#1c1917" strokeWidth="3.5" />
        <rect x="176" y="274" width="16" height="18" rx="7" fill="#57534e" stroke="#1c1917" strokeWidth="3.5" />

        {/* Base platform */}
        <path
          d="M116 266 Q160 282 204 266 L196 254 L124 254 Z"
          fill="url(#pb-cream)"
          stroke="#1c1917"
          strokeWidth="4"
          strokeLinejoin="round"
        />

        {/* Right arm (waving) */}
        <motion.g
          style={{ transformOrigin: "105px 206px" }}
          animate={rightArmAnimate}
          transition={{ duration: 0.85, repeat: mood === "greeting" ? Infinity : 0, ease: "easeInOut" }}
        >
          <path
            d="M108 205 Q78 198 66 168"
            fill="none"
            stroke="#1c1917"
            strokeWidth="22"
            strokeLinecap="round"
          />
          <path
            d="M108 205 Q78 198 66 168"
            fill="none"
            stroke="#fff8ea"
            strokeWidth="14"
            strokeLinecap="round"
          />
          {/* Red glove hand */}
          <circle cx="62" cy="158" r="17" fill="url(#pb-red)" stroke="#1c1917" strokeWidth="4" />
          <path d="M74 150 Q84 146 82 158" fill="#e31837" stroke="#1c1917" strokeWidth="3.5" strokeLinecap="round" />
        </motion.g>

        {/* Left arm holding wooden pizza peel */}
        <motion.g
          style={{ transformOrigin: "214px 206px" }}
          animate={leftArmAnimate}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
        >
          <path
            d="M210 205 Q236 205 246 184"
            fill="none"
            stroke="#1c1917"
            strokeWidth="22"
            strokeLinecap="round"
          />
          <path
            d="M210 205 Q236 205 246 184"
            fill="none"
            stroke="#fff8ea"
            strokeWidth="14"
            strokeLinecap="round"
          />
          {/* Pizza peel paddle */}
          <g transform="rotate(-18 258 170)">
            <rect x="218" y="168" width="22" height="9" rx="4" fill="#c0844c" stroke="#1c1917" strokeWidth="3" />
            <rect x="234" y="150" width="60" height="36" rx="14" fill="#d49a62" stroke="#1c1917" strokeWidth="3.5" />
            {/* Hot cheesy slice */}
            <path d="M242 168 L286 156 L282 180 Z" fill="#facc15" stroke="#1c1917" strokeWidth="2.8" strokeLinejoin="round" />
            <path d="M286 156 L282 180" stroke="#c27a30" strokeWidth="5.5" strokeLinecap="round" />
            <circle cx="268" cy="167" r="3.5" fill="#dc2626" />
            <circle cx="277" cy="163" r="2.8" fill="#dc2626" />
            <circle cx="258" cy="169" r="2" fill="#16a34a" />
          </g>
          {/* Red glove hand */}
          <circle cx="244" cy="182" r="14" fill="url(#pb-red)" stroke="#1c1917" strokeWidth="4" />
        </motion.g>

        {/* Torso */}
        <path
          d="M112 192 Q160 180 208 192 L202 254 Q160 272 118 254 Z"
          fill="url(#pb-red)"
          stroke="#1c1917"
          strokeWidth="4.5"
          strokeLinejoin="round"
        />
        {/* Cream belly panel */}
        <path
          d="M126 196 Q160 188 194 196 L190 248 Q160 262 130 248 Z"
          fill="url(#pb-cream)"
          stroke="#1c1917"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />

        {/* Mini pizza-slice badge on chest */}
        <g transform="translate(159,224) rotate(-18)">
          <path d="M-16 10 L14 -14 L18 14 Z" fill="#facc15" stroke="#1c1917" strokeWidth="2.8" strokeLinejoin="round" />
          <path d="M14 -14 L18 14" stroke="#c27a30" strokeWidth="5.5" strokeLinecap="round" />
          <circle cx="5" cy="2" r="3" fill="#e31837" />
          <circle cx="-4" cy="6" r="2.2" fill="#e31837" />
          <circle cx="8" cy="-4" r="1.8" fill="#16a34a" />
        </g>

        {/* Neck collar */}
        <rect x="136" y="180" width="48" height="12" rx="6" fill="#292524" stroke="#1c1917" strokeWidth="3.5" />

        {/* Ear cups */}
        <rect x="86" y="114" width="16" height="44" rx="8" fill={isMicActive ? "#f97316" : "url(#pb-red)"} stroke="#1c1917" strokeWidth="4" />
        <rect x="218" y="114" width="16" height="44" rx="8" fill={isMicActive ? "#f97316" : "url(#pb-red)"} stroke="#1c1917" strokeWidth="4" />

        {/* Head shell */}
        <rect
          x="98"
          y="78"
          width="124"
          height="108"
          rx="52"
          fill="url(#pb-red)"
          stroke="#1c1917"
          strokeWidth="4.5"
        />
        {/* Top cream stripe */}
        <path
          d="M138 80 Q160 76 182 80 L178 96 Q160 93 142 96 Z"
          fill="url(#pb-cream)"
        />
        {/* Bottom cream chin stripe */}
        <path
          d="M134 172 Q160 177 186 172 L182 184 Q160 187 138 184 Z"
          fill="url(#pb-cream)"
        />

        {/* Dark Visor Screen */}
        <rect
          x="109"
          y="96"
          width="102"
          height="78"
          rx="28"
          fill="url(#pb-visor)"
          stroke="#1c1917"
          strokeWidth="4"
        />
        {/* Subtle glass highlight on visor */}
        <path
          d="M126 108 Q160 101 190 108"
          fill="none"
          stroke="#ffffff"
          strokeWidth="3"
          strokeLinecap="round"
          opacity="0.16"
        />

        {/* Dynamic Eyes + Mouth */}
        {renderEyes()}
        {renderMouth()}

        {/* Fluffy White Chef Hat (Toque) */}
        <g>
          <path
            d="M130 78 L134 54 Q118 46 126 30 Q138 18 154 24 Q164 12 178 24 Q196 20 198 38 Q204 50 186 56 L190 78 Z"
            fill="url(#pb-cream)"
            stroke="#1c1917"
            strokeWidth="4"
            strokeLinejoin="round"
          />
          <path
            d="M133 70 Q160 66 187 70"
            fill="none"
            stroke="#d6d3d1"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </g>

        {/* Confused '?' badge */}
        {mood === "confused" && (
          <g transform="translate(230,66)">
            <circle cx="0" cy="0" r="16" fill="#fef3c7" stroke="#1c1917" strokeWidth="3.5" />
            <text
              x="0"
              y="6"
              textAnchor="middle"
              fill="#b45309"
              fontSize="22"
              fontWeight="900"
              fontFamily="sans-serif"
            >
              ?
            </text>
          </g>
        )}

        {/* Offline amber dot */}
        {mood === "error_offline" && (
          <g transform="translate(226,72)">
            <circle cx="0" cy="0" r="13" fill="#f59e0b" stroke="#1c1917" strokeWidth="3.5" />
            <line x1="-5" y1="-5" x2="5" y2="5" stroke="#1c1917" strokeWidth="3" strokeLinecap="round" />
          </g>
        )}
      </motion.svg>
    </div>
  );
}
