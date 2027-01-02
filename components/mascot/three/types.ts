import type { MascotMood } from "@/types/mascot";
import type { VoicePhase } from "@/lib/mascot/voiceEngine";

export type Mascot3DMood = MascotMood | "presenting";

export type { VoicePhase };

export interface MascotTtsBands {
  /** Low-mid speech band (300–1200 Hz, vowel openness 0..1). */
  low: number;
  /** High-mid speech band (1200–3400 Hz, consonant crispness 0..1). */
  high: number;
}

export interface Mascot3DAudioLevels {
  /** Real-time TTS speech output amplitude (0..1), read inside rAF (zero React re-renders). */
  getTtsLevel: () => number;
  /** Real-time microphone input amplitude (0..1), read inside rAF (zero React re-renders). */
  getMicLevel: () => number;
  /** Optional multi-band TTS frequency split for expressive vowel/consonant 60 FPS lip-sync. */
  getTtsBands?: () => MascotTtsBands;
}

export interface Mascot3DCanvasProps {
  mood: Mascot3DMood;
  voicePhase: VoicePhase;
  isActive: boolean;
  /** Slight horizontal gaze bias (-1 = look left toward customization cards, 0 = center/user). */
  lookAtX?: number;
  audioLevels: Mascot3DAudioLevels;
  onTap: () => void;
  onDoubleTap: () => void;
  /** Optional override path for a custom GLB model (defaults to /mascot/mascot.glb probe). */
  modelUrl?: string;
}

export interface Mascot3DAnimState {
  resolvedMood: Mascot3DMood;
  isSpeakingLipSync: boolean;
  mouthOpen: number;
  bobY: number;
  bodyTiltZ: number;
  headYaw: number;
  headPitch: number;
  headRoll: number;
  leftArmX: number;
  leftArmZ: number;
  rightArmX: number;
  rightArmZ: number;
  ringScale: number;
  ringOpacity: number;
  thoughtOpacity: number;
  sparkleActive: boolean;
}
