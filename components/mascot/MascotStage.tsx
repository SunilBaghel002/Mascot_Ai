"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { MascotStageProps } from "@/types/mascot";
import type { MascotViseme } from "@/lib/mascot-ui/textVisemeSync";
import BunnyMascotCanvas, { type BunnyFacing } from "./BunnyMascotCanvas";
import PizzoBotSvg from "./PizzoBotSvg";

const DEFAULT_BUNNY_ASSET_KEY = "/mascot/hello-pizza-bunny.riv";

const RiveMascotCanvas = dynamic(() => import("./RiveMascotCanvas"), {
  ssr: false,
});

const SIZE_CLASSES: Record<NonNullable<MascotStageProps["size"]>, string> = {
  sm: "w-28 h-28",
  md: "w-40 h-40",
  lg: "w-56 h-56",
};

interface MascotStageLocalProps extends MascotStageProps {
  /** Optional override for testing alternate Rive assets (e.g. /mascot/hello-pizza-mascot.riv). */
  riveSrc?: string;
  /** Optional text-synchronized viseme shape for Bunny lip-sync. */
  viseme?: MascotViseme;
  jawScale?: number;
  /** Optional 3-zone facing override (used in /mascot-preview QA). */
  facing?: BunnyFacing;
  enableTurnaround?: boolean;
}

export default function MascotStage({
  mood,
  mouthOpen,
  isMicActive,
  useFallbackSvg = false,
  size = "md",
  className = "",
  riveSrc = DEFAULT_BUNNY_ASSET_KEY,
  viseme,
  jawScale,
  facing = "right",
  enableTurnaround = false,
}: MascotStageLocalProps) {
  const [riveReady, setRiveReady] = useState(false);
  const [riveFailed, setRiveFailed] = useState(false);

  const isBunny = riveSrc.includes("bunny");

  useEffect(() => {
    setRiveFailed(false);
    setRiveReady(false);
  }, [useFallbackSvg, riveSrc]);

  // Option 1 (default for Bunny): instant zero-splash GPU-composited WebP rig (197 KB first load, 0 WASM!)
  if (isBunny && !useFallbackSvg) {
    return (
      <div
        className={`relative flex items-center justify-center mx-auto ${SIZE_CLASSES[size]} ${className}`}
      >
        <BunnyMascotCanvas
          mood={mood}
          mouthOpen={mouthOpen}
          isMicActive={isMicActive}
          viseme={viseme}
          jawScale={jawScale}
          facing={facing}
          enableTurnaround={enableTurnaround}
        />
      </div>
    );
  }

  // Fallback SVG or legacy Pizzo Bot (.riv) comparison mode
  const mountRive = !useFallbackSvg && !riveFailed;

  return (
    <div
      className={`relative flex items-center justify-center mx-auto ${SIZE_CLASSES[size]} ${className}`}
    >
      {(!mountRive || !riveReady) && (
        <PizzoBotSvg
          mood={mood}
          mouthOpen={mouthOpen}
          isMicActive={isMicActive}
          className="relative z-10 w-full h-full"
        />
      )}

      {mountRive && (
        <RiveMascotCanvas
          key={riveSrc}
          src={riveSrc}
          mood={mood}
          mouthOpen={mouthOpen}
          isMicActive={isMicActive}
          onLoad={() => {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => setRiveReady(true));
            });
          }}
          onLoadError={() => setRiveFailed(true)}
          className={`absolute inset-0 z-20 transition-opacity duration-200 ${
            riveReady ? "opacity-100" : "opacity-0 pointer-events-none"
          }`}
        />
      )}
    </div>
  );
}
