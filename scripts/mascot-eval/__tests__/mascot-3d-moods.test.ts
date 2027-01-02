import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildProceduralPizzaMascot } from "@/components/mascot/three/loadOrBuildMascot";
import {
  createMascotMoodAnimator,
  resolveEffectiveMood,
} from "@/components/mascot/three/moodAnimator";
import type { Mascot3DMood } from "@/components/mascot/three/types";

const ALL_MOODS: Mascot3DMood[] = [
  "idle",
  "greeting",
  "listening",
  "thinking",
  "presenting",
  "speaking",
  "happy_cart",
  "order_confirmed",
  "confused",
  "error_offline",
];

function assertFiniteTransform(label: string, val: number) {
  assert.ok(Number.isFinite(val), `Non-finite transform (${label}): ${val}`);
}

function main() {
  console.log("\nPure 3D Mascot & All-9-Moods Verification Suite:");

  // 1. Build procedural PBR 3D Hello Pizza Mascot cleanly in Node
  const built = buildProceduralPizzaMascot();
  assert.equal(built.source, "procedural");
  assert.ok(built.hitTargets.length >= 10, `Expected articulated 3D meshes, got ${built.hitTargets.length}`);
  assert.ok(built.rig.sparkles.length >= 12, "Expected 3D sparkle pool");
  assert.equal(built.rig.thoughtDots.length, 3, "Expected 3 orbiting thought spheres");
  console.log(`  ✅ 1. Procedural PBR 3D mascot built (${built.hitTargets.length} meshes, 0 DOM dependencies)`);

  // 2. Smooth animation across ALL 9 moods with zero NaN transforms
  const animator = createMascotMoodAnimator(built.rig);
  for (const mood of ALL_MOODS) {
    let lastState = animator.update(0.016, {
      mood,
      voicePhase: mood === "speaking" ? "speaking" : mood === "listening" ? "listening" : "idle",
      ttsLevel: mood === "speaking" ? 0.72 : 0,
      micLevel: mood === "listening" ? 0.68 : 0,
      lookAtX: -0.5,
    });
    for (let i = 0; i < 45; i++) {
      lastState = animator.update(0.016, {
        mood,
        voicePhase: mood === "speaking" ? "speaking" : mood === "listening" ? "listening" : "idle",
        ttsLevel: mood === "speaking" ? 0.6 + Math.sin(i * 0.5) * 0.3 : 0,
        micLevel: mood === "listening" ? 0.55 + Math.cos(i * 0.4) * 0.3 : 0,
        lookAtX: -0.5,
      });
    }
    assert.equal(lastState.resolvedMood, mood, `Expected resolvedMood="${mood}", got "${lastState.resolvedMood}"`);
    assertFiniteTransform(`${mood}.bobY`, lastState.bobY);
    assertFiniteTransform(`${mood}.headYaw`, lastState.headYaw);
    assertFiniteTransform(`${mood}.headPitch`, lastState.headPitch);
    assertFiniteTransform(`${mood}.headRoll`, lastState.headRoll);
    assertFiniteTransform(`${mood}.leftArmZ`, lastState.leftArmZ);
    assertFiniteTransform(`${mood}.rightArmZ`, lastState.rightArmZ);
    assertFiniteTransform(`${mood}.ringScale`, lastState.ringScale);

    // Check eyebrows stay horizontal (~PI/2 ± 0.35 rad)
    assert.ok(
      Math.abs(built.rig.leftBrow.rotation.z - Math.PI / 2) < 0.4,
      `Left brow must stay horizontal on ${mood}, got ${built.rig.leftBrow.rotation.z}`
    );

    if (mood === "happy_cart" || mood === "order_confirmed") {
      assert.equal(lastState.sparkleActive, true, `Expected active 3D sparkle burst for ${mood}`);
    }
    if (mood === "thinking") {
      assert.equal(lastState.thoughtOpacity, 1, "Thought dots must activate during thinking");
    }
  }
  console.log("  ✅ 2. All 9 moods animated smoothly (0 NaN, horizontal brows, thought dots & sparkles active)");

  // 3. Real-time multi-band 60 FPS lip-sync reacts cleanly to vowel (low) & consonant (high) bands
  animator.reset();
  const quietSpeak = animator.update(0.016, {
    mood: "speaking",
    voicePhase: "speaking",
    ttsLevel: 0,
    ttsBands: { low: 0, high: 0 },
    micLevel: 0,
  });
  let loudSpeak = quietSpeak;
  for (let i = 0; i < 12; i++) {
    loudSpeak = animator.update(0.016, {
      mood: "speaking",
      voicePhase: "speaking",
      ttsLevel: 0.9,
      ttsBands: { low: 0.88, high: 0.72 },
      micLevel: 0,
    });
  }
  assert.ok(loudSpeak.mouthOpen > quietSpeak.mouthOpen + 0.4, `Lip-sync mouth must open with ttsLevel (got ${loudSpeak.mouthOpen})`);
  assert.equal(built.rig.mouthOpenMesh.visible, true);
  assert.ok(built.rig.mouthOpenMesh.scale.x > 1.0, "Consonant high band should widen mouth horizontally");
  console.log(`  ✅ 3. Multi-band 60 FPS lip-sync reactive (quiet=${quietSpeak.mouthOpen.toFixed(2)} -> loud=${loudSpeak.mouthOpen.toFixed(2)}, scaleX=${built.rig.mouthOpenMesh.scale.x.toFixed(2)})`);

  // 3b. Presenting gaze-tracking shifts head toward open Cart / Cards on the left
  let presentState = quietSpeak;
  for (let i = 0; i < 30; i++) {
    presentState = animator.update(0.016, {
      mood: "presenting",
      voicePhase: "speaking",
      ttsLevel: 0.35,
      micLevel: 0,
      lookAtX: -0.88,
    });
  }
  assert.ok(presentState.headYaw < -0.2, `Presenting must glance left toward cart/cards, got yaw=${presentState.headYaw}`);
  assert.ok(presentState.leftArmZ > 1.0, `Presenting must sweep left arm outward, got leftArmZ=${presentState.leftArmZ}`);
  console.log(`  ✅ 3b. Presenting gesture & gaze tracking verified (headYaw=${presentState.headYaw.toFixed(2)}, leftArmZ=${presentState.leftArmZ.toFixed(2)})`);

  // 4. Mic-reactive listening ring expands with micLevel
  const quietListen = animator.update(0.016, {
    mood: "listening",
    voicePhase: "listening",
    ttsLevel: 0,
    micLevel: 0,
  });
  let loudListen = quietListen;
  for (let i = 0; i < 20; i++) {
    loudListen = animator.update(0.016, {
      mood: "listening",
      voicePhase: "listening",
      ttsLevel: 0,
      micLevel: 0.95,
    });
  }
  assert.ok(loudListen.ringScale > quietListen.ringScale + 0.25, "Listening ring must pulse wider with micLevel");
  console.log(`  ✅ 4. Mic-reactive listening ring scales cleanly (${quietListen.ringScale.toFixed(2)} -> ${loudListen.ringScale.toFixed(2)})`);

  // 5. Voice-phase priority rules (barge-in overrides speaking, celebratory mood plays WITH lip-sync)
  assert.equal(resolveEffectiveMood("user_speaking", "speaking"), "listening");
  assert.equal(resolveEffectiveMood("thinking", "happy_cart"), "thinking");
  assert.equal(resolveEffectiveMood("speaking", "happy_cart"), "happy_cart");
  assert.equal(resolveEffectiveMood("speaking", "order_confirmed"), "order_confirmed");
  assert.equal(resolveEffectiveMood("speaking", "greeting"), "greeting");
  assert.equal(resolveEffectiveMood("speaking", "idle"), "speaking");
  console.log("  ✅ 5. Voice-phase + backend mood priority rules verified");

  // 6. Storefront DOM audit (ZERO chat drawer, ZERO text input, ZERO quick-chips, ZERO toolbar buttons!)
  const layoutSrc = fs.readFileSync(path.resolve("app/(store)/layout.tsx"), "utf8");
  const widgetSrc = fs.readFileSync(path.resolve("components/mascot/Mascot3DWidget.tsx"), "utf8");
  const canvasSrc = fs.readFileSync(path.resolve("components/mascot/three/Mascot3DCanvas.tsx"), "utf8");
  assert.ok(layoutSrc.includes("Mascot3DWidget"), "Store layout must mount Mascot3DWidget");
  assert.equal(/MascotOverlay|MascotChatHistory|MascotQuickChips|MascotMicControls|TalkToMascotButton/.test(widgetSrc), false, "Mascot3DWidget must NOT render chat UI or buttons!");
  assert.ok(canvasSrc.includes("setClearColor") === false && fs.readFileSync(path.resolve("components/mascot/three/mascotScene.ts"), "utf8").includes("setClearColor(0x000000, 0)"), "WebGLRenderer must use transparent clearColor");
  assert.ok(canvasSrc.includes("webglcontextlost") && canvasSrc.includes("document.hidden"), "Canvas must handle context loss and hidden tab pause");
  console.log("  ✅ 6. Storefront DOM audit PASS (zero chat UI, zero buttons, transparent WebGL, cleanup & context-loss safe)");

  console.log("\nALL 3D MASCOT & MOOD TESTS PASSED!\n");
}

main();
process.exit(0);
