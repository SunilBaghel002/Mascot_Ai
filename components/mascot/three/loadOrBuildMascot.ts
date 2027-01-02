import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Mascot3DMood } from "./types";
import type { MascotRigRefs, MorphMouthBinding, SparkleParticle } from "./moodAnimator";

export type MascotModelSource = "glb" | "procedural";

export interface LoadedMascotResult {
  source: MascotModelSource;
  sceneRoot: THREE.Group;
  rig: MascotRigRefs;
  hitTargets: THREE.Object3D[];
}

function createCheeseTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(128, 120, 20, 128, 128, 150);
  grad.addColorStop(0, "#fff2b2");
  grad.addColorStop(0.65, "#fde073");
  grad.addColorStop(1, "#f2b749");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  // Subtle toasted mozzarella bubbles
  for (let i = 0; i < 48; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const r = 3 + Math.random() * 9;
    ctx.fillStyle = i % 3 === 0 ? "rgba(255,250,220,0.45)" : "rgba(220,145,40,0.16)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCrustTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, "#e5a657");
  grad.addColorStop(0.5, "#cc7c2e");
  grad.addColorStop(1, "#a65c1b");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);
  // Baked golden blisters & light flour speckles
  for (let i = 0; i < 65; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 128;
    const r = 1.5 + Math.random() * 4.5;
    ctx.fillStyle = i % 4 === 0 ? "rgba(255,235,200,0.22)" : "rgba(110,55,15,0.22)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTomatoTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#c8231c";
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "#e03a2f";
  ctx.beginPath();
  ctx.arc(64, 64, 54, 0, Math.PI * 2);
  ctx.fill();
  // Inner radial seed chambers
  ctx.fillStyle = "#b71c1c";
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + 0.4;
    ctx.beginPath();
    ctx.ellipse(64 + Math.cos(a) * 22, 64 + Math.sin(a) * 22, 16, 10, a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#fde68a";
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI * 2) / 12;
    ctx.beginPath();
    ctx.ellipse(64 + Math.cos(a) * 25, 64 + Math.sin(a) * 25, 2.2, 3.8, a, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, "rgba(15,23,42,0.72)");
  grad.addColorStop(0.55, "rgba(15,23,42,0.28)");
  grad.addColorStop(1, "rgba(15,23,42,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

function createVfxGroup(): {
  vfxGroup: THREE.Group;
  shadowDisc: THREE.Mesh;
  listenRingOuter: THREE.Mesh;
  listenRingInner: THREE.Mesh;
  thoughtDots: THREE.Mesh[];
  sparkles: SparkleParticle[];
} {
  const vfxGroup = new THREE.Group();

  // Soft radial contact shadow
  const shadowTex = createShadowTexture();
  const shadowDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(1.65, 1.65),
    new THREE.MeshBasicMaterial({
      ...(shadowTex ? { map: shadowTex } : {}),
      color: 0x0f172a,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    })
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.01;
  vfxGroup.add(shadowDisc);

  // Dual pulsing audio-reactive listening rings
  const ringMatOuter = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const listenRingOuter = new THREE.Mesh(new THREE.RingGeometry(0.68, 0.78, 48), ringMatOuter);
  listenRingOuter.rotation.x = -Math.PI / 2;
  listenRingOuter.position.y = 0.025;
  vfxGroup.add(listenRingOuter);

  const ringMatInner = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.1,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const listenRingInner = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.56, 48), ringMatInner);
  listenRingInner.rotation.x = -Math.PI / 2;
  listenRingInner.position.y = 0.022;
  vfxGroup.add(listenRingInner);

  // 3 orbiting golden 3D thought dots
  const thoughtDots: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.055 + i * 0.015, 16, 16),
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.15,
        transparent: true,
        opacity: 0,
      })
    );
    dot.visible = false;
    vfxGroup.add(dot);
    thoughtDots.push(dot);
  }

  // 18 celebratory 3D star/confetti diamonds
  const sparkles: SparkleParticle[] = [];
  const sparkleGeo = new THREE.OctahedronGeometry(1, 0);
  for (let i = 0; i < 18; i++) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xfbbf24,
      emissiveIntensity: 0.35,
      roughness: 0.25,
      metalness: 0.6,
      transparent: true,
      opacity: 0,
    });
    const mesh = new THREE.Mesh(sparkleGeo, mat);
    mesh.visible = false;
    vfxGroup.add(mesh);
    sparkles.push({
      mesh,
      vel: new THREE.Vector3(),
      spin: new THREE.Vector3(),
      baseScale: 0.08,
    });
  }

  return { vfxGroup, shadowDisc, listenRingOuter, listenRingInner, thoughtDots, sparkles };
}

function buildGlovedArm(side: -1 | 1, armMat: THREE.Material, gloveMat: THREE.Material): THREE.Group {
  const pivot = new THREE.Group();
  // Golden forearm tube
  const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.32, 8, 16), armMat);
  upperArm.position.set(side * 0.14, -0.14, 0);
  upperArm.rotation.z = side * 0.55;
  pivot.add(upperArm);

  // Cute white glove cuff
  const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.032, 10, 20), gloveMat);
  cuff.position.set(side * 0.29, -0.28, 0.04);
  cuff.rotation.x = Math.PI / 2;
  cuff.rotation.z = side * -0.45;
  pivot.add(cuff);

  // Puffy palm
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.115, 20, 20), gloveMat);
  palm.scale.set(1.0, 1.05, 0.72);
  palm.position.set(side * 0.34, -0.35, 0.06);
  pivot.add(palm);

  // 4 cute rounded cartoon fingers
  const fingerAngles = [-0.45, -0.12, 0.22, 0.55];
  fingerAngles.forEach((a, idx) => {
    const finger = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.028, idx === 3 ? 0.055 : 0.075, 6, 10),
      gloveMat
    );
    finger.position.set(
      side * 0.34 + Math.sin(a) * 0.095 * side,
      -0.35 - Math.cos(a) * 0.095,
      0.065
    );
    finger.rotation.z = side * a;
    pivot.add(finger);
  });

  // Thumb
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.029, 0.055, 6, 10), gloveMat);
  thumb.position.set(side * 0.26, -0.31, 0.095);
  thumb.rotation.z = side * -0.9;
  pivot.add(thumb);

  return pivot;
}

function buildSneaker(
  side: -1 | 1,
  legMat: THREE.Material,
  redMat: THREE.Material,
  whiteMat: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.065, 0.3, 8, 14), legMat);
  leg.position.set(0, 0.3, 0);
  g.add(leg);

  // Crisp white sole
  const sole = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.21, 10, 16), whiteMat);
  sole.rotation.x = Math.PI / 2;
  sole.scale.set(1.05, 1.0, 0.45);
  sole.position.set(0, 0.055, 0.065);
  g.add(sole);

  // Crimson sneaker upper
  const upper = new THREE.Mesh(new THREE.SphereGeometry(0.125, 20, 16), redMat);
  upper.scale.set(1.0, 0.85, 1.48);
  upper.position.set(0, 0.13, 0.055);
  g.add(upper);

  // White rubber toe cap
  const toe = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), whiteMat);
  toe.scale.set(1.02, 0.65, 0.85);
  toe.position.set(0, 0.11, 0.195);
  g.add(toe);

  // Subtle white collar cuff
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.022, 8, 18), whiteMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0.2, 0.01);
  g.add(collar);

  g.position.set(side * 0.21, 0, 0);
  return g;
}

/**
 * High-craft Procedural PBR 3D Hello Pizza Chef-Slice Mascot ("Chef Slicey 3D")
 * matching public/mascot/concepts/05-chef-slicey-3d.jpg!
 */
export function buildProceduralPizzaMascot(): LoadedMascotResult {
  const sceneRoot = new THREE.Group();
  const rootGroup = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const headGroup = new THREE.Group();
  const chefHatGroup = new THREE.Group();
  const mouthGroup = new THREE.Group();
  sceneRoot.add(rootGroup);
  rootGroup.add(bodyGroup);

  const cheeseTex = createCheeseTexture();
  const crustTex = createCrustTexture();
  const tomatoTex = createTomatoTexture();

  const cheeseMat = new THREE.MeshPhysicalMaterial({
    ...(cheeseTex ? { map: cheeseTex } : {}),
    color: cheeseTex ? 0xffffff : 0xfde073,
    roughness: 0.42,
    metalness: 0.02,
    clearcoat: 0.28,
    clearcoatRoughness: 0.45,
  });
  const crustMat = new THREE.MeshStandardMaterial({
    ...(crustTex ? { map: crustTex } : {}),
    color: crustTex ? 0xffffff : 0xd58a3b,
    roughness: 0.72,
    metalness: 0.02,
  });
  const sauceMat = new THREE.MeshStandardMaterial({
    color: 0xb91c1c,
    roughness: 0.35,
    metalness: 0.05,
  });
  const hatMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.55,
    metalness: 0.02,
  });
  const redBrandMat = new THREE.MeshPhysicalMaterial({
    color: 0xdc2626,
    roughness: 0.3,
    metalness: 0.05,
    clearcoat: 0.45,
    clearcoatRoughness: 0.28,
  });
  const skinLimbMat = new THREE.MeshStandardMaterial({
    color: 0xf4ae54,
    roughness: 0.48,
    metalness: 0.02,
  });
  const tomatoMat = new THREE.MeshPhysicalMaterial({
    ...(tomatoTex ? { map: tomatoTex } : {}),
    color: tomatoTex ? 0xffffff : 0xdc2626,
    roughness: 0.18,
    clearcoat: 0.85,
    clearcoatRoughness: 0.15,
  });
  const basilMat = new THREE.MeshStandardMaterial({
    color: 0x22a447,
    roughness: 0.42,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const eyeWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.12,
    metalness: 0.0,
  });
  const irisMat = new THREE.MeshStandardMaterial({
    color: 0x4b2412,
    roughness: 0.1,
    metalness: 0.05,
  });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x0f0805 });
  const catchlightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const browMat = new THREE.MeshStandardMaterial({ color: 0x5c2d16, roughness: 0.55 });
  const cheekMat = new THREE.MeshStandardMaterial({
    color: 0xfb7185,
    roughness: 0.65,
    transparent: true,
    opacity: 0.42,
  });
  const mouthCavityMat = new THREE.MeshBasicMaterial({ color: 0x501119 });
  const tongueMat = new THREE.MeshStandardMaterial({ color: 0xf472b6, roughness: 0.35 });

  // ── Sneakers & Legs ──
  bodyGroup.add(buildSneaker(-1, skinLimbMat, redBrandMat, hatMat));
  bodyGroup.add(buildSneaker(1, skinLimbMat, redBrandMat, hatMat));

  // ── Extruded Rounded Triangular Pizza Slice Torso ──
  const sliceShape = new THREE.Shape();
  sliceShape.moveTo(0, 0.38); // rounded bottom tip
  sliceShape.quadraticCurveTo(0.14, 0.44, 0.24, 0.62);
  sliceShape.quadraticCurveTo(0.56, 1.15, 0.72, 1.62);
  sliceShape.quadraticCurveTo(0.75, 1.78, 0.56, 1.84);
  sliceShape.quadraticCurveTo(0, 1.98, -0.56, 1.84);
  sliceShape.quadraticCurveTo(-0.75, 1.78, -0.72, 1.62);
  sliceShape.quadraticCurveTo(-0.56, 1.15, -0.24, 0.62);
  sliceShape.quadraticCurveTo(-0.14, 0.44, 0, 0.38);

  const sliceGeo = new THREE.ExtrudeGeometry(sliceShape, {
    depth: 0.28,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 5,
    curveSegments: 24,
  });
  sliceGeo.center();
  const sliceMesh = new THREE.Mesh(sliceGeo, cheeseMat);
  sliceMesh.position.set(0, 1.21, 0);
  bodyGroup.add(sliceMesh);

  // Sculpted golden crust arc across top of slice
  const crustCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.74, 1.76, 0.01),
    new THREE.Vector3(0, 2.02, 0.01),
    new THREE.Vector3(0.74, 1.76, 0.01)
  );
  const crustMesh = new THREE.Mesh(new THREE.TubeGeometry(crustCurve, 28, 0.165, 16, false), crustMat);
  bodyGroup.add(crustMesh);
  // Soft rounded crust end-caps
  for (const sx of [-0.74, 0.74]) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.165, 16, 14), crustMat);
    cap.position.set(sx, 1.76, 0.01);
    bodyGroup.add(cap);
  }

  // Crimson sauce peeking right under crust
  const sauceCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-0.62, 1.69, 0.16),
    new THREE.Vector3(0, 1.88, 0.18),
    new THREE.Vector3(0.62, 1.69, 0.16)
  );
  bodyGroup.add(new THREE.Mesh(new THREE.TubeGeometry(sauceCurve, 20, 0.048, 10, false), sauceMat));

  // Cute melted cheese drips along lower edges
  const drips: Array<[number, number, number, number]> = [
    [-0.58, 1.32, 0.16, 0.075],
    [0.57, 1.28, 0.16, 0.08],
    [-0.38, 0.94, 0.15, 0.07],
    [0.4, 0.96, 0.15, 0.068],
    [0, 0.45, 0.11, 0.065],
  ];
  for (const [dx, dy, dz, r] of drips) {
    const drip = new THREE.Mesh(new THREE.CapsuleGeometry(r, r * 1.1, 6, 12), cheeseMat);
    drip.position.set(dx, dy, dz);
    bodyGroup.add(drip);
  }

  // Glossy tomato slices (top-left, top-right, lower-left, lower-right)
  const tomatoGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.04, 24);
  const tomatoSpots: Array<[number, number, number, number]> = [
    [-0.46, 1.54, 0.21, 0.92],
    [0.48, 1.52, 0.21, 0.85],
    [-0.24, 0.82, 0.21, 0.72],
    [0.24, 0.82, 0.21, 0.76],
  ];
  for (const [tx, ty, tz, s] of tomatoSpots) {
    const tom = new THREE.Mesh(tomatoGeo, tomatoMat);
    tom.rotation.x = Math.PI / 2;
    tom.scale.setScalar(s);
    tom.position.set(tx, ty, tz);
    bodyGroup.add(tom);
  }

  // Fresh green basil leaves
  const addBasil = (x: number, y: number, z: number, rz: number, scale: number) => {
    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, 0);
    leafShape.quadraticCurveTo(0.08, 0.05, 0, 0.18);
    leafShape.quadraticCurveTo(-0.08, 0.05, 0, 0);
    const leafGeo = new THREE.ExtrudeGeometry(leafShape, { depth: 0.015, bevelEnabled: false });
    const leaf = new THREE.Mesh(leafGeo, basilMat);
    leaf.position.set(x, y, z);
    leaf.rotation.z = rz;
    leaf.rotation.x = 0.12;
    leaf.scale.setScalar(scale);
    bodyGroup.add(leaf);
  };
  addBasil(0.02, 1.62, 0.225, 0.15, 0.95);
  addBasil(-0.56, 1.24, 0.215, 0.9, 0.65);
  addBasil(0.55, 1.18, 0.215, -0.8, 0.65);
  addBasil(0, 0.92, 0.22, -0.2, 0.65);

  // Iconic crimson red bow tie at lower slice!
  const bowGroup = new THREE.Group();
  bowGroup.position.set(0, 0.68, 0.25);
  const bowKnot = new THREE.Mesh(new THREE.SphereGeometry(0.072, 16, 14), redBrandMat);
  bowKnot.scale.set(1.0, 0.85, 0.72);
  bowGroup.add(bowKnot);
  for (const s of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.ConeGeometry(0.125, 0.22, 16), redBrandMat);
    wing.rotation.z = s * (Math.PI / 2);
    wing.scale.set(1.0, 1.0, 0.45);
    wing.position.set(s * 0.135, 0, 0);
    bowGroup.add(wing);
  }
  bodyGroup.add(bowGroup);

  // ── Face Group (Attached to headGroup for lively nods/tilts!) ──
  headGroup.position.set(0, 1.26, 0.22);
  bodyGroup.add(headGroup);

  // Big glossy Pixar eyes (local offset relative to headGroup)
  const buildEye = (sx: -1 | 1) => {
    const eye = new THREE.Group();
    eye.position.set(sx * 0.19, 0.08, 0.03);
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.132, 24, 20), eyeWhiteMat);
    sclera.scale.set(0.95, 1.12, 0.65);
    eye.add(sclera);

    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.088, 20, 18), irisMat);
    iris.scale.set(0.92, 1.08, 0.45);
    iris.position.set(0, -0.01, 0.056);
    eye.add(iris);

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 14), pupilMat);
    pupil.scale.set(0.92, 1.05, 0.42);
    pupil.position.set(0, -0.01, 0.084);
    eye.add(pupil);

    const catch1 = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 10), catchlightMat);
    catch1.position.set(0.028, 0.035, 0.104);
    eye.add(catch1);

    const catch2 = new THREE.Mesh(new THREE.SphereGeometry(0.013, 10, 8), catchlightMat);
    catch2.position.set(-0.024, -0.032, 0.102);
    eye.add(catch2);

    // Smooth upper eyelid for blinks & happy squints
    const eyelid = new THREE.Mesh(
      new THREE.SphereGeometry(0.138, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55),
      cheeseMat
    );
    eyelid.scale.set(0.97, 0.01, 0.72);
    eyelid.position.set(0, 0.015, 0.018);
    eyelid.visible = false;
    eye.add(eyelid);

    headGroup.add(eye);
    return { eye, eyelid };
  };
  const leftEyePair = buildEye(-1);
  const rightEyePair = buildEye(1);

  // Expressive curved eyebrows (positioned relative to headGroup; moodAnimator offsets y around 1.48? Adjust!)
  const browGeo = new THREE.CapsuleGeometry(0.022, 0.11, 6, 10);
  const leftBrow = new THREE.Mesh(browGeo, browMat);
  leftBrow.position.set(-0.2, 0.27, 0.08);
  leftBrow.rotation.z = Math.PI / 2 + 0.1;
  // Use a separate wrapper so moodAnimator positions eyebrows cleanly
  const browHolder = new THREE.Group();
  browHolder.position.set(0, -1.21, 0);
  leftBrow.position.set(-0.2, 1.48, 0.08);
  const rightBrow = new THREE.Mesh(browGeo, browMat);
  rightBrow.position.set(0.2, 1.48, 0.08);
  rightBrow.rotation.z = Math.PI / 2 - 0.1;
  browHolder.add(leftBrow, rightBrow);
  headGroup.add(browHolder);

  // Warm rosy blush cheeks
  for (const sx of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), cheekMat);
    cheek.scale.set(1.25, 0.65, 0.3);
    cheek.position.set(sx * 0.28, -0.055, 0.045);
    headGroup.add(cheek);
  }

  // Cute golden button nose
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 14), skinLimbMat);
  nose.scale.set(1.2, 0.9, 0.85);
  nose.position.set(0, -0.02, 0.095);
  headGroup.add(nose);

  // Articulated 3D Mouth (smile / speaking open jaw + tongue / tiny "o")
  mouthGroup.position.set(0, -0.175, 0.075);
  headGroup.add(mouthGroup);

  const mouthSmileMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.115, 0.022, 10, 24, Math.PI),
    mouthCavityMat
  );
  mouthSmileMesh.rotation.z = Math.PI;
  mouthSmileMesh.position.set(0, 0.035, 0.01);
  mouthGroup.add(mouthSmileMesh);

  const mouthOpenMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 20, 16),
    mouthCavityMat
  );
  mouthOpenMesh.scale.set(1.05, 0.72, 0.35);
  mouthOpenMesh.visible = false;
  const tongue = new THREE.Mesh(new THREE.SphereGeometry(0.068, 16, 12), tongueMat);
  tongue.scale.set(1.0, 0.55, 0.45);
  tongue.position.set(0, -0.055, 0.025);
  mouthOpenMesh.add(tongue);
  mouthGroup.add(mouthOpenMesh);

  const mouthOMesh = new THREE.Mesh(
    new THREE.TorusGeometry(0.048, 0.02, 10, 20),
    mouthCavityMat
  );
  mouthOMesh.position.set(0, -0.01, 0.01);
  mouthOMesh.visible = false;
  mouthGroup.add(mouthOMesh);

  // ── Puffy White 3D Chef Toque Hat (Springy follow-through!) ──
  chefHatGroup.position.set(0.24, 0.67, -0.2);
  chefHatGroup.rotation.z = -0.14;
  headGroup.add(chefHatGroup);

  const hatBand = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.25, 0.22, 24), hatMat);
  hatBand.position.y = 0.08;
  chefHatGroup.add(hatBand);

  const redHatTrim = new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.255, 0.055, 24), redBrandMat);
  redHatTrim.position.y = -0.01;
  chefHatGroup.add(redHatTrim);

  // 5 overlapping fluffy puffs form a rich Pixar chef toque!
  const puffs: Array<[number, number, number, number]> = [
    [0, 0.36, 0, 0.27],
    [-0.2, 0.29, 0.04, 0.21],
    [0.2, 0.29, 0.04, 0.21],
    [-0.1, 0.33, -0.13, 0.2],
    [0.12, 0.33, -0.13, 0.2],
  ];
  for (const [px, py, pz, r] of puffs) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 20, 18), hatMat);
    puff.position.set(px, py, pz);
    chefHatGroup.add(puff);
  }

  // ── Articulated Arms + White Chef Gloves ──
  const leftArmGroup = buildGlovedArm(-1, skinLimbMat, hatMat);
  leftArmGroup.position.set(-0.46, 1.18, 0.04);
  bodyGroup.add(leftArmGroup);

  const rightArmGroup = buildGlovedArm(1, skinLimbMat, hatMat);
  rightArmGroup.position.set(0.46, 1.18, 0.04);
  bodyGroup.add(rightArmGroup);

  // ── 3D VFX Group (Shadow, Pulsing Listening Rings, Thought Dots, Sparkles) ──
  const { vfxGroup, shadowDisc, listenRingOuter, listenRingInner, thoughtDots, sparkles } =
    createVfxGroup();
  sceneRoot.add(vfxGroup);

  // Collect character meshes strictly for accurate raycast tap detection
  const hitTargets: THREE.Object3D[] = [];
  bodyGroup.traverse((obj) => {
    if (obj instanceof THREE.Mesh) hitTargets.push(obj);
  });

  const rig: MascotRigRefs = {
    rootGroup,
    bodyGroup,
    headGroup,
    chefHatGroup,
    leftEye: leftEyePair.eye,
    rightEye: rightEyePair.eye,
    leftEyelid: leftEyePair.eyelid,
    rightEyelid: rightEyePair.eyelid,
    leftBrow,
    rightBrow,
    mouthGroup,
    mouthOpenMesh,
    mouthSmileMesh,
    mouthOMesh,
    leftArmGroup,
    rightArmGroup,
    shadowDisc,
    listenRingOuter,
    listenRingInner,
    thoughtDots,
    sparkles,
    isGlb: false,
  };

  return { source: "procedural", sceneRoot, rig, hitTargets };
}

function mapClipNameToMood(name: string): Mascot3DMood | null {
  const n = name.toLowerCase();
  if (/idle|stand|breath/.test(n)) return "idle";
  if (/greet|wave|hello/.test(n)) return "greeting";
  if (/listen/.test(n)) return "listening";
  if (/think/.test(n)) return "thinking";
  if (/talk|speak/.test(n)) return "speaking";
  if (/celebrat|confirm|win|victory/.test(n)) return "order_confirmed";
  if (/happy|cheer|cart/.test(n)) return "happy_cart";
  if (/confus|shrug/.test(n)) return "confused";
  if (/error|offline|sleep|sad/.test(n)) return "error_offline";
  return null;
}

/**
 * Priority 1: Auto-loads a custom GLB/GLTF model if present at `modelUrl` (default `/mascot/mascot.glb`).
 * Priority 2: Seamlessly builds the high-craft Procedural PBR 3D Pizza Chef Mascot!
 */
export async function loadOrBuildMascot(
  modelUrl = "/mascot/mascot.glb"
): Promise<LoadedMascotResult> {
  if (typeof window !== "undefined") {
    try {
      const probe = await fetch(modelUrl, { method: "HEAD" });
      if (probe.ok) {
        const loader = new GLTFLoader();
        const gltf = await loader.loadAsync(modelUrl);
        const sceneRoot = new THREE.Group();
        const rootGroup = new THREE.Group();
        const bodyGroup = new THREE.Group();
        const headGroup = new THREE.Group();
        const chefHatGroup = new THREE.Group();
        const leftArmGroup = new THREE.Group();
        const rightArmGroup = new THREE.Group();
        const mouthGroup = new THREE.Group();

        const model = gltf.scene;
        const box = new THREE.Box3().setFromObject(model);
        const size = new THREE.Vector3();
        box.getSize(size);
        const targetHeight = 2.15;
        const scale = size.y > 0.01 ? targetHeight / size.y : 1;
        model.scale.setScalar(scale);
        box.setFromObject(model);
        const center = new THREE.Vector3();
        box.getCenter(center);
        model.position.set(-center.x, -box.min.y, -center.z);

        bodyGroup.add(model);
        rootGroup.add(bodyGroup, headGroup, chefHatGroup, leftArmGroup, rightArmGroup, mouthGroup);
        sceneRoot.add(rootGroup);

        const mixer = new THREE.AnimationMixer(model);
        const actions: Partial<Record<Mascot3DMood, THREE.AnimationAction>> = {};
        for (const clip of gltf.animations) {
          const mood = mapClipNameToMood(clip.name);
          if (mood && !actions[mood]) {
            actions[mood] = mixer.clipAction(clip);
          }
        }

        const morphMouths: MorphMouthBinding[] = [];
        const hitTargets: THREE.Object3D[] = [];
        model.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            hitTargets.push(obj);
            const dict = obj.morphTargetDictionary;
            if (dict) {
              for (const [key, idx] of Object.entries(dict)) {
                if (/mouthopen|jawopen|viseme_aa/i.test(key)) {
                  morphMouths.push({ mesh: obj, index: idx });
                }
              }
            }
          }
        });

        const dummyMat = new THREE.MeshBasicMaterial({ visible: false });
        const dummyGeo = new THREE.BoxGeometry(0.01, 0.01, 0.01);
        const dummyMesh = () => new THREE.Mesh(dummyGeo, dummyMat);
        const { vfxGroup, shadowDisc, listenRingOuter, listenRingInner, thoughtDots, sparkles } =
          createVfxGroup();
        sceneRoot.add(vfxGroup);

        return {
          source: "glb",
          sceneRoot,
          hitTargets,
          rig: {
            rootGroup,
            bodyGroup,
            headGroup,
            chefHatGroup,
            leftEye: dummyMesh(),
            rightEye: dummyMesh(),
            leftEyelid: dummyMesh(),
            rightEyelid: dummyMesh(),
            leftBrow: dummyMesh(),
            rightBrow: dummyMesh(),
            mouthGroup,
            mouthOpenMesh: dummyMesh(),
            mouthSmileMesh: dummyMesh(),
            mouthOMesh: dummyMesh(),
            leftArmGroup,
            rightArmGroup,
            shadowDisc,
            listenRingOuter,
            listenRingInner,
            thoughtDots,
            sparkles,
            mixer,
            actions,
            morphMouths,
            isGlb: true,
          },
        };
      }
    } catch {
      // No custom GLB present or failed to load -> fall back cleanly to procedural PBR mascot
    }
  }

  return buildProceduralPizzaMascot();
}
