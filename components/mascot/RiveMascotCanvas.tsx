"use client";

import { useEffect } from "react";
import { useRive, useStateMachineInput, Layout, Fit, Alignment } from "@rive-app/react-canvas";
import { MASCOT_MOOD_INDEX, type MascotMood } from "@/types/mascot";

const ARTBOARD_NAME = "HelloPizzaMascot";
const STATE_MACHINE_NAME = "MascotStateMachine";

interface RiveMascotCanvasProps {
  src: string;
  mood: MascotMood;
  mouthOpen: number;
  isMicActive: boolean;
  onLoad?: () => void;
  onLoadError?: () => void;
  className?: string;
}

export default function RiveMascotCanvas({
  src,
  mood,
  mouthOpen,
  isMicActive,
  onLoad,
  onLoadError,
  className = "",
}: RiveMascotCanvasProps) {
  const { rive, RiveComponent } = useRive({
    src,
    artboard: ARTBOARD_NAME,
    stateMachines: STATE_MACHINE_NAME,
    autoplay: true,
    layout: new Layout({
      fit: Fit.Contain,
      alignment: Alignment.Center,
    }),
    onLoad: () => {
      onLoad?.();
    },
    onLoadError: () => {
      onLoadError?.();
    },
  });

  const moodInput = useStateMachineInput(rive, STATE_MACHINE_NAME, "mood");
  const mouthInput = useStateMachineInput(rive, STATE_MACHINE_NAME, "mouthOpen");
  const micInput = useStateMachineInput(rive, STATE_MACHINE_NAME, "isMicActive");
  const waveInput = useStateMachineInput(rive, STATE_MACHINE_NAME, "wave");
  const celebrateInput = useStateMachineInput(rive, STATE_MACHINE_NAME, "celebrate");

  useEffect(() => {
    try {
      if (moodInput) {
        moodInput.value = MASCOT_MOOD_INDEX[mood];
      }
      if (mood === "greeting" && waveInput) {
        waveInput.fire();
      }
      if (mood === "happy_cart" && celebrateInput) {
        celebrateInput.fire();
      }
    } catch {
      // Ignore disposed WASM input handle during HMR / unmount
    }
  }, [mood, moodInput, waveInput, celebrateInput]);

  useEffect(() => {
    try {
      if (mouthInput) {
        mouthInput.value = Math.max(0, Math.min(100, mouthOpen));
      }
    } catch {
      // Ignore disposed WASM input handle during HMR / unmount
    }
  }, [mouthOpen, mouthInput]);

  useEffect(() => {
    try {
      if (micInput) {
        micInput.value = isMicActive;
      }
    } catch {
      // Ignore disposed WASM input handle during HMR / unmount
    }
  }, [isMicActive, micInput]);

  return (
    <div className={`relative w-full h-full ${className}`}>
      <RiveComponent className="w-full h-full" />
    </div>
  );
}
