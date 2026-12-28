"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { MascotStageProps } from "@/types/mascot";
import PizzoBotSvg from "./PizzoBotSvg";
import { MASCOT_MOOD_MAP } from "@/lib/mascot-ui/moodMeta";

const RIVE_ASSET_URL = "/mascot/hello-pizza-mascot.riv";

const RiveMascotCanvas = dynamic(() => import("./RiveMascotCanvas"), {
  ssr: false,
});

const SIZE_CLASSES: Record<NonNullable<MascotStageProps["size"]>, string> = {
  sm: "w-28 h-28",
  md: "w-40 h-40",
  lg: "w-56 h-56",
};

export default function MascotStage({
  mood,
  mouthOpen,
  isMicActive,
  useFallbackSvg = false,
  size = "md",
  className = "",
}: MascotStageProps) {
  const [riveAvailable, setRiveAvailable] = useState<boolean>(false);
  const [riveFailed, setRiveFailed] = useState<boolean>(false);

  // Check cleanly once if public/mascot/hello-pizza-mascot.riv has been dropped in.
  useEffect(() => {
    if (useFallbackSvg) {
      setRiveAvailable(false);
      return;
    }
    let active = true;
    fetch(RIVE_ASSET_URL, { method: "HEAD" })
      .then((res) => {
        if (active && res.ok) {
          setRiveAvailable(true);
          setRiveFailed(false);
        }
      })
      .catch(() => {
        if (active) setRiveAvailable(false);
      });
    return () => {
      active = false;
    };
  }, [useFallbackSvg]);

  const shouldRenderRive = !useFallbackSvg && riveAvailable && !riveFailed;
  const moodMeta = MASCOT_MOOD_MAP[mood];

  return (
    <div
      className={`relative flex items-center justify-center mx-auto ${SIZE_CLASSES[size]} ${className}`}
    >
      {/* Subtle mood aura glow */}
      <div
        className={`absolute inset-2 rounded-full blur-xl transition-colors duration-300 pointer-events-none ${moodMeta.auraClass}`}
      />

      {shouldRenderRive ? (
        <RiveMascotCanvas
          src={RIVE_ASSET_URL}
          mood={mood}
          mouthOpen={mouthOpen}
          isMicActive={isMicActive}
          onLoadError={() => setRiveFailed(true)}
          className="relative z-10"
        />
      ) : (
        <PizzoBotSvg
          mood={mood}
          mouthOpen={mouthOpen}
          isMicActive={isMicActive}
          className="relative z-10 w-full h-full"
        />
      )}
    </div>
  );
}
