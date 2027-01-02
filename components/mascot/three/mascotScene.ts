import * as THREE from "three";

export interface MascotSceneContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  keyLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  resize: (width: number, height: number) => void;
  dispose: () => void;
}

/**
 * Creates a transparent Three.js WebGL stage with 3-point studio lighting,
 * ACES Filmic tone mapping, crisp HiDPI clamping (<= 2), and complete disposal.
 */
export function createMascotScene(
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): MascotSceneContext {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, safeW / safeH, 0.1, 40);
  camera.position.set(0, 1.48, 4.9);
  camera.lookAt(0, 1.18, 0);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2));
  renderer.setSize(safeW, safeH, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  // 3-Point Studio Lighting so the 3D mascot pops on BOTH bright white & dark blurred backgrounds!
  const hemi = new THREE.HemisphereLight(0xf8fbff, 0xffe4b5, 1.05);
  hemi.position.set(0, 6, 0);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.65);
  keyLight.position.set(3.2, 5.4, 4.6);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xffedd5, 0.95);
  rimLight.position.set(-3.6, 3.2, -3.2);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.45);
  fillLight.position.set(-2.5, 1.6, 3.5);
  scene.add(fillLight);

  const resize = (nextW: number, nextH: number) => {
    const w = Math.max(1, nextW);
    const h = Math.max(1, nextH);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2));
    renderer.setSize(w, h, false);
  };

  const dispose = () => {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTexs = new Set<THREE.Texture>();

    scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m || disposedMats.has(m)) continue;
          disposedMats.add(m);
          const rec = m as unknown as Record<string, unknown>;
          for (const key of ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap"]) {
            const val = rec[key];
            if (val instanceof THREE.Texture && !disposedTexs.has(val)) {
              disposedTexs.add(val);
              val.dispose();
            }
          }
          m.dispose();
        }
      }
    });

    renderer.dispose();
  };

  return { scene, camera, renderer, keyLight, rimLight, resize, dispose };
}
