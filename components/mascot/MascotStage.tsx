"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import type { MascotStageProps } from "@/types/mascot";
import PizzoBotSvg from "./PizzoBotSvg";

const RIVE_ASSET_URL = "/mascot/hello-pizza-mascot.riv";

const RiveMascotCanvas = dynamic(() => import("./RiveMascotCanvas"), {
  ssr: false,
});

// Cache HEAD check once per page load to avoid duplicate probes across overlays / StrictMode.
let riveAssetProbe: Promise<boolean> | null = null;
function checkRiveAssetAvailable(): Promise<boolean> {
  if (!riveAssetProbe) {
    riveAssetProbe = fetch(RIVE_ASSET_URL, { method: "HEAD" })
      .then((res) => res.ok)
      .catch(() => false);
  }
  return riveAssetProbe;
}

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
  const [riveAvailable, setRiveAvailable] = useState(false);
  const [riveReady, setRiveReady] = useState(false);
  const [riveFailed, setRiveFailed] = useState(false);

  useEffect(() => {
    if (useFallbackSvg) {
      setRiveAvailable(false);
      setRiveReady(false);
      return;
    }
    let active = true;
    checkRiveAssetAvailable().then((ok) => {
      if (active) {
        setRiveAvailable(ok);
        if (!ok) setRiveReady(false);
      }
    });
    return () => {
      active = false;
    };
  }, [useFallbackSvg]);

  const mountRive = !useFallbackSvg && riveAvailable && !riveFailed;

  return (
    <div
      className={`relative flex items-center justify-center mx-auto ${SIZE_CLASSES[size]} ${className}`}
    >
      {/* Keep crisp SVG visible while Rive WASM initializes so there is zero black-square flash */}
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
          src={RIVE_ASSET_URL}
          mood={mood}
          mouthOpen={mouthOpen}
          isMicActive={isMicActive}
          onLoad={() => {
            // Wait two animation frames so Rive paints its first real frame before revealing canvas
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
