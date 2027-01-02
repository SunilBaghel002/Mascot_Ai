"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, useDragControls } from "framer-motion";
import { Minimize2, X } from "lucide-react";
import type { MascotMood } from "@/types/mascot";
import type { MascotViseme } from "@/lib/mascot-ui/textVisemeSync";
import BunnyMascotCanvas, { type BunnyFacing } from "./BunnyMascotCanvas";

interface DraggableMascotHostProps {
  mood: MascotMood;
  mouthOpen: number;
  viseme?: MascotViseme;
  jawScale?: number;
  isMicActive: boolean;
  bubbleText: string;
  isSpeaking?: boolean;
  zIndexClassName?: string;
  onHostSideChange?: (side: "left" | "right" | "hidden") => void;
}

const DESKTOP_W = 196;
const DESKTOP_H = 340;
const MOBILE_W = 122;
const MOBILE_H = 216;
const TOP_SAFE = 80;
const BOTTOM_SAFE = 124;
const SIDE_MARGIN = 14;

/**
 * 3 horizontal facing zones with ~6% hysteresis dead-zone so she never jitters near borders:
 * - Left edge  -> facing "right" (looks into the screen)
 * - Center     -> facing "front" (looks straight at the user!)
 * - Right edge -> facing "left"  (looks into the screen)
 */
function resolveFacing(
  x: number,
  hostW: number,
  viewportW: number,
  current?: BunnyFacing
): BunnyFacing {
  const ratio = (x + hostW / 2) / Math.max(1, viewportW);
  if (!current) {
    if (ratio < 0.35) return "right";
    if (ratio > 0.65) return "left";
    return "front";
  }
  if (current === "right") {
    if (ratio > 0.67) return "left";
    if (ratio > 0.37) return "front";
    return "right";
  }
  if (current === "left") {
    if (ratio < 0.33) return "right";
    if (ratio < 0.63) return "front";
    return "left";
  }
  // current === "front"
  if (ratio < 0.31) return "right";
  if (ratio > 0.69) return "left";
  return "front";
}

export default function DraggableMascotHost({
  mood,
  mouthOpen,
  viseme,
  jawScale,
  isMicActive,
  bubbleText,
  isSpeaking = false,
  zIndexClassName = "z-50",
  onHostSideChange,
}: DraggableMascotHostProps) {
  const dragControls = useDragControls();
  const [viewport, setViewport] = useState({ w: 1280, h: 800 });
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [facing, setFacing] = useState<BunnyFacing>("right");
  const [isDragging, setIsDragging] = useState(false);
  const [dragTilt, setDragTilt] = useState(0);
  const [minimized, setMinimized] = useState(false);
  const [bubbleDismissed, setBubbleDismissed] = useState(false);
  const draggingRef = useRef(false);
  const lastDragXRef = useRef<number | null>(null);
  const posRef = useRef<{ x: number; y: number } | null>(null);
  const facingRef = useRef<BunnyFacing>("right");
  posRef.current = pos;
  facingRef.current = facing;

  const isMobile = viewport.w < 640;
  const hostW = minimized ? 56 : isMobile ? MOBILE_W : DESKTOP_W;
  const hostH = minimized ? 56 : isMobile ? MOBILE_H : DESKTOP_H;

  const clamp = (x: number, y: number, vw: number, vh: number, w: number, h: number) => ({
    x: Math.min(Math.max(SIDE_MARGIN, x), Math.max(SIDE_MARGIN, vw - w - SIDE_MARGIN)),
    y: Math.min(Math.max(TOP_SAFE, y), Math.max(TOP_SAFE, vh - h - BOTTOM_SAFE)),
  });

  useEffect(() => {
    const sync = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport({ w: vw, h: vh });
      const w = vw < 640 ? MOBILE_W : DESKTOP_W;
      const h = vw < 640 ? MOBILE_H : DESKTOP_H;
      const prev = posRef.current;
      const next = !prev
        ? clamp(
            vw < 640 ? vw - w - 12 : 20,
            vh - h - BOTTOM_SAFE,
            vw,
            vh,
            w,
            h
          )
        : clamp(prev.x, prev.y, vw, vh, w, h);
      posRef.current = next;
      setPos(next);
      // On initial mount (or resize), face naturally into the room
      const nextFacing = resolveFacing(next.x, w, vw, prev ? facingRef.current : undefined);
      facingRef.current = nextFacing;
      setFacing(nextFacing);
    };
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  // Reset dismiss only when she starts speaking again
  useEffect(() => {
    if (isSpeaking) setBubbleDismissed(false);
  }, [isSpeaking]);

  useEffect(() => {
    setPos((prev) => {
      if (!prev) return prev;
      return clamp(prev.x, prev.y, viewport.w, viewport.h, hostW, hostH);
    });
  }, [hostW, hostH, viewport.w, viewport.h]);

  useEffect(() => {
    if (!onHostSideChange) return;
    if (minimized) {
      onHostSideChange("hidden");
      return;
    }
    if (!pos) {
      onHostSideChange(viewport.w < 640 ? "right" : "left");
      return;
    }
    const centerRatio = (pos.x + hostW / 2) / Math.max(1, viewport.w);
    onHostSideChange(centerRatio < 0.5 ? "left" : "right");
  }, [hostW, minimized, onHostSideChange, pos, viewport.w]);

  if (!pos) return null;

  // Show speech bubble strictly while she is actively speaking (hides immediately when done!).
  const shouldShowBubble = isSpeaking && Boolean(bubbleText) && !bubbleDismissed;
  const centerBubbleAbove = facing === "front" && pos.y >= TOP_SAFE + 76;
  const bubbleOnRight = facing === "right" || (facing === "front" && pos.x + hostW / 2 < viewport.w / 2);

  return (
    <motion.div
      drag
      dragControls={dragControls}
      dragMomentum={false}
      dragElastic={0.04}
      dragConstraints={{
        left: SIDE_MARGIN,
        top: TOP_SAFE,
        right: Math.max(SIDE_MARGIN, viewport.w - hostW - SIDE_MARGIN),
        bottom: Math.max(TOP_SAFE, viewport.h - hostH - BOTTOM_SAFE),
      }}
      initial={false}
      animate={{ x: pos.x, y: pos.y }}
      transition={draggingRef.current ? { duration: 0 } : { type: "spring", stiffness: 360, damping: 32 }}
      onDragStart={(_, info) => {
        draggingRef.current = true;
        lastDragXRef.current = info.point.x;
        setIsDragging(true);
        setDragTilt(0);
      }}
      onDrag={(_, info) => {
        const prevX = lastDragXRef.current ?? info.point.x;
        const dx = info.point.x - prevX;
        lastDragXRef.current = info.point.x;
        // Subtle velocity-based tilt while picked up (clamped ±7°)
        const target = Math.max(-7, Math.min(7, dx * 0.45));
        setDragTilt((prev) => prev * 0.65 + target * 0.35);
      }}
      onDragEnd={(_, info) => {
        draggingRef.current = false;
        lastDragXRef.current = null;
        setIsDragging(false);
        setDragTilt(0);
        const base = posRef.current ?? { x: SIDE_MARGIN, y: TOP_SAFE };
        const next = clamp(
          base.x + info.offset.x,
          base.y + info.offset.y,
          viewport.w,
          viewport.h,
          hostW,
          hostH
        );
        posRef.current = next;
        setPos(next);
        // Lock-triggered 7-angle turnaround happens cleanly on drop!
        const nextFacing = resolveFacing(next.x, hostW, viewport.w, facingRef.current);
        facingRef.current = nextFacing;
        setFacing(nextFacing);
      }}
      className={`fixed top-0 left-0 ${zIndexClassName} touch-none select-none`}
      style={{ width: hostW, height: hostH }}
    >
      {minimized ? (
        <button
          type="button"
          onClick={() => setMinimized(false)}
          aria-label="Show AI Host mascot"
          className="relative w-14 h-14 rounded-full bg-[#fbf7f0] border-2 border-primary shadow-[0_12px_28px_-6px_rgba(28,25,23,0.45)] overflow-hidden cursor-pointer hover:scale-105 transition-transform"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/mascot/bunny-avatar.webp"
            alt="Hello Pizza AI Host"
            draggable={false}
            className="w-full h-full object-cover object-top scale-110"
          />
        </button>
      ) : (
        <div className="relative w-full h-full flex flex-col items-center cursor-grab active:cursor-grabbing group">
          {/* Subtle hover-only minimize button (no "Drag me" / "Move" / "Ready to help" text pills!) */}
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setMinimized(true)}
            aria-label="Minimize AI Host"
            className="absolute top-1 right-1 w-6 h-6 rounded-full bg-white/95 border border-[#e8dfd1] text-warm-700 hover:text-primary flex items-center justify-center shadow-sm cursor-pointer opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity z-30"
          >
            <Minimize2 className="w-3 h-3" />
          </button>

          {/* Lift & gentle velocity tilt wrapper during drag; drop triggers locked 7-frame turnaround */}
          <motion.div
            animate={{
              scale: isDragging ? 1.045 : 1,
              y: isDragging ? -5 : 0,
              rotate: isDragging ? dragTilt : 0,
            }}
            transition={{ type: "spring", stiffness: 420, damping: 26 }}
            style={{ transformOrigin: "50% 90%" }}
            className="relative z-20 w-full h-full pointer-events-none"
          >
            <BunnyMascotCanvas
              mood={mood}
              mouthOpen={mouthOpen}
              viseme={viseme}
              jawScale={jawScale}
              isMicActive={isMicActive}
              facing={facing}
              enableTurnaround
              withShadow
              className="!w-full !h-full"
            />
          </motion.div>

          {/* Speech bubble shows ONLY while actively speaking, positioned to match facing zone */}
          <AnimatePresence>
            {shouldShowBubble && (
              <motion.div
                key={bubbleText}
                initial={{ opacity: 0, scale: 0.92, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={{ duration: 0.18 }}
                onPointerDown={(e) => e.stopPropagation()}
                className={`absolute w-[184px] sm:w-[224px] rounded-2xl bg-white/97 border border-[#e8dfd1] shadow-[0_14px_34px_-12px_rgba(28,25,23,0.22)] px-3 py-2.5 pr-6 z-30 ${
                  centerBubbleAbove
                    ? "bottom-[calc(100%+6px)] left-1/2 -translate-x-1/2"
                    : bubbleOnRight
                      ? "top-[36%] -translate-y-1/2 left-[calc(100%+6px)]"
                      : "top-[36%] -translate-y-1/2 right-[calc(100%+6px)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setBubbleDismissed(true)}
                  aria-label="Hide speech bubble"
                  className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full text-warm-400 hover:text-warm-700 hover:bg-warm-100 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
                <p className="text-[11px] sm:text-xs font-bold text-warm-900 leading-snug line-clamp-3">
                  {bubbleText}
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </motion.div>
  );
}
