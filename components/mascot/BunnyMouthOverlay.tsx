"use client";

import type { MascotViseme } from "@/lib/mascot-ui/textVisemeSync";

export type BunnyMouthFaceId =
  | "idle_right"
  | "greeting"
  | "listening"
  | "thinking"
  | "speaking"
  | "happy_cart"
  | "excited"
  | "confused"
  | "offline"
  | "idle_front"
  | "idle_left"
  | "speaking_front"
  | "speaking_left"
  | "listening_front"
  | "listening_left"
  | "thinking_front"
  | "thinking_left"
  | "greeting_left"
  | "happy_cart_left"
  | "greeting_front"
  | "happy_cart_front"
  | "order_confirmed_left"
  | "confused_left"
  | "error_offline_left"
  | "order_confirmed_front"
  | "confused_front"
  | "error_offline_front";

interface MouthRowMeta {
  row: number;
  cx: number;
  cy: number;
}

// Cache-busted 27-row atlas (640x2916 WebP, 5 cols x 27 rows — all 9 moods x 3 angles complete!)
export const VISEME_ATLAS_URL = "/mascot/bunny/mouth_visemes_atlas.webp?v=24";
const ATLAS_COLS = 5;
const ATLAS_ROWS = 27;
const PATCH_STAGE_W = 64;
const PATCH_STAGE_H = 54;

const VISEME_COL: Record<Exclude<MascotViseme, "rest">, number> = {
  closed: 0,
  fv: 1,
  ee: 2,
  oo: 3,
  aa: 4,
};

const MOUTH_ROWS: Record<BunnyMouthFaceId, MouthRowMeta> = {
  idle_right:      { row: 0,  cx: 131.5, cy: 168.0 },
  greeting:        { row: 1,  cx: 136.5, cy: 174.5 },
  listening:       { row: 2,  cx: 151.0, cy: 183.5 },
  thinking:        { row: 3,  cx: 151.5, cy: 163.5 },
  speaking:        { row: 4,  cx: 138.0, cy: 180.0 },
  happy_cart:      { row: 5,  cx: 142.0, cy: 173.5 },
  excited:         { row: 6,  cx: 147.0, cy: 217.5 },
  confused:        { row: 7,  cx: 143.0, cy: 195.5 },
  offline:         { row: 8,  cx: 148.0, cy: 167.0 },
  idle_front:      { row: 9,  cx: 130.0, cy: 174.0 },
  idle_left:       { row: 10, cx: 121.0, cy: 171.5 },
  speaking_front:  { row: 11, cx: 130.0, cy: 176.5 },
  speaking_left:   { row: 12, cx: 121.0, cy: 174.5 },
  listening_front: { row: 13, cx: 110.0, cy: 191.0 },
  listening_left:  { row: 14, cx: 77.0,  cy: 191.0 },
  thinking_front:  { row: 15, cx: 130.0, cy: 174.0 },
  thinking_left:   { row: 16, cx: 114.5, cy: 168.5 },
  greeting_left:    { row: 17, cx: 123.5, cy: 174.5 },
  happy_cart_left:  { row: 18, cx: 118.0, cy: 173.5 },
  greeting_front:       { row: 19, cx: 145.0, cy: 173.5 },
  happy_cart_front:     { row: 20, cx: 143.0, cy: 168.5 },
  order_confirmed_left:  { row: 21, cx: 113.0, cy: 217.5 },
  confused_left:         { row: 22, cx: 117.0, cy: 195.5 },
  error_offline_left:    { row: 23, cx: 112.0, cy: 167.0 },
  order_confirmed_front: { row: 24, cx: 143.0, cy: 181.5 },
  confused_front:        { row: 25, cx: 136.5, cy: 200.5 },
  error_offline_front:   { row: 26, cx: 151.5, cy: 172.0 },
};

interface BunnyMouthOverlayProps {
  faceId: BunnyMouthFaceId;
  viseme: MascotViseme;
  /** Kept for API compatibility; jaw/chin contour stays 100% locked (no vertical jaw drop). */
  jawScale?: number;
}

/**
 * Photoreal Live2D-style pixel-preserving mouth overlay for all 17 Bunny views.
 * - Keeps 100% of her sculpted "inverted W" upper lip, philtrum, cheeks, and dimples intact.
 * - ZERO vertical scaleY jaw drop: chin & jawline stay rock-solid while speaking!
 */
export default function BunnyMouthOverlay({
  faceId,
  viseme,
}: BunnyMouthOverlayProps) {
  if (viseme === "rest") return null;

  const meta = MOUTH_ROWS[faceId];
  const col = VISEME_COL[viseme];

  const leftPct = ((meta.cx - PATCH_STAGE_W / 2) / 260) * 100;
  const topPct = ((meta.cy - PATCH_STAGE_H / 2) / 512) * 100;
  const widthPct = (PATCH_STAGE_W / 260) * 100;
  const heightPct = (PATCH_STAGE_H / 512) * 100;

  const tx = -(col * (100 / ATLAS_COLS));
  const ty = -(meta.row * (100 / ATLAS_ROWS));

  return (
    <div
      aria-hidden="true"
      className="absolute overflow-hidden pointer-events-none z-[45]"
      style={{
        left: `${leftPct.toFixed(4)}%`,
        top: `${topPct.toFixed(4)}%`,
        width: `${widthPct.toFixed(4)}%`,
        height: `${heightPct.toFixed(4)}%`,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={VISEME_ATLAS_URL}
        alt=""
        draggable={false}
        decoding="async"
        className="absolute top-0 left-0 max-w-none pointer-events-none"
        style={{
          width: `${ATLAS_COLS * 100}%`,
          height: `${ATLAS_ROWS * 100}%`,
          transform: `translate3d(${tx.toFixed(4)}%, ${ty.toFixed(4)}%, 0)`,
        }}
      />
    </div>
  );
}
