import * as THREE from "three";
import type { Mascot3DAnimState, Mascot3DMood, MascotTtsBands, VoicePhase } from "./types";

/**
 * Pure critically-damped spring oscillator (zero allocation, zero NaN)
 * for lively Pixar-style chef-hat bounce & jump squash-and-stretch.
 */
class SpringValue {
  value: number;
  velocity = 0;

  constructor(initial = 0) {
    this.value = initial;
  }

  step(target: number, dt: number, stiffness = 140, damping = 16): number {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const force = (target - this.value) * stiffness;
    this.velocity += (force - this.velocity * damping) * safeDt;
    this.value += this.velocity * safeDt;
    if (!Number.isFinite(this.value) || !Number.isFinite(this.velocity)) {
      this.value = target;
      this.velocity = 0;
    }
    return this.value;
  }

  reset(initial = 0): void {
    this.value = initial;
    this.velocity = 0;
  }
}

export interface SparkleParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  baseScale: number;
}

export interface MorphMouthBinding {
  mesh: THREE.Mesh;
  index: number;
}

export interface MascotRigRefs {
  rootGroup: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  chefHatGroup: THREE.Group;
  leftEye: THREE.Object3D;
  rightEye: THREE.Object3D;
  leftEyelid: THREE.Mesh;
  rightEyelid: THREE.Mesh;
  leftBrow: THREE.Mesh;
  rightBrow: THREE.Mesh;
  mouthGroup: THREE.Group;
  mouthOpenMesh: THREE.Mesh;
  mouthSmileMesh: THREE.Mesh;
  mouthOMesh: THREE.Mesh;
  leftArmGroup: THREE.Group;
  rightArmGroup: THREE.Group;
  shadowDisc: THREE.Mesh;
  listenRingOuter: THREE.Mesh;
  listenRingInner: THREE.Mesh;
  thoughtDots: THREE.Mesh[];
  sparkles: SparkleParticle[];
  keyLight?: THREE.DirectionalLight;
  rimLight?: THREE.DirectionalLight;
  /** Optional GLB animation support */
  mixer?: THREE.AnimationMixer;
  actions?: Partial<Record<Mascot3DMood, THREE.AnimationAction>>;
  morphMouths?: MorphMouthBinding[];
  isGlb: boolean;
}

/**
 * Exact priority resolution combining live voicePhase with backend emotional mood:
 * 1. Actively speaking user / barge-in -> listening immediately
 * 2. Waiting for STT/Gemini -> thinking
 * 3. Speaking TTS -> keep celebratory/expressive mood active WHILE lip-syncing!
 * 4. Otherwise follow backend mood.
 */
export function resolveEffectiveMood(
  voicePhase: VoicePhase,
  backendMood: Mascot3DMood
): Mascot3DMood {
  if (voicePhase === "user_speaking") return "listening";
  if (voicePhase === "thinking") return "thinking";
  if (voicePhase === "speaking") {
    if (
      backendMood === "greeting" ||
      backendMood === "happy_cart" ||
      backendMood === "order_confirmed" ||
      backendMood === "confused" ||
      backendMood === "presenting"
    ) {
      return backendMood;
    }
    return "speaking";
  }
  if (voicePhase === "listening") {
    if (
      backendMood === "happy_cart" ||
      backendMood === "order_confirmed" ||
      backendMood === "greeting" ||
      backendMood === "confused" ||
      backendMood === "presenting" ||
      backendMood === "error_offline"
    ) {
      return backendMood;
    }
    return "listening";
  }
  return backendMood;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export interface MoodAnimatorInput {
  mood: Mascot3DMood;
  voicePhase: VoicePhase;
  ttsLevel: number;
  micLevel: number;
  ttsBands?: MascotTtsBands;
  lookAtX?: number;
  hovered?: boolean;
}

export interface MascotMoodAnimator {
  update: (dtSeconds: number, input: MoodAnimatorInput) => Mascot3DAnimState;
  triggerCelebration: (mode: "happy_cart" | "order_confirmed") => void;
  reset: () => void;
}

const SPARKLE_COLORS = [0xfbbf24, 0x10b981, 0xf43f5e, 0xfef08a, 0x38bdf8];

/**
 * Smooth 60 FPS exponentially-damped procedural animator covering all 9 moods,
 * real-time audio lip-sync, mic-reactive listening rings, blinking, chef-hat
 * follow-through physics, and 3D celebration sparkles.
 */
export function createMascotMoodAnimator(rig: MascotRigRefs): MascotMoodAnimator {
  let elapsed = 0;
  let lastMood: Mascot3DMood = "idle";
  let moodAge = 0;
  let blinkTimer = 2.6;
  let blinkProgress = 0; // 0 = open, 1 = closed
  let doubleBlinkQueued = false;
  const hatSpringZ = new SpringValue(-0.14);
  const hatSpringX = new SpringValue(0);
  const squashSpringY = new SpringValue(1);
  let sparkleTimer = 0;
  let sparkleDuration = 1.2;
  let celebrationSpinRemaining = 0;
  let smoothedTts = 0;
  let smoothedLow = 0;
  let smoothedHigh = 0;
  let smoothedMic = 0;
  let activeGlbAction: THREE.AnimationAction | null = null;

  const seedSparkles = (bigBurst: boolean) => {
    sparkleDuration = bigBurst ? 2.0 : 1.2;
    sparkleTimer = sparkleDuration;
    rig.sparkles.forEach((sp, i) => {
      const angle = (i / Math.max(1, rig.sparkles.length)) * Math.PI * 2 + Math.random() * 0.4;
      const speed = (bigBurst ? 1.8 : 1.25) + Math.random() * 0.9;
      sp.mesh.position.set(
        Math.cos(angle) * 0.25,
        1.15 + Math.random() * 0.45,
        Math.sin(angle) * 0.2
      );
      sp.vel.set(
        Math.cos(angle) * speed * 0.65,
        (bigBurst ? 2.2 : 1.55) + Math.random() * 0.9,
        Math.sin(angle) * speed * 0.45
      );
      sp.spin.set(
        (Math.random() - 0.5) * 8,
        (Math.random() - 0.5) * 8,
        (Math.random() - 0.5) * 8
      );
      sp.baseScale = bigBurst ? 0.1 + Math.random() * 0.05 : 0.075 + Math.random() * 0.04;
      const mat = sp.mesh.material as THREE.MeshStandardMaterial;
      mat.color.setHex(SPARKLE_COLORS[i % SPARKLE_COLORS.length]!);
      mat.opacity = 1;
      sp.mesh.visible = true;
    });
  };

  const crossFadeGlb = (targetMood: Mascot3DMood) => {
    if (!rig.mixer || !rig.actions) return;
    const nextAction = rig.actions[targetMood] ?? rig.actions.idle;
    if (!nextAction || nextAction === activeGlbAction) return;
    nextAction.reset().fadeIn(0.22).play();
    activeGlbAction?.fadeOut(0.22);
    activeGlbAction = nextAction;
  };

  const update = (rawDt: number, input: MoodAnimatorInput): Mascot3DAnimState => {
    const dt = Math.min(0.05, Math.max(0.001, Number.isFinite(rawDt) ? rawDt : 0.016));
    elapsed += dt;
    moodAge += dt;

    const resolvedMood = resolveEffectiveMood(input.voicePhase, input.mood);
    const isSpeakingLipSync = input.voicePhase === "speaking";
    const ttsRaw = clamp01(input.ttsLevel);
    const lowRaw = clamp01(input.ttsBands?.low ?? ttsRaw);
    const highRaw = clamp01(input.ttsBands?.high ?? ttsRaw * 0.75);
    const micRaw = clamp01(input.micLevel);
    const lookBias = Number.isFinite(input.lookAtX) ? Math.max(-1, Math.min(1, input.lookAtX!)) : 0;

    // Fast attack / smooth release for responsive 60 FPS multi-band mouth & mic ring
    smoothedTts = THREE.MathUtils.damp(
      smoothedTts,
      isSpeakingLipSync ? ttsRaw : 0,
      ttsRaw > smoothedTts ? 28 : 14,
      dt
    );
    smoothedLow = THREE.MathUtils.damp(
      smoothedLow,
      isSpeakingLipSync ? lowRaw : 0,
      lowRaw > smoothedLow ? 28 : 14,
      dt
    );
    smoothedHigh = THREE.MathUtils.damp(
      smoothedHigh,
      isSpeakingLipSync ? highRaw : 0,
      highRaw > smoothedHigh ? 26 : 14,
      dt
    );
    smoothedMic = THREE.MathUtils.damp(
      smoothedMic,
      micRaw,
      micRaw > smoothedMic ? 20 : 9,
      dt
    );

    if (resolvedMood !== lastMood) {
      lastMood = resolvedMood;
      moodAge = 0;
      crossFadeGlb(resolvedMood);
      if (resolvedMood === "happy_cart") {
        seedSparkles(false);
      } else if (resolvedMood === "order_confirmed") {
        seedSparkles(true);
        celebrationSpinRemaining = Math.PI * 2;
      }
    }

    if (rig.mixer) {
      rig.mixer.update(dt);
    }

    // Natural random eye blinking with occasional lifelike double-blink (every 2.5 - 5.0 seconds)
    blinkTimer -= dt;
    if (blinkTimer <= 0) {
      blinkProgress = 1.0;
      if (doubleBlinkQueued) {
        doubleBlinkQueued = false;
        blinkTimer = 2.8 + Math.random() * 2.2;
      } else if (Math.random() < 0.28) {
        doubleBlinkQueued = true;
        blinkTimer = 0.26;
      } else {
        blinkTimer = 2.6 + Math.random() * 2.4;
      }
    }
    if (blinkProgress > 0) {
      blinkProgress = Math.max(0, blinkProgress - dt * 7.5);
    }
    const blinkAmount = Math.sin(blinkProgress * Math.PI);

    // ── Target Pose Choreography (all 9 moods) ──
    let targetY = Math.sin(elapsed * 2.4) * 0.045;
    let targetScaleX = 1 + Math.sin(elapsed * 2.4) * 0.015;
    let targetScaleY = 1 - Math.sin(elapsed * 2.4) * 0.015;
    let targetBodyTiltZ = Math.sin(elapsed * 1.1) * 0.025;
    let targetBodyPitchX = 0;
    let targetHeadYaw = lookBias * 0.28 + Math.sin(elapsed * 0.8) * 0.08;
    let targetHeadPitch = Math.sin(elapsed * 1.3) * 0.03;
    let targetHeadRoll = Math.sin(elapsed * 1.1) * 0.04;
    let targetLeftArmX = 0.08;
    let targetLeftArmZ = 0.35;
    let targetRightArmX = 0.08;
    let targetRightArmZ = -0.35;
    let targetLeftBrowZ = 0.08;
    let targetLeftBrowY = 0;
    let targetRightBrowZ = -0.08;
    let targetRightBrowY = 0;
    let targetLidClose = blinkAmount;
    let targetMouthMode: "smile" | "open" | "o" = "smile";
    let targetRingScale = input.hovered ? 1.12 : 0.96;
    let targetRingOpacity = input.hovered ? 0.35 : 0.14;
    let targetRingColor = 0xf59e0b;
    let targetThoughtOpacity = 0;
    let targetKeyIntensity = 1.65;

    switch (resolvedMood) {
      case "idle":
        targetY = Math.sin(elapsed * 2.0) * 0.04;
        targetLeftArmZ = 0.28 + Math.sin(elapsed * 1.8) * 0.04;
        targetRightArmZ = -0.28 - Math.sin(elapsed * 1.8) * 0.04;
        break;

      case "greeting": {
        const bounce = Math.abs(Math.sin(elapsed * 5.2)) * 0.14 * Math.exp(-moodAge * 0.55);
        targetY = bounce + Math.sin(elapsed * 3.0) * 0.04;
        targetBodyTiltZ = Math.sin(elapsed * 4.0) * 0.07;
        targetHeadRoll = 0.12;
        targetHeadPitch = Math.sin(elapsed * 6.0) * 0.05;
        // Energetic friendly right-hand wave!
        targetRightArmX = -0.35;
        targetRightArmZ = -2.35 + Math.sin(elapsed * 11.5) * 0.38;
        targetLeftArmZ = 0.42;
        targetLeftBrowY = 0.035;
        targetRightBrowY = 0.035;
        targetRingColor = 0xfbbf24;
        targetRingScale = 1.18 + Math.sin(elapsed * 4) * 0.06;
        targetRingOpacity = 0.5;
        break;
      }

      case "listening": {
        // Lean slightly forward attentively, right hand gently raised near ear
        targetBodyPitchX = 0.1 + smoothedMic * 0.06;
        targetHeadYaw = lookBias * 0.26;
        targetHeadRoll = -0.09 + Math.sin(elapsed * 2.2) * 0.03;
        targetRightArmX = -0.42;
        targetRightArmZ = -1.65 + Math.sin(elapsed * 3.2) * 0.06;
        targetLeftArmZ = 0.34;
        targetLeftBrowY = 0.03 + smoothedMic * 0.02;
        targetRightBrowY = 0.03 + smoothedMic * 0.02;
        targetRingColor = 0x10b981;
        targetRingScale = 1.08 + smoothedMic * 0.62 + Math.sin(elapsed * 4.5) * 0.04;
        targetRingOpacity = 0.42 + smoothedMic * 0.52;
        break;
      }

      case "thinking": {
        targetHeadYaw = -0.18 + Math.sin(elapsed * 1.4) * 0.08;
        targetHeadPitch = -0.14;
        targetHeadRoll = 0.14;
        targetRightArmX = -1.05;
        targetRightArmZ = -0.78 + Math.sin(elapsed * 2.5) * 0.05;
        targetLeftArmZ = 0.52;
        targetLeftBrowZ = -0.18;
        targetLeftBrowY = -0.01;
        targetRightBrowZ = 0.22;
        targetRightBrowY = 0.02;
        targetMouthMode = "o";
        targetThoughtOpacity = 1;
        targetRingColor = 0xf59e0b;
        targetRingScale = 1.04 + Math.sin(elapsed * 3) * 0.04;
        targetRingOpacity = 0.28;
        break;
      }

      case "presenting": {
        // Graceful side glance & open-palm sweep pointing left toward open Cart / Cards / Summary!
        targetY = Math.sin(elapsed * 2.5) * 0.04;
        targetBodyTiltZ = -0.06;
        targetHeadYaw = Math.min(-0.34, lookBias * 0.42);
        targetHeadRoll = 0.08;
        targetHeadPitch = Math.sin(elapsed * 3.8) * 0.04;
        // Left arm sweeps gracefully outward toward the cards/cart on the left
        targetLeftArmX = -0.58;
        targetLeftArmZ = 1.62 + Math.sin(elapsed * 3.6) * 0.14;
        targetRightArmX = -0.22;
        targetRightArmZ = -0.55;
        targetLeftBrowY = 0.03;
        targetRightBrowY = 0.03;
        targetRingColor = 0xf43f5e;
        targetRingScale = 1.12 + Math.sin(elapsed * 3.5) * 0.04;
        targetRingOpacity = 0.36;
        break;
      }

      case "speaking": {
        // Subtle expressive nods + alternating chef hand gestures while talking
        targetY = Math.sin(elapsed * 3.2) * 0.035 + smoothedTts * 0.035;
        targetHeadPitch = Math.sin(elapsed * 5.2) * 0.06 + smoothedTts * 0.05;
        targetHeadYaw = lookBias * 0.3 + Math.sin(elapsed * 2.0) * 0.08;
        targetRightArmX = -0.35 + Math.sin(elapsed * 5.8) * (0.18 + smoothedTts * 0.25);
        targetRightArmZ = -0.95 + Math.cos(elapsed * 4.4) * 0.22;
        targetLeftArmX = -0.25 + Math.cos(elapsed * 5.1) * (0.14 + smoothedTts * 0.2);
        targetLeftArmZ = 0.85 + Math.sin(elapsed * 3.9) * 0.18;
        targetRingColor = 0xf43f5e;
        targetRingScale = 1.06 + smoothedTts * 0.32;
        targetRingOpacity = 0.35 + smoothedTts * 0.4;
        break;
      }

      case "happy_cart": {
        const hop = Math.abs(Math.sin(elapsed * 6.8)) * 0.22 * Math.exp(-moodAge * 0.7);
        targetY = hop;
        targetScaleY = 1 + Math.sin(elapsed * 13.6) * 0.055 * Math.exp(-moodAge * 0.9);
        targetScaleX = 1 / targetScaleY;
        targetRightArmZ = -2.45 + Math.sin(elapsed * 10) * 0.18;
        targetRightArmX = -0.2;
        targetLeftArmZ = 2.45 - Math.sin(elapsed * 10) * 0.18;
        targetLeftArmX = -0.2;
        targetLidClose = Math.max(blinkAmount, 0.34); // Happy curved squint
        targetLeftBrowY = 0.045;
        targetRightBrowY = 0.045;
        targetRingColor = 0x10b981;
        targetRingScale = 1.38;
        targetRingOpacity = 0.65;
        break;
      }

      case "order_confirmed": {
        const bigHop = Math.abs(Math.sin(elapsed * 6.2)) * 0.34 * Math.exp(-moodAge * 0.42);
        targetY = bigHop;
        targetScaleY = 1 + Math.sin(elapsed * 12.4) * 0.075 * Math.exp(-moodAge * 0.6);
        targetScaleX = 1 / targetScaleY;
        targetRightArmZ = -2.65 + Math.sin(elapsed * 12) * 0.22;
        targetLeftArmZ = 2.65 - Math.sin(elapsed * 12) * 0.22;
        targetRightArmX = -0.25;
        targetLeftArmX = -0.25;
        targetLidClose = Math.max(blinkAmount, 0.38);
        targetLeftBrowY = 0.05;
        targetRightBrowY = 0.05;
        targetRingColor = 0xfbbf24;
        targetRingScale = 1.5;
        targetRingOpacity = 0.78;
        break;
      }

      case "confused": {
        targetHeadRoll = 0.31; // Playful ~18° tilt
        targetHeadPitch = 0.04;
        targetLeftBrowZ = 0.28;
        targetLeftBrowY = 0.055;
        targetRightBrowZ = -0.18;
        targetRightBrowY = -0.02;
        targetLeftArmZ = 1.48 + Math.sin(elapsed * 3.5) * 0.08;
        targetRightArmZ = -1.48 - Math.sin(elapsed * 3.5) * 0.08;
        targetLeftArmX = -0.35;
        targetRightArmX = -0.35;
        targetMouthMode = "o";
        targetRingColor = 0xf59e0b;
        targetRingScale = 1.05;
        targetRingOpacity = 0.35;
        break;
      }

      case "error_offline": {
        targetY = -0.05 + Math.sin(elapsed * 1.1) * 0.015;
        targetHeadPitch = 0.24;
        targetHeadRoll = -0.06;
        targetLidClose = Math.max(blinkAmount, 0.52);
        targetLeftBrowZ = -0.26;
        targetRightBrowZ = 0.26;
        targetLeftArmZ = 0.16;
        targetRightArmZ = -0.16;
        targetMouthMode = "o";
        targetRingColor = 0x94a3b8;
        targetRingScale = 0.88;
        targetRingOpacity = 0.2;
        targetKeyIntensity = 0.95;
        break;
      }
    }

    // Smooth damped interpolation + spring squash-and-stretch & springy chef-hat follow-through!
    const k = 10;
    rig.rootGroup.position.y = THREE.MathUtils.damp(rig.rootGroup.position.y, targetY, k, dt);
    const springY = squashSpringY.step(targetScaleY, dt, 190, 14);
    rig.bodyGroup.scale.y = Math.max(0.84, Math.min(1.18, springY));
    rig.bodyGroup.scale.x = 1 / Math.sqrt(rig.bodyGroup.scale.y);
    rig.bodyGroup.rotation.z = THREE.MathUtils.damp(rig.bodyGroup.rotation.z, targetBodyTiltZ, 8, dt);
    rig.bodyGroup.rotation.x = THREE.MathUtils.damp(rig.bodyGroup.rotation.x, targetBodyPitchX, 8, dt);

    // Playful 360° spin on order_confirmed
    if (celebrationSpinRemaining > 0.01) {
      const spinStep = Math.min(celebrationSpinRemaining, dt * 8.2);
      rig.rootGroup.rotation.y += spinStep;
      celebrationSpinRemaining -= spinStep;
    } else {
      rig.rootGroup.rotation.y = THREE.MathUtils.damp(
        rig.rootGroup.rotation.y % (Math.PI * 2),
        0,
        7,
        dt
      );
    }

    rig.headGroup.rotation.y = THREE.MathUtils.damp(rig.headGroup.rotation.y, targetHeadYaw, 8, dt);
    rig.headGroup.rotation.x = THREE.MathUtils.damp(rig.headGroup.rotation.x, targetHeadPitch, 8, dt);
    rig.headGroup.rotation.z = THREE.MathUtils.damp(rig.headGroup.rotation.z, targetHeadRoll, 8, dt);

    // Real damped spring physics for the puffy 3D Chef Toque hat!
    const hatTargetZ = -0.14 + rig.headGroup.rotation.z * 0.25 - rig.bodyGroup.rotation.z * 0.4;
    const hatTargetX = -rig.headGroup.rotation.x * 0.28;
    rig.chefHatGroup.rotation.z = hatSpringZ.step(hatTargetZ, dt, 120, 11);
    rig.chefHatGroup.rotation.x = hatSpringX.step(hatTargetX, dt, 120, 11);

    // Articulated arms
    rig.leftArmGroup.rotation.x = THREE.MathUtils.damp(rig.leftArmGroup.rotation.x, targetLeftArmX, 11, dt);
    rig.leftArmGroup.rotation.z = THREE.MathUtils.damp(rig.leftArmGroup.rotation.z, targetLeftArmZ, 11, dt);
    rig.rightArmGroup.rotation.x = THREE.MathUtils.damp(rig.rightArmGroup.rotation.x, targetRightArmX, 11, dt);
    rig.rightArmGroup.rotation.z = THREE.MathUtils.damp(rig.rightArmGroup.rotation.z, targetRightArmZ, 11, dt);

    // Eyelids & eyebrows
    const lidScaleY = Math.max(0.01, targetLidClose);
    rig.leftEyelid.scale.y = THREE.MathUtils.damp(rig.leftEyelid.scale.y, lidScaleY, 22, dt);
    rig.rightEyelid.scale.y = THREE.MathUtils.damp(rig.rightEyelid.scale.y, lidScaleY, 22, dt);
    rig.leftEyelid.visible = rig.leftEyelid.scale.y > 0.04;
    rig.rightEyelid.visible = rig.rightEyelid.scale.y > 0.04;

    rig.leftBrow.rotation.z = THREE.MathUtils.damp(
      rig.leftBrow.rotation.z,
      Math.PI / 2 + targetLeftBrowZ,
      12,
      dt
    );
    rig.rightBrow.rotation.z = THREE.MathUtils.damp(
      rig.rightBrow.rotation.z,
      Math.PI / 2 + targetRightBrowZ,
      12,
      dt
    );
    rig.leftBrow.position.y = THREE.MathUtils.damp(rig.leftBrow.position.y, 1.48 + targetLeftBrowY, 12, dt);
    rig.rightBrow.position.y = THREE.MathUtils.damp(rig.rightBrow.position.y, 1.48 + targetRightBrowY, 12, dt);

    // Multi-band 60 FPS lip-sync (low band = vowel jaw opening, high band = consonant width!)
    const vowelEnergy = Math.min(1, smoothedLow * 1.45);
    const consonantEnergy = Math.min(1, smoothedHigh * 1.35);
    const mouthOpenVal = isSpeakingLipSync
      ? Math.min(1, Math.max(vowelEnergy, smoothedTts * 1.25) + (smoothedTts > 0.05 ? Math.abs(Math.sin(elapsed * 18)) * 0.1 : 0))
      : 0;
    if (isSpeakingLipSync && mouthOpenVal > 0.08) {
      targetMouthMode = "open";
    }
    rig.mouthSmileMesh.visible = targetMouthMode === "smile";
    rig.mouthOMesh.visible = targetMouthMode === "o";
    rig.mouthOpenMesh.visible = targetMouthMode === "open";
    if (targetMouthMode === "open") {
      rig.mouthOpenMesh.scale.set(
        0.86 + consonantEnergy * 0.42,
        0.34 + mouthOpenVal * 1.22,
        1
      );
    }

    // Drive optional GLB mouth morph targets
    if (rig.morphMouths?.length) {
      for (const m of rig.morphMouths) {
        if (m.mesh.morphTargetInfluences) {
          m.mesh.morphTargetInfluences[m.index] = mouthOpenVal;
        }
      }
    }

    // Soft ground contact shadow scales inversely with height
    const jumpFactor = Math.max(0.55, 1 - rig.rootGroup.position.y * 0.9);
    rig.shadowDisc.scale.set(jumpFactor, jumpFactor, 1);
    (rig.shadowDisc.material as THREE.MeshBasicMaterial).opacity = 0.22 * jumpFactor;

    // Dual pulsing 3D halo rings at base
    const ringMat = rig.listenRingOuter.material as THREE.MeshBasicMaterial;
    const innerRingMat = rig.listenRingInner.material as THREE.MeshBasicMaterial;
    ringMat.color.setHex(targetRingColor);
    innerRingMat.color.setHex(targetRingColor);
    const nextRingScale = THREE.MathUtils.damp(rig.listenRingOuter.scale.x, targetRingScale, 12, dt);
    rig.listenRingOuter.scale.set(nextRingScale, nextRingScale, 1);
    rig.listenRingInner.scale.set(nextRingScale * 0.78, nextRingScale * 0.78, 1);
    ringMat.opacity = THREE.MathUtils.damp(ringMat.opacity, targetRingOpacity, 10, dt);
    innerRingMat.opacity = ringMat.opacity * 0.55;

    // Orbiting golden 3D thought dots in a gentle figure-8 arc
    rig.thoughtDots.forEach((dot, i) => {
      const mat = dot.material as THREE.MeshStandardMaterial;
      mat.opacity = THREE.MathUtils.damp(mat.opacity, targetThoughtOpacity, 9, dt);
      dot.visible = mat.opacity > 0.03;
      const a = elapsed * 2.6 + (i * Math.PI * 2) / rig.thoughtDots.length;
      dot.position.set(
        0.56 + Math.sin(a) * 0.24,
        2.12 + Math.sin(a * 2) * 0.09 + i * 0.04,
        Math.cos(a) * 0.16
      );
    });

    // Celebration 3D sparkle burst
    let sparkleActive = false;
    if (sparkleTimer > 0) {
      sparkleActive = true;
      sparkleTimer = Math.max(0, sparkleTimer - dt);
      const lifeRatio = sparkleTimer / Math.max(0.01, sparkleDuration);
      for (const sp of rig.sparkles) {
        sp.vel.y -= 4.2 * dt; // gentle gravity
        sp.mesh.position.addScaledVector(sp.vel, dt);
        sp.mesh.rotation.x += sp.spin.x * dt;
        sp.mesh.rotation.y += sp.spin.y * dt;
        sp.mesh.rotation.z += sp.spin.z * dt;
        const sc = sp.baseScale * Math.min(1, lifeRatio * 1.8);
        sp.mesh.scale.setScalar(Math.max(0.001, sc));
        (sp.mesh.material as THREE.MeshStandardMaterial).opacity = Math.min(1, lifeRatio * 1.5);
        sp.mesh.visible = sparkleTimer > 0.02;
      }
    }

    // Studio key light mood tint (slightly dimmed on error_offline)
    if (rig.keyLight) {
      rig.keyLight.intensity = THREE.MathUtils.damp(rig.keyLight.intensity, targetKeyIntensity, 5, dt);
    }

    return {
      resolvedMood,
      isSpeakingLipSync,
      mouthOpen: mouthOpenVal,
      bobY: rig.rootGroup.position.y,
      bodyTiltZ: rig.bodyGroup.rotation.z,
      headYaw: rig.headGroup.rotation.y,
      headPitch: rig.headGroup.rotation.x,
      headRoll: rig.headGroup.rotation.z,
      leftArmX: rig.leftArmGroup.rotation.x,
      leftArmZ: rig.leftArmGroup.rotation.z,
      rightArmX: rig.rightArmGroup.rotation.x,
      rightArmZ: rig.rightArmGroup.rotation.z,
      ringScale: rig.listenRingOuter.scale.x,
      ringOpacity: ringMat.opacity,
      thoughtOpacity: targetThoughtOpacity,
      sparkleActive,
    };
  };

  return {
    update,
    triggerCelebration: (mode) => {
      seedSparkles(mode === "order_confirmed");
      if (mode === "order_confirmed") {
        celebrationSpinRemaining = Math.PI * 2;
      }
    },
    reset: () => {
      elapsed = 0;
      moodAge = 0;
      sparkleTimer = 0;
      celebrationSpinRemaining = 0;
      smoothedTts = 0;
      smoothedLow = 0;
      smoothedHigh = 0;
      smoothedMic = 0;
      hatSpringZ.reset(-0.14);
      hatSpringX.reset(0);
      squashSpringY.reset(1);
      lastMood = "idle";
      rig.rootGroup.rotation.set(0, 0, 0);
      rig.rootGroup.position.set(0, 0, 0);
      for (const sp of rig.sparkles) sp.mesh.visible = false;
    },
  };
}
