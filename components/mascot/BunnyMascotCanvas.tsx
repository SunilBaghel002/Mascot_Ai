"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { MascotMood } from "@/types/mascot";
import {
  visemeFromMouthOpen,
  type MascotViseme,
} from "@/lib/mascot-ui/textVisemeSync";
import BunnyMouthOverlay, {
  VISEME_ATLAS_URL,
  type BunnyMouthFaceId,
} from "./BunnyMouthOverlay";

const BUNNY_BASE = "/mascot/bunny";
const MOUTH_COVERS_URL = VISEME_ATLAS_URL;
const TURN_ATLAS_URL = `${BUNNY_BASE}/turnaround_atlas_17.webp`;

const MOOD_TO_MOUTH_FACE: Record<Exclude<MascotMood, "idle">, BunnyMouthFaceId> = {
  greeting: "greeting",
  listening: "listening",
  thinking: "thinking",
  speaking: "speaking",
  happy_cart: "happy_cart",
  order_confirmed: "excited",
  confused: "confused",
  error_offline: "offline",
};
const TURN_COLS = 6;
const TURN_ROWS = 3;
const TURN_FRAME_COUNT = 17;
// Cell aspect matches build_turnaround_17.py (368x660) inside the 260x512 stage
const TURN_WINDOW_WIDTH_PCT = ((368 / 660) / (260 / 512)) * 100; // ~109.776%

export type BunnyFacing = "right" | "front" | "left";

const FACING_FRAME: Record<BunnyFacing, number> = {
  right: 0,
  front: 8,
  left: 16,
};

const FULL_POSE_META: Record<
  Exclude<MascotMood, "idle">,
  {
    src: string;
    left: string;
    top: string;
    width: string;
    height: string;
    alt: string;
    animClass: string;
  }
> = {
  greeting: {
    src: `${BUNNY_BASE}/wink_pose.webp`,
    left: "13.5673%",
    top: "4.7051%",
    width: "72.8574%",
    height: "92.5411%",
    alt: "Hello Pizza AI Host winking",
    animClass: "bunny-anim-wink",
  },
  listening: {
    src: `${BUNNY_BASE}/listening_pose.webp`,
    left: "8.7000%",
    top: "4.7051%",
    width: "82.5352%",
    height: "92.5411%",
    alt: "Hello Pizza AI Host listening attentively",
    animClass: "bunny-anim-listen",
  },
  thinking: {
    src: `${BUNNY_BASE}/think_pose.webp`,
    left: "17.0231%",
    top: "2.8711%",
    width: "65.9551%",
    height: "94.3381%",
    alt: "Hello Pizza AI Host thinking",
    animClass: "bunny-anim-think",
  },
  speaking: {
    src: `${BUNNY_BASE}/speaking_pose.webp`,
    left: "7.6000%",
    top: "4.7051%",
    width: "84.9090%",
    height: "92.5411%",
    alt: "Hello Pizza AI Host speaking",
    animClass: "bunny-anim-speak",
  },
  happy_cart: {
    src: `${BUNNY_BASE}/happy_pose.webp`,
    left: "14.1962%",
    top: "3.9072%",
    width: "71.7654%",
    height: "93.3014%",
    alt: "Hello Pizza AI Host happy",
    animClass: "bunny-anim-happy",
  },
  order_confirmed: {
    src: `${BUNNY_BASE}/excited_pose.webp`,
    left: "6.7711%",
    top: "11.1570%",
    width: "86.4374%",
    height: "86.0632%",
    alt: "Hello Pizza AI Host excited",
    animClass: "bunny-anim-excited",
  },
  confused: {
    src: `${BUNNY_BASE}/surprised_pose.webp`,
    left: "13.4115%",
    top: "4.7051%",
    width: "73.2226%",
    height: "92.5411%",
    alt: "Hello Pizza AI Host surprised",
    animClass: "bunny-anim-surprised",
  },
  error_offline: {
    src: `${BUNNY_BASE}/offline_pose.webp`,
    left: "8.6704%",
    top: "11.1570%",
    width: "82.7014%",
    height: "86.0632%",
    alt: "Hello Pizza AI Host offline",
    animClass: "bunny-anim-offline",
  },
};

const MOOD_ANIM_CLASS: Record<MascotMood, string> = {
  idle: "bunny-anim-idle-breathe",
  greeting: "bunny-anim-wink",
  listening: "bunny-anim-listen",
  thinking: "bunny-anim-think",
  speaking: "bunny-anim-speak",
  happy_cart: "bunny-anim-happy",
  order_confirmed: "bunny-anim-excited",
  confused: "bunny-anim-surprised",
  error_offline: "bunny-anim-offline",
};

function getDirectionalAnimClass(mood: MascotMood, facing: BunnyFacing): string {
  if (facing === "front") {
    if (mood === "idle") return "bunny-anim-idle-front";
    if (mood === "listening") return "bunny-anim-listen-front";
    if (mood === "thinking") return "bunny-anim-think-front";
    if (mood === "speaking") return "bunny-anim-speak-front";
  }
  if (facing === "left") {
    if (mood === "idle") return "bunny-anim-idle-left";
    if (mood === "listening") return "bunny-anim-listen-left";
    if (mood === "thinking") return "bunny-anim-think-left";
    if (mood === "speaking") return "bunny-anim-speak-left";
  }
  return MOOD_ANIM_CLASS[mood];
}

interface DirectionalPoseMeta {
  src: string;
  mouthFaceId: BunnyMouthFaceId;
  alt: string;
  animClass: string;
}

// Phase 1 directional matrix for front & left (456x819 aligned canvas matching turnaround_atlas_17.webp 1:1!)
const DIRECTIONAL_POSES: Record<
  Exclude<BunnyFacing, "right">,
  Partial<Record<Exclude<MascotMood, "idle">, DirectionalPoseMeta>>
> = {
  front: {
    speaking: {
      src: `${BUNNY_BASE}/speaking_front.webp`,
      mouthFaceId: "speaking_front",
      alt: "Hello Pizza AI Host speaking straight ahead",
      animClass: "bunny-anim-speak-front",
    },
    listening: {
      src: `${BUNNY_BASE}/listening_front.webp?v=20`,
      mouthFaceId: "listening_front",
      alt: "Hello Pizza AI Host listening straight ahead",
      animClass: "bunny-anim-listen-front",
    },
    thinking: {
      src: `${BUNNY_BASE}/thinking_front.webp`,
      mouthFaceId: "thinking_front",
      alt: "Hello Pizza AI Host thinking straight ahead",
      animClass: "bunny-anim-think-front",
    },
    greeting: {
      src: `${BUNNY_BASE}/greeting_front.webp?v=22`,
      mouthFaceId: "greeting_front",
      alt: "Hello Pizza AI Host winking in center view",
      animClass: "bunny-anim-wink",
    },
    happy_cart: {
      src: `${BUNNY_BASE}/happy_cart_front.webp?v=22`,
      mouthFaceId: "happy_cart_front",
      alt: "Hello Pizza AI Host celebrating happily in center view",
      animClass: "bunny-anim-happy",
    },
    order_confirmed: {
      src: `${BUNNY_BASE}/order_confirmed_front.webp?v=24`,
      mouthFaceId: "order_confirmed_front",
      alt: "Hello Pizza AI Host excited in center view",
      animClass: "bunny-anim-excited",
    },
    confused: {
      src: `${BUNNY_BASE}/confused_front.webp?v=24`,
      mouthFaceId: "confused_front",
      alt: "Hello Pizza AI Host surprised in center view",
      animClass: "bunny-anim-surprised",
    },
    error_offline: {
      src: `${BUNNY_BASE}/error_offline_front.webp?v=24`,
      mouthFaceId: "error_offline_front",
      alt: "Hello Pizza AI Host offline in center view",
      animClass: "bunny-anim-offline",
    },
  },
  left: {
    speaking: {
      src: `${BUNNY_BASE}/speaking_left.webp`,
      mouthFaceId: "speaking_left",
      alt: "Hello Pizza AI Host speaking toward the left",
      animClass: "bunny-anim-speak-left",
    },
    listening: {
      src: `${BUNNY_BASE}/listening_left.webp?v=20`,
      mouthFaceId: "listening_left",
      alt: "Hello Pizza AI Host listening toward the left",
      animClass: "bunny-anim-listen-left",
    },
    thinking: {
      src: `${BUNNY_BASE}/thinking_left.webp`,
      mouthFaceId: "thinking_left",
      alt: "Hello Pizza AI Host thinking toward the left",
      animClass: "bunny-anim-think-left",
    },
    greeting: {
      src: `${BUNNY_BASE}/greeting_left.webp?v=21`,
      mouthFaceId: "greeting_left",
      alt: "Hello Pizza AI Host winking toward the left",
      animClass: "bunny-anim-wink",
    },
    happy_cart: {
      src: `${BUNNY_BASE}/happy_cart_left.webp?v=21`,
      mouthFaceId: "happy_cart_left",
      alt: "Hello Pizza AI Host happy toward the left",
      animClass: "bunny-anim-happy",
    },
    order_confirmed: {
      src: `${BUNNY_BASE}/order_confirmed_left.webp?v=23`,
      mouthFaceId: "order_confirmed_left",
      alt: "Hello Pizza AI Host excited toward the left",
      animClass: "bunny-anim-excited",
    },
    confused: {
      src: `${BUNNY_BASE}/confused_left.webp?v=23`,
      mouthFaceId: "confused_left",
      alt: "Hello Pizza AI Host surprised toward the left",
      animClass: "bunny-anim-surprised",
    },
    error_offline: {
      src: `${BUNNY_BASE}/error_offline_left.webp?v=23`,
      mouthFaceId: "error_offline_left",
      alt: "Hello Pizza AI Host offline toward the left",
      animClass: "bunny-anim-offline",
    },
  },
};

const DIRECTIONAL_PRELOAD_URLS = [
  ...Object.values(DIRECTIONAL_POSES.front).map((p) => p.src),
  ...Object.values(DIRECTIONAL_POSES.left).map((p) => p.src),
];

const PRELOAD_URLS = [MOUTH_COVERS_URL, ...Object.values(FULL_POSE_META).map((m) => m.src)];
let preloadedOnce = false;
let turnAtlasPreloaded = false;
let directionalPreloaded = false;

function scheduleMoodPreload() {
  if (preloadedOnce || typeof window === "undefined") return;
  preloadedOnce = true;
  const run = () => {
    for (const url of PRELOAD_URLS) {
      const img = new window.Image();
      img.decoding = "async";
      img.src = url;
    }
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 1500 });
  } else {
    window.setTimeout(run, 600);
  }
}

function preloadTurnaroundAtlas() {
  if (turnAtlasPreloaded || typeof window === "undefined") return;
  turnAtlasPreloaded = true;
  const img = new window.Image();
  img.decoding = "async";
  img.src = TURN_ATLAS_URL;
  if (typeof img.decode === "function") {
    img.decode().catch(() => {});
  }
}

function preloadDirectionalPoses() {
  if (directionalPreloaded || typeof window === "undefined") return;
  directionalPreloaded = true;
  for (const url of DIRECTIONAL_PRELOAD_URLS) {
    const img = new window.Image();
    img.decoding = "async";
    img.src = url;
    if (typeof img.decode === "function") {
      img.decode().catch(() => {});
    }
  }
}

function frameTransformCss(idx: number): string {
  const clamped = Math.max(0, Math.min(TURN_FRAME_COUNT - 1, idx));
  const col = clamped % TURN_COLS;
  const row = Math.floor(clamped / TURN_COLS);
  const tx = -(col * (100 / TURN_COLS));
  const ty = -(row * (100 / TURN_ROWS));
  return `translate3d(${tx.toFixed(4)}%, ${ty.toFixed(4)}%, 0)`;
}

function FourPointStar({ cx, cy, r, fill }: { cx: number; cy: number; r: number; fill: string }) {
  const s = r * 0.27;
  const d = `M${cx},${cy - r} L${cx + s},${cy - s} L${cx + r},${cy} L${cx + s},${cy + s} L${cx},${cy + r} L${cx - s},${cy + s} L${cx - r},${cy} L${cx - s},${cy - s} Z`;
  return <path d={d} fill={fill} />;
}

interface BunnyMascotCanvasProps {
  mood: MascotMood;
  mouthOpen: number;
  isMicActive: boolean;
  /** Apply crisp silhouette drop-shadow directly on the bitmap layers (avoids parent-filter blur). */
  withShadow?: boolean;
  /** Optional 3-zone directional facing ("right" = left edge, "front" = center, "left" = right edge). */
  facing?: BunnyFacing;
  /** Enable eager preload & locked 17-frame zero-ghosting turnaround atlas (used by DraggableMascotHost). */
  enableTurnaround?: boolean;
  /** Optional callback fired when a locked turn starts or finishes. */
  onTurnStateChange?: (turning: boolean) => void;
  /** Text-synchronized viseme shape for Bunny lip-sync (all moods + front/left views). */
  viseme?: MascotViseme;
  /** Jaw vertical openness multiplier driven by live audio RMS (0.8..1.25). */
  jawScale?: number;
  className?: string;
}

export default function BunnyMascotCanvas({
  mood,
  mouthOpen,
  isMicActive,
  withShadow = false,
  facing = "right",
  enableTurnaround = false,
  onTurnStateChange,
  viseme,
  jawScale,
  className = "",
}: BunnyMascotCanvasProps) {
  const shadowStyle = withShadow
    ? { filter: "drop-shadow(0 10px 16px rgba(28, 25, 23, 0.36))" }
    : undefined;

  const reactId = useId().replace(/:/g, "");
  const blurFilterId = `bunny-turn-blur-${reactId}`;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const atlasImgRef = useRef<HTMLImageElement | null>(null);
  const blurNodeRef = useRef<SVGFEGaussianBlurElement | null>(null);
  const turnArcRef = useRef<HTMLDivElement | null>(null);
  const outgoingFadeRef = useRef<HTMLDivElement | null>(null);
  const incomingFadeRef = useRef<HTMLDivElement | null>(null);
  const hopRef = useRef<HTMLDivElement | null>(null);

  const [isVisible, setIsVisible] = useState(true);
  const [tabVisible, setTabVisible] = useState(true);
  const [tapped, setTapped] = useState(false);

  // Settled facing & active locked turnaround state
  const [settledFacing, setSettledFacing] = useState<BunnyFacing>(facing);
  const [isTurning, setIsTurning] = useState(false);
  const [outgoingPoseSnap, setOutgoingPoseSnap] = useState<{
    facing: BunnyFacing;
    mood: Exclude<MascotMood, "idle">;
  } | null>(null);
  const [incomingPoseSnap, setIncomingPoseSnap] = useState<{
    facing: Exclude<BunnyFacing, "right">;
    mood: Exclude<MascotMood, "idle">;
  } | null>(null);

  const currentFrameRef = useRef<number>(FACING_FRAME[facing]);
  const settledFacingRef = useRef<BunnyFacing>(facing);
  settledFacingRef.current = settledFacing;
  const turningRef = useRef(false);
  const queuedFacingRef = useRef<BunnyFacing | null>(null);
  const rafRef = useRef<number | null>(null);
  const moodRef = useRef(mood);
  moodRef.current = mood;
  const onTurnChangeRef = useRef(onTurnStateChange);
  onTurnChangeRef.current = onTurnStateChange;

  useEffect(() => {
    scheduleMoodPreload();
  }, []);

  useEffect(() => {
    if (enableTurnaround || facing !== "right") {
      preloadTurnaroundAtlas();
      preloadDirectionalPoses();
    }
  }, [enableTurnaround, facing]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]) setIsVisible(entries[0].isIntersecting);
      },
      { threshold: 0.05 }
    );
    io.observe(el);
    const onVis = () => setTabVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // High-FPS locked whip-turn player: 17 crisp zero-ghosting frames + pure-X shutter blur + 3D yaw arc
  const runTurnTo = (target: BunnyFacing) => {
    const targetFrame = FACING_FRAME[target];
    const startFrame = currentFrameRef.current;

    if (startFrame === targetFrame) {
      setSettledFacing(target);
      turningRef.current = false;
      setIsTurning(false);
      setOutgoingPoseSnap(null);
      setIncomingPoseSnap(null);
      onTurnChangeRef.current?.(false);
      return;
    }

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (reducedMotion || !enableTurnaround) {
      currentFrameRef.current = targetFrame;
      setSettledFacing(target);
      turningRef.current = false;
      setIsTurning(false);
      setOutgoingPoseSnap(null);
      setIncomingPoseSnap(null);
      onTurnChangeRef.current?.(false);
      return;
    }

    // Smooth cross-fade outgoing mood pose (e.g. speaking_right / listening_front) into the whip-turn,
    // and fade the matching target mood pose IN during the final 34% so she NEVER drops to idle!
    const activeMood = moodRef.current;
    const prevFacing = settledFacingRef.current;
    const outSnap =
      activeMood !== "idle" &&
      (prevFacing === "right" || Boolean(DIRECTIONAL_POSES[prevFacing]?.[activeMood]))
        ? { facing: prevFacing, mood: activeMood }
        : null;
    const inSnap =
      activeMood !== "idle" &&
      target !== "right" &&
      Boolean(DIRECTIONAL_POSES[target]?.[activeMood])
        ? { facing: target, mood: activeMood }
        : null;

    setOutgoingPoseSnap(outSnap);
    setIncomingPoseSnap(inSnap);

    turningRef.current = true;
    queuedFacingRef.current = null;
    setIsTurning(true);
    onTurnChangeRef.current?.(true);

    if (hopRef.current) {
      hopRef.current.classList.remove("bunny-anim-turn-hop");
      void hopRef.current.offsetWidth;
      hopRef.current.classList.add("bunny-anim-turn-hop");
    }

    const distance = Math.abs(targetFrame - startFrame);
    const dir = targetFrame > startFrame ? 1 : -1;
    // Snappy whip-turn: 265ms for half-turn (8 steps ~30fps), 385ms for full-turn (16 steps ~42fps)
    const durationMs = distance <= 8 ? 265 : 385;
    const peakBlur = distance <= 8 ? 2.6 : 3.2;
    const startTime = performance.now();

    let lastRenderedIdx = -1;
    const applyIdx = (idx: number) => {
      if (!atlasImgRef.current || idx === lastRenderedIdx) return;
      lastRenderedIdx = idx;
      atlasImgRef.current.style.transform = frameTransformCss(idx);
    };

    applyIdx(startFrame);
    if (outgoingFadeRef.current) {
      outgoingFadeRef.current.style.opacity = outSnap ? "1" : "0";
    }
    if (incomingFadeRef.current) {
      incomingFadeRef.current.style.opacity = "0";
    }

    const tick = (now: number) => {
      const linearT = Math.max(0, Math.min(1, (now - startTime) / durationMs));
      const easedT =
        linearT < 0.5
          ? 4 * linearT * linearT * linearT
          : 1 - Math.pow(-2 * linearT + 2, 3) / 2;

      const idx = Math.round(startFrame + dir * distance * easedT);
      applyIdx(idx);

      // Pure horizontal camera-shutter motion blur (clamped >= 0 so Math.pow never yields NaN!)
      const speedCurve = Math.pow(Math.max(0, Math.sin(Math.PI * linearT)), 1.25);
      const blurX = linearT >= 1 ? 0 : peakBlur * speedCurve;
      if (blurNodeRef.current) {
        blurNodeRef.current.setAttribute("stdDeviation", `${blurX.toFixed(2)} 0`);
      }

      if (turnArcRef.current) {
        if (linearT >= 1) {
          turnArcRef.current.style.transform = "";
          turnArcRef.current.style.filter = "";
        } else {
          const yaw = dir * 10.5 * speedCurve;
          turnArcRef.current.style.transform = `perspective(720px) rotateY(${yaw.toFixed(2)}deg)`;
          turnArcRef.current.style.filter = blurX > 0.15 ? `url(#${blurFilterId})` : "";
        }
      }

      if (outSnap && outgoingFadeRef.current) {
        outgoingFadeRef.current.style.opacity = Math.max(0, 1 - linearT / 0.34).toFixed(3);
      }
      if (inSnap && incomingFadeRef.current) {
        incomingFadeRef.current.style.opacity = Math.max(0, Math.min(1, (linearT - 0.66) / 0.34)).toFixed(3);
      }

      if (linearT < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        currentFrameRef.current = targetFrame;
        applyIdx(targetFrame);
        if (blurNodeRef.current) blurNodeRef.current.setAttribute("stdDeviation", "0 0");
        if (turnArcRef.current) {
          turnArcRef.current.style.transform = "";
          turnArcRef.current.style.filter = "";
        }
        setOutgoingPoseSnap(null);
        setIncomingPoseSnap(null);
        setSettledFacing(target);
        turningRef.current = false;
        rafRef.current = null;

        const nextQueued = queuedFacingRef.current;
        if (nextQueued && nextQueued !== target) {
          queuedFacingRef.current = null;
          runTurnTo(nextQueued);
        } else {
          queuedFacingRef.current = null;
          setIsTurning(false);
          onTurnChangeRef.current?.(false);
        }
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    if (!enableTurnaround) {
      currentFrameRef.current = FACING_FRAME[facing];
      setSettledFacing(facing);
      return;
    }
    if (turningRef.current) {
      queuedFacingRef.current = facing;
      return;
    }
    if (facing !== settledFacing) {
      runTurnTo(facing);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facing, enableTurnaround]);

  useEffect(() => {
    if (!isTurning && enableTurnaround && atlasImgRef.current) {
      atlasImgRef.current.style.transform = frameTransformCss(FACING_FRAME[settledFacing]);
    }
  }, [settledFacing, isTurning, enableTurnaround]);

  const talkNorm = Math.max(0, Math.min(100, mouthOpen)) / 100;
  const paused = !isVisible || !tabVisible;

  // Resolve active lip-sync viseme (prefer explicit text-synced viseme; fallback to RMS mouthOpen)
  const fallbackLip = viseme === undefined ? visemeFromMouthOpen(mouthOpen) : null;
  const activeViseme: MascotViseme = viseme ?? fallbackLip?.viseme ?? "rest";
  const activeJawScale: number = jawScale ?? fallbackLip?.jawScale ?? 1;

  // Lookup directional Phase 1 pose (speaking / listening / thinking on front or left)
  const directionalPose =
    !isTurning && settledFacing !== "right" && mood !== "idle"
      ? DIRECTIONAL_POSES[settledFacing]?.[mood] ?? null
      : null;

  const showDirectionalPose = Boolean(directionalPose);
  const showAtlas =
    !showDirectionalPose &&
    (isTurning || settledFacing !== "right");
  const showRightRig = !showDirectionalPose && !showAtlas && mood === "idle";
  const showRightFullPose = !showDirectionalPose && !showAtlas && mood !== "idle";

  const handleTap = () => {
    if (mood !== "idle" || isTurning) return;
    setTapped(false);
    requestAnimationFrame(() => setTapped(true));
  };

  const settledAnimClass = getDirectionalAnimClass(mood, settledFacing);

  return (
    <div
      ref={rootRef}
      style={{ containerType: "size" }}
      className={`bunny-rig-root relative w-full h-full flex items-center justify-center select-none ${
        paused ? "bunny-rig-paused" : ""
      } ${className}`}
    >
      {/* Hidden SVG filter for pure horizontal (X-only) cinema shutter motion blur during turns */}
      {enableTurnaround && (
        <svg width="0" height="0" aria-hidden="true" className="absolute pointer-events-none">
          <defs>
            <filter id={blurFilterId} x="-15%" y="-5%" width="130%" height="110%">
              <feGaussianBlur ref={blurNodeRef} in="SourceGraphic" stdDeviation="0 0" />
            </filter>
          </defs>
        </svg>
      )}

      {/* Bulletproof 260x512 contain-box (zero stretch at any viewport ratio, SSR frame-0!) */}
      <div
        onClick={handleTap}
        style={{
          width: "min(100cqw, 100cqh * 260 / 512)",
          height: "min(100cqh, 100cqw * 512 / 260)",
        }}
        className={`relative shrink-0 ${mood === "idle" && !isTurning ? "cursor-pointer" : ""}`}
      >
        {/* Subtle optional mic listening halo (works in all 3 facing zones!) */}
        {isMicActive && (
          <svg
            viewBox="0 0 260 512"
            aria-hidden="true"
            className="absolute inset-0 w-full h-full pointer-events-none z-0 bunny-anim-mic-pulse"
          >
            <circle cx="130" cy="146" r="108" fill="rgba(251,146,60,0.12)" stroke="rgba(251,146,60,0.8)" strokeWidth="5" />
            <circle cx="130" cy="146" r="126" fill="rgba(249,115,22,0.05)" stroke="rgba(253,186,116,0.55)" strokeWidth="3" />
          </svg>
        )}

        {/* 1) 17-frame zero-ghosting turnaround atlas (mounted whenever turnaround enabled OR viewing front/left) */}
        {(enableTurnaround || settledFacing !== "right") && (
          <div
            ref={hopRef}
            style={{ transformOrigin: "50% 96.73%" }}
            className={`absolute inset-0 z-20 ${showAtlas ? "opacity-100" : "opacity-0 pointer-events-none"}`}
            aria-hidden={!showAtlas}
          >
            <div
              ref={turnArcRef}
              style={{ transformOrigin: "50% 55%" }}
              className="absolute inset-0"
            >
              <div
                onAnimationEnd={() => setTapped(false)}
                style={{ transformOrigin: "50% 96.73%" }}
                className={`absolute inset-0 ${tapped && !isTurning ? "bunny-anim-tap-perk" : ""}`}
              >
                <div
                  style={{
                    transformOrigin: "50% 96.73%",
                    transform:
                      !isTurning && mood === "speaking" && talkNorm > 0.01
                        ? `translate3d(0, ${(-talkNorm * 0.68).toFixed(3)}%, 0) rotate(${(talkNorm * 1.03).toFixed(3)}deg)`
                        : undefined,
                    transition: "transform 85ms linear",
                  }}
                  className={`absolute inset-0 ${!isTurning ? settledAnimClass : ""}`}
                >
                  {/* Separate silhouette drop-shadow wrapper from overflow-hidden crop window */}
                  <div
                    className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 pointer-events-none"
                    style={{
                      width: `${TURN_WINDOW_WIDTH_PCT.toFixed(4)}%`,
                      ...shadowStyle,
                    }}
                  >
                    <div className="absolute inset-0 overflow-hidden pointer-events-none">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        ref={atlasImgRef}
                        src={TURN_ATLAS_URL}
                        alt="Hello Pizza AI Host"
                        draggable={false}
                        decoding="async"
                        className="absolute top-0 left-0 max-w-none pointer-events-none"
                        style={{
                          width: `${TURN_COLS * 100}%`,
                          height: `${TURN_ROWS * 100}%`,
                          transform: frameTransformCss(FACING_FRAME[settledFacing]),
                          willChange: "transform",
                        }}
                      />
                    </div>
                  </div>

                  {/* Live lip-sync rides INSIDE the breathing/speaking transform wrapper so lips stay skull-locked! */}
                  {showAtlas && !isTurning && (settledFacing === "front" || settledFacing === "left") && (
                    <BunnyMouthOverlay
                      faceId={settledFacing === "front" ? "idle_front" : "idle_left"}
                      viseme={activeViseme}
                      jawScale={activeJawScale}
                    />
                  )}
                </div>

                {/* Outgoing mood pose fade-out during first 34% of turn (never hard-snaps!) */}
                {outgoingPoseSnap && isTurning && (
                  <div ref={outgoingFadeRef} className="absolute inset-0 z-30 pointer-events-none">
                    {outgoingPoseSnap.facing === "right" ? (
                      <FullPoseLayer
                        mood={outgoingPoseSnap.mood}
                        talkNorm={talkNorm}
                        shadowStyle={shadowStyle}
                        viseme="rest"
                        jawScale={1}
                      />
                    ) : (
                      DIRECTIONAL_POSES[outgoingPoseSnap.facing]?.[outgoingPoseSnap.mood] && (
                        <DirectionalPoseLayer
                          meta={DIRECTIONAL_POSES[outgoingPoseSnap.facing][outgoingPoseSnap.mood]!}
                          facing={outgoingPoseSnap.facing}
                          mood={outgoingPoseSnap.mood}
                          talkNorm={talkNorm}
                          shadowStyle={shadowStyle}
                          viseme="rest"
                          jawScale={1}
                          showAccents={false}
                        />
                      )
                    )}
                  </div>
                )}

                {/* Incoming mood pose fade-in during final 34% of turn (lands straight in mood!) */}
                {incomingPoseSnap && isTurning && (
                  <div
                    ref={incomingFadeRef}
                    style={{ opacity: 0 }}
                    className="absolute inset-0 z-30 pointer-events-none"
                  >
                    {DIRECTIONAL_POSES[incomingPoseSnap.facing]?.[incomingPoseSnap.mood] && (
                      <DirectionalPoseLayer
                        meta={DIRECTIONAL_POSES[incomingPoseSnap.facing][incomingPoseSnap.mood]!}
                        facing={incomingPoseSnap.facing}
                        mood={incomingPoseSnap.mood}
                        talkNorm={talkNorm}
                        shadowStyle={shadowStyle}
                        viseme="rest"
                        jawScale={1}
                        showAccents={false}
                      />
                    )}
                  </div>
                )}

                {showAtlas && !isTurning && <MoodVectorAccents mood={mood} facing={settledFacing} />}
              </div>
            </div>
          </div>
        )}

        {/* 1b) Directional Phase 1 pose (speaking / listening / thinking on front & left!) */}
        {directionalPose && mood !== "idle" && settledFacing !== "right" && (
          <DirectionalPoseLayer
            meta={directionalPose}
            facing={settledFacing}
            mood={mood}
            talkNorm={talkNorm}
            shadowStyle={shadowStyle}
            viseme={activeViseme}
            jawScale={activeJawScale}
            showAccents
          />
        )}

        {/* 2) Full 6-part live animated idle rig (default & right-facing zone!) */}
        {showRightRig && (
          <div
            className="absolute inset-0 z-10"
            style={{ transformOrigin: "50% 96.875%" }}
          >
            <div
              onAnimationEnd={() => setTapped(false)}
              style={{ transformOrigin: "50% 96.875%" }}
              className={`absolute inset-0 ${tapped ? "bunny-anim-tap-perk" : ""}`}
            >
              <div
                style={{ transformOrigin: "50% 96.875%" }}
                className="absolute inset-0 bunny-anim-idle-breathe"
              >
                <div
                  style={{ transformOrigin: "65.3846% 43.5547%" }}
                  className="absolute inset-0 z-10 bunny-anim-present-arm"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`${BUNNY_BASE}/present_arm.webp`}
                    alt=""
                    draggable={false}
                    decoding="async"
                    fetchPriority="high"
                    className="absolute max-w-none pointer-events-none"
                    style={{ left: "56.4385%", top: "34.1309%", width: "31.8783%", height: "16.2679%", ...shadowStyle }}
                  />
                </div>

                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`${BUNNY_BASE}/body_base.webp`}
                  alt="Hello Pizza AI Host"
                  draggable={false}
                  decoding="async"
                  fetchPriority="high"
                  className="absolute z-20 max-w-none pointer-events-none"
                  style={{ left: "11.6827%", top: "27.9902%", width: "60.1448%", height: "69.2185%", ...shadowStyle }}
                />

                <div
                  className="absolute inset-0 z-30"
                  style={{
                    transformOrigin: "45.7692% 40.2344%",
                    transform:
                      talkNorm > 0.01
                        ? `translate3d(0, ${(-talkNorm * 0.49).toFixed(3)}%, 0) rotate(${(talkNorm * 1.26).toFixed(3)}deg)`
                        : undefined,
                    transition: "transform 90ms linear",
                  }}
                >
                  <div
                    style={{ transformOrigin: "45.7692% 40.2344%" }}
                    className="absolute inset-0 bunny-anim-head-float"
                  >
                    <div
                      style={{ transformOrigin: "26.9231% 26.9531%" }}
                      className="absolute inset-0 z-10 bunny-anim-ponytail"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`${BUNNY_BASE}/ponytail.webp`}
                        alt=""
                        draggable={false}
                        decoding="async"
                        fetchPriority="high"
                        className="absolute max-w-none pointer-events-none"
                        style={{ left: "11.6827%", top: "23.8437%", width: "24.8117%", height: "19.0590%" }}
                      />
                    </div>

                    <div
                      style={{ transformOrigin: "51.9231% 14.2578%" }}
                      className="absolute inset-0 z-20 bunny-anim-right-ear"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`${BUNNY_BASE}/right_ear.webp`}
                        alt=""
                        draggable={false}
                        decoding="async"
                        fetchPriority="high"
                        className="absolute max-w-none pointer-events-none"
                        style={{ left: "41.8346%", top: "7.4160%", width: "37.8457%", height: "11.2440%" }}
                      />
                    </div>

                    <div
                      style={{ transformOrigin: "33.4615% 14.8438%" }}
                      className="absolute inset-0 z-30 bunny-anim-left-ear"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`${BUNNY_BASE}/left_ear.webp`}
                        alt=""
                        draggable={false}
                        decoding="async"
                        fetchPriority="high"
                        className="absolute max-w-none pointer-events-none"
                        style={{ left: "20.7904%", top: "2.7910%", width: "22.4561%", height: "17.2249%" }}
                      />
                    </div>

                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`${BUNNY_BASE}/head_face.webp`}
                      alt=""
                      draggable={false}
                      decoding="async"
                      fetchPriority="high"
                      className="absolute z-40 max-w-none pointer-events-none"
                      style={{ left: "12.6250%", top: "12.6797%", width: "55.1196%", height: "26.3955%", ...shadowStyle }}
                    />

                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`${BUNNY_BASE}/closed_eyes.webp`}
                      alt=""
                      draggable={false}
                      decoding="async"
                      fetchPriority="high"
                      className="absolute z-50 max-w-none pointer-events-none opacity-0 bunny-anim-blink"
                      style={{ left: "32.5692%", top: "23.6045%", width: "30.7790%", height: "6.8581%" }}
                    />

                    {/* Live lip-sync mouth rides inside .bunny-anim-head-float (exact skull lock!) */}
                    <BunnyMouthOverlay
                      faceId="idle_right"
                      viseme={activeViseme}
                      jawScale={activeJawScale}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 3) Other 8 right-facing full moods */}
        {showRightFullPose && (
          <FullPoseLayer
            mood={mood as Exclude<MascotMood, "idle">}
            talkNorm={talkNorm}
            shadowStyle={shadowStyle}
            viseme={activeViseme}
            jawScale={activeJawScale}
          />
        )}
      </div>
    </div>
  );
}

function MoodVectorAccents({
  mood,
  facing = "right",
}: {
  mood: MascotMood;
  facing?: BunnyFacing;
}) {
  // Mirror floating thinking dots & surprise rays cleanly into open space for right/front/left!
  const flipAccents = facing === "left";
  if (mood === "thinking") {
    return (
      <svg viewBox="0 0 260 512" aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none z-20">
        <g transform={flipAccents ? "translate(260 0) scale(-1 1)" : undefined}>
          <circle cx={facing === "front" ? 204 : 212} cy="74" r="3.5" fill="#F59E0B" className="bunny-anim-dot" />
          <circle cx={facing === "front" ? 216 : 224} cy="66" r="4.75" fill="#FDE047" style={{ animationDelay: "0.26s" }} className="bunny-anim-dot" />
          <circle cx={facing === "front" ? 230 : 238} cy="57" r="6" fill="#FEF3C7" style={{ animationDelay: "0.52s" }} className="bunny-anim-dot" />
        </g>
      </svg>
    );
  }
  if (mood === "happy_cart") {
    return (
      <svg viewBox="0 0 260 512" aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none z-20 bunny-anim-sparkle-float">
        <FourPointStar cx={22} cy={95} r={11} fill="#FDE047" />
        <FourPointStar cx={223} cy={52} r={10} fill="#F59E0B" />
        <FourPointStar cx={31} cy={137} r={7} fill="#FEF3C7" />
        <circle cx="222" cy="149" r="3.5" fill="#FB923C" />
      </svg>
    );
  }
  if (mood === "order_confirmed") {
    return (
      <svg viewBox="0 0 260 512" aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none z-20">
        <g style={{ transformOrigin: "130px 154px" }} className="bunny-anim-sparkle-twinkle">
          <FourPointStar cx={22.1} cy={162.6} r={12.1} fill="#FDE047" />
          <FourPointStar cx={232.3} cy={128.2} r={13} fill="#FACC15" />
          <FourPointStar cx={238.8} cy={160.7} r={9.3} fill="#FDE047" />
        </g>
      </svg>
    );
  }
  if (mood === "confused") {
    return (
      <svg viewBox="0 0 260 512" aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none z-20">
        <g transform={flipAccents ? "translate(260 0) scale(-1 1)" : undefined}>
          <g style={{ transformOrigin: "220px 116px" }} className="bunny-anim-surprise-rays">
            <polygon points="215,120 229,91 238,96 219,122" fill="#FACC15" stroke="#F59E0B" strokeWidth="1.25" strokeLinejoin="round" />
            <polygon points="221,128 249,119 251,129 222,132" fill="#FDE047" stroke="#F59E0B" strokeWidth="1.25" strokeLinejoin="round" />
          </g>
        </g>
      </svg>
    );
  }
  return null;
}

function DirectionalPoseLayer({
  meta,
  facing,
  mood,
  talkNorm,
  shadowStyle,
  viseme,
  jawScale,
  showAccents,
}: {
  meta: DirectionalPoseMeta;
  facing: Exclude<BunnyFacing, "right">;
  mood: Exclude<MascotMood, "idle">;
  talkNorm: number;
  shadowStyle?: React.CSSProperties;
  viseme: MascotViseme;
  jawScale: number;
  showAccents: boolean;
}) {
  // Mirror speaking talkNorm tilt so she always leans toward the user/room center!
  const talkTiltDeg = facing === "left" ? -talkNorm * 1.03 : facing === "front" ? 0 : talkNorm * 1.03;
  return (
    <div
      key={meta.src}
      style={{ transformOrigin: "50% 96.73%" }}
      className={`absolute inset-0 z-20 ${meta.animClass}`}
    >
      <div
        className="absolute inset-0"
        style={{
          transformOrigin: "50% 96.73%",
          transform:
            mood === "speaking" && talkNorm > 0.01
              ? `translate3d(0, ${(-talkNorm * 0.68).toFixed(3)}%, 0) rotate(${talkTiltDeg.toFixed(3)}deg)`
              : undefined,
          transition: "transform 85ms linear",
        }}
      >
        <div
          className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 pointer-events-none"
          style={{ width: `${TURN_WINDOW_WIDTH_PCT.toFixed(4)}%` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={meta.src}
            alt={meta.alt}
            draggable={false}
            decoding="async"
            fetchPriority="high"
            className="w-full h-full max-w-none pointer-events-none"
            style={shadowStyle}
          />
        </div>
        <BunnyMouthOverlay
          faceId={meta.mouthFaceId}
          viseme={viseme}
          jawScale={jawScale}
        />
      </div>

      {showAccents && <MoodVectorAccents mood={mood} facing={facing} />}
    </div>
  );
}

function FullPoseLayer({
  mood,
  talkNorm,
  shadowStyle,
  viseme,
  jawScale,
}: {
  mood: Exclude<MascotMood, "idle">;
  talkNorm: number;
  shadowStyle?: React.CSSProperties;
  viseme: MascotViseme;
  jawScale: number;
}) {
  const meta = FULL_POSE_META[mood];

  return (
    <div
      key={mood}
      style={{ transformOrigin: "50% 96.875%" }}
      className={`absolute inset-0 ${meta.animClass}`}
    >
      <div
        className="absolute inset-0"
        style={{
          transformOrigin: "50% 96.875%",
          transform:
            mood === "speaking" && talkNorm > 0.01
              ? `translate3d(0, ${(-talkNorm * 0.68).toFixed(3)}%, 0) rotate(${(talkNorm * 1.03).toFixed(3)}deg)`
              : undefined,
          transition: "transform 85ms linear",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={meta.src}
          alt={meta.alt}
          draggable={false}
          decoding="async"
          fetchPriority="high"
          className="absolute max-w-none pointer-events-none"
          style={{
            left: meta.left,
            top: meta.top,
            width: meta.width,
            height: meta.height,
            ...shadowStyle,
          }}
        />
        <BunnyMouthOverlay
          faceId={MOOD_TO_MOUTH_FACE[mood]}
          viseme={viseme}
          jawScale={jawScale}
        />
      </div>

      <MoodVectorAccents mood={mood} />
    </div>
  );
}
