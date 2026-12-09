import * as THREE from "three/webgpu";
import { SkyMesh } from "three/addons/objects/SkyMesh.js";
import { createWoodland, type WoodlandSystem } from "./woodland";
import { createSoftShadowFilter } from "./softShadow";
import type { MossMaterials } from "./materials";
import type { MossSettings } from "./settings";

export interface HabitatSystem {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  ambient: THREE.HemisphereLight;
  sky: SkyMesh;
  fog: THREE.FogExp2;
  woodland: WoodlandSystem;
  updateLighting: (settings: MossSettings) => void;
  refreshEnvironment: () => void;
  dispose: () => void;
}

export function createHabitat(
  scene: THREE.Scene,
  renderer: THREE.WebGPURenderer,
  materials: MossMaterials,
  settings: MossSettings,
): HabitatSystem {
  const woodland = createWoodland(materials.stone);
  const sky = new SkyMesh();
  sky.name = "Blue-hour SkyMesh";
  sky.renderOrder = -1;
  sky.scale.setScalar(450000);
  sky.frustumCulled = false;
  sky.turbidity.value = 2;
  sky.rayleigh.value = 3;
  sky.mieCoefficient.value = 0.002;
  sky.mieDirectionalG.value = 0.8;
  sky.cloudCoverage.value = 0.25;
  sky.cloudDensity.value = 0.35;
  sky.cloudSpeed.value = 0;

  const fog = new THREE.FogExp2("#18283d", 0.012);
  const ambient = new THREE.HemisphereLight("#afc4e8", "#35443e", 1.05);

  const sun = new THREE.DirectionalLight("#a3bee8", 1.15);
  sun.name = "Soft skylight";
  sun.target.position.set(0, 0.7, 0);
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -3.4;
  sun.shadow.camera.right = 3.4;
  sun.shadow.camera.top = 3.4;
  sun.shadow.camera.bottom = -3.4;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 14;
  sun.shadow.normalBias = 0.001;
  sun.shadow.bias = -0.000025;
  sun.shadow.radius = settings.shadowRadius;
  (
    sun.shadow as THREE.DirectionalLightShadow & { filterNode?: unknown }
  ).filterNode = createSoftShadowFilter(sun.shadow);

  const group = new THREE.Group();
  group.name = "Woodland habitat";
  group.add(woodland.group, sky, ambient, sun, sun.target);

  const cool = new THREE.Color("#a3bee8");
  const warm = new THREE.Color("#fff7e7");
  const duskFill = new THREE.Color("#afc4e8");
  const dayFill = new THREE.Color("#e2edf1");
  const duskGround = new THREE.Color("#35443e");
  const dayGround = new THREE.Color("#626747");
  const duskFog = new THREE.Color("#18283d");
  const dayFog = new THREE.Color("#364b3a");

  function updateLighting(current: MossSettings) {
    const azimuth = THREE.MathUtils.degToRad(current.sunAzimuth);
    const elevation = THREE.MathUtils.degToRad(current.sunHeight);
    const day = THREE.MathUtils.smoothstep(current.sunHeight, 0, 12);
    sky.sunPosition.value.setFromSphericalCoords(
      1,
      Math.PI / 2 - elevation,
      azimuth,
    );
    const keyElevation = THREE.MathUtils.degToRad(
      THREE.MathUtils.lerp(55, current.sunHeight, day),
    );
    sun.position
      .setFromSphericalCoords(8, Math.PI / 2 - keyElevation, azimuth)
      .add(sun.target.position);
    sun.color.copy(cool).lerp(warm, day);
    sun.intensity = 1.15 + day * 2.05;
    sun.shadow.radius = current.shadowRadius;
    ambient.color.copy(duskFill).lerp(dayFill, day);
    ambient.groundColor.copy(duskGround).lerp(dayGround, day);
    ambient.intensity = 1.05 - day * 0.3;
    fog.color.copy(duskFog).lerp(dayFog, day);
    fog.density = 0.012 - day * 0.008;
  }

  updateLighting(settings);

  // Woodland geometry and sky supply the reflection and diffuse environment.
  // Keep the floating rocks out of the probe; no images or precomputed maps.
  const capture = new THREE.Scene();
  capture.fog = fog;
  const pmrem = new THREE.PMREMGenerator(renderer);
  let environment: THREE.RenderTarget | null = null;

  function refreshEnvironment() {
    const parent = group.parent;
    capture.add(group);
    sky.showSunDisc.value = 0;
    sun.castShadow = false;
    try {
      const next = pmrem.fromScene(capture, 0.015, 0.1, 115, {
        position: new THREE.Vector3(0, 1.1, 0),
        size: 256,
      });
      scene.environment = next.texture;
      environment?.dispose();
      environment = next;
    } finally {
      sky.showSunDisc.value = 1;
      sun.castShadow = true;
      if (parent) parent.add(group);
      else capture.remove(group);
    }
  }

  scene.environmentIntensity = 0.9;
  scene.background = new THREE.Color("#18283d");
  scene.fog = fog;
  refreshEnvironment();

  return {
    group,
    sun,
    ambient,
    sky,
    fog,
    woodland,
    updateLighting,
    refreshEnvironment,
    dispose() {
      woodland.dispose();
      sky.geometry.dispose();
      sky.material.dispose();
      environment?.dispose();
      pmrem.dispose();
      sun.dispose();
      ambient.dispose();
      if (scene.environment === environment?.texture) {
        scene.environment = null;
      }
    },
  };
}
