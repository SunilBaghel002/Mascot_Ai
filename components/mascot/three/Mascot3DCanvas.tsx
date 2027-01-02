"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { createMascotScene } from "./mascotScene";
import { loadOrBuildMascot } from "./loadOrBuildMascot";
import { createMascotMoodAnimator } from "./moodAnimator";
import type { Mascot3DCanvasProps } from "./types";

const DOUBLE_TAP_WINDOW_MS = 320;

/**
 * Pure Transparent WebGL 3D Mascot Canvas:
 * - Zero box background, zero border, zero buttons, zero text.
 * - Raycasted hit-testing: taps/hover ONLY respond on the 3D mascot mesh itself.
 * - Pauses rAF when tab is hidden, recovers cleanly from webglcontextlost,
 *   and fully disposes all GPU resources on unmount.
 */
export default function Mascot3DCanvas({
  mood,
  voicePhase,
  isActive,
  lookAtX = 0,
  audioLevels,
  onTap,
  onDoubleTap,
  modelUrl,
}: Mascot3DCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [webglUnsupported, setWebglUnsupported] = useState(false);

  // Latest prop refs read directly inside rAF (zero scene teardown on state updates!)
  const moodRef = useRef(mood);
  const voicePhaseRef = useRef(voicePhase);
  const lookAtXRef = useRef(lookAtX);
  const hoveredRef = useRef(hovered);
  const audioLevelsRef = useRef(audioLevels);
  const onTapRef = useRef(onTap);
  const onDoubleTapRef = useRef(onDoubleTap);

  useEffect(() => {
    moodRef.current = mood;
  }, [mood]);
  useEffect(() => {
    voicePhaseRef.current = voicePhase;
  }, [voicePhase]);
  useEffect(() => {
    lookAtXRef.current = lookAtX;
  }, [lookAtX]);
  useEffect(() => {
    hoveredRef.current = hovered;
  }, [hovered]);
  useEffect(() => {
    audioLevelsRef.current = audioLevels;
  }, [audioLevels]);
  useEffect(() => {
    onTapRef.current = onTap;
  }, [onTap]);
  useEffect(() => {
    onDoubleTapRef.current = onDoubleTap;
  }, [onDoubleTap]);

  const cursorLookRef = useRef(0);
  const lastTapAtRef = useRef(0);
  const pendingTapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let disposed = false;
    let rafId = 0;
    let lastTime = performance.now();
    let hitTargets: THREE.Object3D[] = [];
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    let sceneCtx: ReturnType<typeof createMascotScene> | null = null;
    try {
      const rect = container.getBoundingClientRect();
      sceneCtx = createMascotScene(canvas, rect.width || 220, rect.height || 260);
    } catch {
      setWebglUnsupported(true);
      return;
    }

    const activeScene = sceneCtx;
    let animator: ReturnType<typeof createMascotMoodAnimator> | null = null;

    const getHit = (clientX: number, clientY: number): boolean => {
      if (hitTargets.length === 0) return false;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, activeScene.camera);
      return raycaster.intersectObjects(hitTargets, true).length > 0;
    };

    const handlePointerMove = (ev: PointerEvent) => {
      const hit = getHit(ev.clientX, ev.clientY);
      setHovered(hit);
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0) {
        const relX = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        cursorLookRef.current = Math.max(-0.55, Math.min(0.55, relX * 0.5));
      }
    };

    const handlePointerLeave = () => {
      setHovered(false);
      cursorLookRef.current = 0;
    };

    const handlePointerUp = (ev: PointerEvent) => {
      if (ev.button !== 0 && ev.pointerType === "mouse") return;
      if (!getHit(ev.clientX, ev.clientY)) return;

      const now = Date.now();
      const elapsedSinceLast = now - lastTapAtRef.current;
      if (elapsedSinceLast > 0 && elapsedSinceLast < DOUBLE_TAP_WINDOW_MS) {
        if (pendingTapTimerRef.current !== null) {
          window.clearTimeout(pendingTapTimerRef.current);
          pendingTapTimerRef.current = null;
        }
        lastTapAtRef.current = 0;
        onDoubleTapRef.current();
        return;
      }

      lastTapAtRef.current = now;
      // Call onTap SYNCHRONOUSLY inside pointerup so Chrome/Safari preserve the user gesture
      // required to unlock AudioContext.resume() and HTMLAudioElement.play()!
      onTapRef.current();
    };

    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      setContextLost(true);
    };

    const handleContextRestored = () => {
      setContextLost(false);
      lastTime = performance.now();
    };

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      activeScene.resize(entry.contentRect.width, entry.contentRect.height);
    });
    resizeObserver.observe(container);

    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerleave", handlePointerLeave);
    canvas.addEventListener("pointerup", handlePointerUp);
    canvas.addEventListener("webglcontextlost", handleContextLost);
    canvas.addEventListener("webglcontextrestored", handleContextRestored);

    const animate = (now: number) => {
      if (disposed) return;
      rafId = window.requestAnimationFrame(animate);
      if (document.hidden || !animator) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const levels = audioLevelsRef.current;
      const effectiveLook = lookAtXRef.current !== 0 ? lookAtXRef.current : cursorLookRef.current;
      animator.update(dt, {
        mood: moodRef.current,
        voicePhase: voicePhaseRef.current,
        ttsLevel: levels.getTtsLevel(),
        ttsBands: levels.getTtsBands?.(),
        micLevel: levels.getMicLevel(),
        lookAtX: effectiveLook,
        hovered: hoveredRef.current,
      });

      activeScene.renderer.render(activeScene.scene, activeScene.camera);
    };

    void loadOrBuildMascot(modelUrl).then((loaded) => {
      if (disposed) return;
      loaded.rig.keyLight = activeScene.keyLight;
      loaded.rig.rimLight = activeScene.rimLight;
      activeScene.scene.add(loaded.sceneRoot);
      hitTargets = loaded.hitTargets;
      animator = createMascotMoodAnimator(loaded.rig);
      canvas.dataset.mascotSource = loaded.source;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(animate);
    });

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      if (pendingTapTimerRef.current !== null) {
        window.clearTimeout(pendingTapTimerRef.current);
        pendingTapTimerRef.current = null;
      }
      resizeObserver.disconnect();
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerleave", handlePointerLeave);
      canvas.removeEventListener("pointerup", handlePointerUp);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
      activeScene.dispose();
    };
  }, [modelUrl]);

  if (webglUnsupported) {
    // Graceful minimal fallback only if device lacks WebGL entirely
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={isActive ? "Hello Pizza Mascot active" : "Tap Hello Pizza Mascot to talk"}
        onClick={onTap}
        onDoubleClick={onDoubleTap}
        className="w-full h-full flex items-center justify-center cursor-pointer select-none bg-transparent"
      >
        <img
          src="/mascot/concepts/05-chef-slicey-3d.jpg"
          alt="Hello Pizza Mascot"
          className="w-3/4 h-3/4 object-contain drop-shadow-xl rounded-full"
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full bg-transparent select-none touch-manipulation"
      aria-label={isActive ? "Pizzo 3D Mascot listening — tap to interrupt, double-tap to sleep" : "Tap Pizzo 3D Mascot to start voice ordering"}
      data-mascot-mood={mood}
      data-mascot-phase={voicePhase}
      data-mascot-active={String(isActive)}
    >
      <canvas
        ref={canvasRef}
        className={`block w-full h-full bg-transparent ${hovered ? "cursor-pointer" : "cursor-default"} ${contextLost ? "opacity-40" : "opacity-100"}`}
      />
    </div>
  );
}
