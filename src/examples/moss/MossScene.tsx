import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three/webgpu";
import { ClusteredLighting } from "three/addons/lighting/ClusteredLighting.js";
import { createMaterials, type MossMaterials } from "./materials";
import { createGarden, type GardenSystem } from "./garden";
import { createHabitat, type HabitatSystem } from "./habitat";
import {
  createFireflies,
  FIREFLY_COUNT,
  type FirefliesSystem,
} from "./fireflies";
import {
  createBackgroundLight,
  type BackgroundLightSystem,
} from "./backgroundLight";
import {
  createPostProcessing,
  type MossPostProcessingSystem,
} from "./postProcessing";
import { cameraLiftProgress } from "./floatingRocks";
import { groundHeight } from "./woodland";
import type { MossDrawingPipeline } from "./mossPipeline";
import type { MossSettings } from "./settings";

export interface MossSceneActions {
  resetView: () => void;
  refreshEnvironment: () => void;
}

interface MossSceneProps {
  settings: MossSettings;
  onStatus: (message: string | null) => void;
  onError: (message: string) => void;
  onFocusMark: (pos: { x: number; y: number } | null) => void;
  actionsRef: RefObject<MossSceneActions | null>;
}

interface MossWorld {
  materials: MossMaterials;
  garden: GardenSystem;
  habitat: HabitatSystem;
  fireflies: FirefliesSystem;
  backgroundLight: BackgroundLightSystem;
  focusSurfaces: THREE.Object3D[];
}

type RendererWithPipeline = THREE.WebGPURenderer & {
  drawingPipeline?: MossDrawingPipeline;
};

type OrbitControlsInstance = ComponentRef<typeof OrbitControls>;

function getOpeningOffset(world: MossWorld): number {
  const heroLayout = world.garden.rocks[0].layout;
  const groundY = heroLayout.groundY ?? heroLayout.center[1];
  return (
    -(heroLayout.center[1] - groundY) *
    (1 - cameraLiftProgress(world.materials.time.value))
  );
}

function syncFrameState(
  world: MossWorld,
  post: MossPostProcessingSystem,
  renderer: RendererWithPipeline,
  camera: THREE.PerspectiveCamera,
  controls: OrbitControlsInstance,
  current: MossSettings,
): void {
  const t = world.materials.time.value;
  world.materials.wetness.value = current.wetness;
  world.materials.wind.value = current.breeze;
  world.materials.moss.translucencyNode.value = current.translucency;
  renderer.toneMappingExposure = current.exposure;
  post.enabled.value = current.depthOfField ? 1 : 0;
  post.depthRange.value = current.depthRange;
  post.aperture.value = current.aperture;
  post.saturation.value = current.saturation;
  post.grading.strength.value = current.gradeStrength;
  post.grading.contrast.value = current.gradeContrast;
  post.grading.shadows.value = current.gradeShadows;
  post.grading.highlights.value = current.gradeHighlights;

  world.garden.update(t);
  world.fireflies.update(
    t,
    current.fireflies,
    current.fireflyBrightness,
    current.fireflyLighting,
  );
  world.backgroundLight.update(
    t,
    current.backgroundLight,
    current.backgroundLightBrightness,
  );

  const meshlets = renderer.drawingPipeline;
  if (meshlets) {
    const macroDetail = THREE.MathUtils.smoothstep(
      world.garden.distanceToSurface(camera.position),
      0.55,
      2.3,
    );
    meshlets.lodThreshold =
      current.lod * THREE.MathUtils.lerp(0.18, 1, macroDetail);
    meshlets.debug = current.meshlets;
  }

  const moved = world.garden.keepCameraOutside(camera.position);
  const floor = groundHeight(camera.position.x, camera.position.z) + 0.25;
  if (camera.position.y < floor) {
    camera.position.y = floor;
    camera.lookAt(controls.target);
  } else if (moved) {
    camera.lookAt(controls.target);
  }
}

const MossScene = ({
  settings,
  onStatus,
  onError,
  onFocusMark,
  actionsRef,
}: MossSceneProps) => {
  const getThree = useThree((state) => state.get);
  const size = useThree((state) => state.size);

  const [world, setWorld] = useState<MossWorld | null>(null);

  const worldRef = useRef<MossWorld | null>(null);
  const controlsRef = useRef<OrbitControlsInstance | null>(null);
  const postRef = useRef<MossPostProcessingSystem | null>(null);
  const settingsRef = useRef<MossSettings>(settings);
  const dirtyRef = useRef(true);
  const hasCompiledRef = useRef(false);
  const focusPointRef = useRef(new THREE.Vector3(0, 2.2, 0));
  const responsiveScaleRef = useRef(
    Math.max(1, 0.95 / (size.width / Math.max(1, size.height))),
  );
  const cameraLiftOffsetRef = useRef(0);
  const focusTimerRef = useRef<number | null>(null);

  // Reusable scratch objects for picking without per-event allocations.
  const raycasterRef = useRef(new THREE.Raycaster());
  const pointerRef = useRef(new THREE.Vector2());
  const hitMatrixRef = useRef(new THREE.Matrix4());
  const instanceMatrixRef = useRef(new THREE.Matrix4());
  const hitNormalMatrixRef = useRef(new THREE.Matrix3());
  const hitNormalRef = useRef(new THREE.Vector3());

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
  }, []);

  useEffect(() => {
    settingsRef.current = settings;
    dirtyRef.current = true;
  }, [settings]);

  const resetView = useCallback(
    (targetWorld: MossWorld | null) => {
      const controls = controlsRef.current;
      if (!targetWorld || !controls) return;
      const camera = getThree().camera as THREE.PerspectiveCamera;
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      onFocusMark(null);
      const prevDamping = controls.enableDamping;
      controls.enableDamping = false;
      controls.autoRotate = false;
      controls.update();
      controls.target.set(0, 2.2, 0);
      camera.position
        .set(1.2, 3.45, 5)
        .sub(controls.target)
        .multiplyScalar(responsiveScaleRef.current)
        .add(controls.target);
      const liftOffset = getOpeningOffset(targetWorld);
      cameraLiftOffsetRef.current = liftOffset;
      controls.target.y += liftOffset;
      camera.position.y += liftOffset;
      focusPointRef.current.copy(controls.target);
      controls.update();
      controls.enableDamping = prevDamping;
      controls.autoRotate =
        settingsRef.current.autoOrbit && !settingsRef.current.pause;
      dirtyRef.current = true;
    },
    [getThree, onFocusMark],
  );

  // Expose imperative actions to the React overlay (Reset view, Refresh IBL).
  useEffect(() => {
    actionsRef.current = {
      resetView: () => resetView(worldRef.current),
      refreshEnvironment: () => {
        const currentWorld = worldRef.current;
        if (!currentWorld) return;
        currentWorld.habitat.refreshEnvironment();
        dirtyRef.current = true;
      },
    };
    return () => {
      actionsRef.current = null;
    };
  }, [actionsRef, resetView]);

  // Responsive framing when viewport aspect changes.
  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls || size.height <= 0) return;
    const camera = getThree().camera as THREE.PerspectiveCamera;
    const aspect = size.width / size.height;
    const nextScale = Math.max(1, 0.95 / aspect);
    camera.position
      .sub(controls.target)
      .multiplyScalar(nextScale / responsiveScaleRef.current)
      .add(controls.target);
    responsiveScaleRef.current = nextScale;
    dirtyRef.current = true;
  }, [getThree, size.height, size.width]);

  // Phase 1: Build procedural geometry, habitat IBL, ClusteredLighting, and fireflies.
  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    let created: MossWorld | null = null;

    const buildWorld = async () => {
      try {
        const { gl, scene } = getThree();
        const renderer = gl as unknown as RendererWithPipeline;
        onStatus("Growing moss…");
        const materials = createMaterials(settingsRef.current);
        const garden = await createGarden(
          materials,
          (msg) => {
            if (!cancelled) onStatus(msg);
          },
          () => cancelled,
        );
        if (!garden || cancelled) {
          materials.dispose();
          return;
        }
        garden.setSporophytes(settingsRef.current.sporophytes);
        garden.setDensity(settingsRef.current.density);

        onStatus("Growing woodland and gathering light…");
        await new Promise<void>((resolve) => {
          rafId = requestAnimationFrame(() => resolve());
        });
        if (cancelled) {
          garden.dispose();
          materials.dispose();
          return;
        }

        const habitat = createHabitat(
          scene,
          renderer,
          materials,
          settingsRef.current,
        );

        // Install ClusteredLighting after initial static PMREM capture.
        if (!(renderer.lighting instanceof ClusteredLighting)) {
          renderer.lighting.dispose();
          renderer.lighting = new ClusteredLighting(
            FIREFLY_COUNT + 1,
            32,
            24,
            FIREFLY_COUNT + 1,
          );
        }

        const fireflies = createFireflies(
          garden.rocks.map((rock) => rock.layout),
          (index, out) => out.copy(garden.rocks[index].reaction.offset),
        );
        const backgroundLight = createBackgroundLight();

        created = {
          materials,
          garden,
          habitat,
          fireflies,
          backgroundLight,
          focusSurfaces: [
            ...garden.focusSurfaces,
            ...habitat.woodland.focusSurfaces,
          ],
        };
        worldRef.current = created;
        setWorld(created);
      } catch (err) {
        if (!cancelled) {
          onError(err instanceof Error ? err.message : String(err));
        }
      }
    };

    // Defer by one animation frame so React StrictMode cancels mount #1 before
    // generating 20M triangles of procedural geometry or creating GPU probes.
    rafId = requestAnimationFrame(() => {
      if (!cancelled) void buildWorld();
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      worldRef.current = null;
      if (created) {
        created.garden.dispose();
        created.habitat.dispose();
        created.fireflies.dispose();
        created.backgroundLight.dispose();
        created.materials.dispose();
      }
      setWorld(null);
    };
  }, [getThree, onError, onStatus]);

  // Phase 2: Build & compile the WebGPU TSL post-processing RenderPipeline.
  // Rebuilds cleanly whenever MSAA or Ambient Occlusion toggles.
  useEffect(() => {
    if (!world) return;
    let cancelled = false;
    let rafId = 0;
    let post: MossPostProcessingSystem | null = null;

    const setupPost = async () => {
      try {
        const currentWorld = worldRef.current;
        if (!currentWorld) return;
        const { gl, scene, camera } = getThree();
        const renderer = gl as unknown as RendererWithPipeline;
        const perspCamera = camera as THREE.PerspectiveCamera;
        if (!hasCompiledRef.current) {
          resetView(currentWorld);
          onStatus("Preparing meshlets and light…");
        }
        post = createPostProcessing(
          renderer,
          scene,
          perspCamera,
          settingsRef.current,
          currentWorld.garden.group,
          currentWorld.fireflies,
        );
        await post.compile();
        if (cancelled) {
          post.dispose();
          return;
        }
        postRef.current = post;
        hasCompiledRef.current = true;
        dirtyRef.current = true;
        onStatus(null);
      } catch (err) {
        if (!cancelled) {
          onError(err instanceof Error ? err.message : String(err));
        }
      }
    };

    // Wait one rAF so R3F commits <primitive> children into scene first.
    rafId = requestAnimationFrame(() => {
      if (!cancelled) void setupPost();
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      postRef.current = null;
      post?.dispose();
    };
  }, [
    getThree,
    onError,
    onStatus,
    resetView,
    settings.ambientOcclusion,
    settings.msaa,
    world,
  ]);

  // Sync discrete geometry / lighting settings.
  useEffect(() => {
    const currentWorld = worldRef.current;
    if (!currentWorld) return;
    currentWorld.garden.setDensity(settings.density);
    dirtyRef.current = true;
  }, [settings.density, world]);

  useEffect(() => {
    const currentWorld = worldRef.current;
    if (!currentWorld) return;
    currentWorld.garden.setSporophytes(settings.sporophytes);
    dirtyRef.current = true;
  }, [settings.sporophytes, world]);

  useEffect(() => {
    const currentWorld = worldRef.current;
    if (!currentWorld) return;
    currentWorld.habitat.updateLighting(settings);
    dirtyRef.current = true;
  }, [
    settings,
    settings.shadowRadius,
    settings.sunAzimuth,
    settings.sunHeight,
    world,
  ]);

  // Pointer tap (nudge rock) and double-click (focus surface or reset view).
  // Raycasts only against the lightweight stone/bed/outcrop/ground surfaces,
  // never against the 20.7M-triangle instanced moss leaves.
  useEffect(() => {
    if (!world) return;
    const { gl } = getThree();
    const canvas = gl.domElement;
    const abort = new AbortController();

    const pickSurface = (clientX: number, clientY: number) => {
      const currentWorld = worldRef.current;
      if (!currentWorld) return undefined;
      const camera = getThree().camera as THREE.PerspectiveCamera;
      const rect = canvas.getBoundingClientRect();
      pointerRef.current.set(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((clientY - rect.top) / rect.height) * 2,
      );
      camera.updateMatrixWorld();
      raycasterRef.current.setFromCamera(pointerRef.current, camera);
      return raycasterRef.current.intersectObjects(
        currentWorld.focusSurfaces.filter((obj) => obj.visible),
        false,
      )[0];
    };

    canvas.addEventListener(
      "pointerdown",
      (event: PointerEvent) => {
        const currentWorld = worldRef.current;
        if (!currentWorld || !event.isPrimary || event.button !== 0) return;
        const hit = pickSurface(event.clientX, event.clientY);
        if (
          hit &&
          currentWorld.garden.nudge(
            hit.object,
            hit.point,
            raycasterRef.current.ray.direction,
            currentWorld.materials.time.value,
          )
        ) {
          dirtyRef.current = true;
        }
      },
      { signal: abort.signal },
    );

    canvas.addEventListener(
      "dblclick",
      (event: MouseEvent) => {
        const currentWorld = worldRef.current;
        const controls = controlsRef.current;
        if (!currentWorld || !controls) return;
        const camera = getThree().camera as THREE.PerspectiveCamera;
        const hit = pickSurface(event.clientX, event.clientY);
        if (
          !hit ||
          !hit.face ||
          hit.point.distanceTo(currentWorld.garden.rocks[0].pivot.position) >
            controls.maxDistance
        ) {
          resetView(currentWorld);
          return;
        }
        hitMatrixRef.current.copy(hit.object.matrixWorld);
        if (hit.instanceId !== undefined) {
          (hit.object as THREE.InstancedMesh).getMatrixAt(
            hit.instanceId,
            instanceMatrixRef.current,
          );
          hitMatrixRef.current.multiply(instanceMatrixRef.current);
        }
        hitNormalMatrixRef.current.getNormalMatrix(hitMatrixRef.current);
        hitNormalRef.current
          .copy(hit.face.normal)
          .applyMatrix3(hitNormalMatrixRef.current)
          .normalize();
        focusPointRef.current
          .copy(hit.point)
          .addScaledVector(
            hitNormalRef.current,
            hit.object.userData.isMossBed ? 0.055 : 0.01,
          );

        const rect = canvas.getBoundingClientRect();
        onFocusMark({
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        });
        if (focusTimerRef.current !== null) {
          window.clearTimeout(focusTimerRef.current);
        }
        focusTimerRef.current = window.setTimeout(() => {
          onFocusMark(null);
          focusTimerRef.current = null;
        }, 650);

        camera.position.lerp(focusPointRef.current, 0.45);
        controls.target.lerp(focusPointRef.current, 0.7);
        controls.update();
        dirtyRef.current = true;
      },
      { signal: abort.signal },
    );

    return () => abort.abort();
  }, [getThree, onFocusMark, resetView, world]);

  // Priority -2: Follow opening camera ascent before Drei OrbitControls (-1) updates.
  useFrame((state) => {
    const currentWorld = worldRef.current;
    const controls = controlsRef.current;
    if (!currentWorld || !postRef.current || !controls || document.hidden) {
      return;
    }
    const offset = getOpeningOffset(currentWorld);
    const delta = offset - cameraLiftOffsetRef.current;
    if (delta !== 0) {
      state.camera.position.y += delta;
      controls.target.y += delta;
      focusPointRef.current.y += delta;
      cameraLiftOffsetRef.current = offset;
      dirtyRef.current = true;
    }
  }, -2);

  // Priority 1: Advance animation, sync TSL uniforms, clamp camera clearance, and
  // render via the WebGPU RenderPipeline (suppressing R3F's default gl.render).
  useFrame((state, delta) => {
    const currentWorld = worldRef.current;
    const post = postRef.current;
    const controls = controlsRef.current;
    if (!currentWorld || !post || !controls || document.hidden) return;

    const current = settingsRef.current;
    if (!current.pause) {
      currentWorld.materials.time.value += Math.min(delta, 0.05);
      dirtyRef.current = true;
    }

    if (!dirtyRef.current) return;

    syncFrameState(
      currentWorld,
      post,
      state.gl as unknown as RendererWithPipeline,
      state.camera as THREE.PerspectiveCamera,
      controls,
      current,
    );

    post.render();
    dirtyRef.current = false;
  }, 1);

  return (
    <>
      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableDamping
        enablePan
        minDistance={0.28}
        maxDistance={10}
        maxPolarAngle={Math.PI * 0.8}
        minPolarAngle={0.08}
        autoRotate={settings.autoOrbit && !settings.pause}
        autoRotateSpeed={-0.8}
        zoomSpeed={0.65}
        onChange={markDirty}
      />
      {world && (
        <>
          <primitive object={world.garden.group} />
          <primitive object={world.habitat.group} />
          <primitive object={world.fireflies.group} />
          <primitive object={world.backgroundLight.light} />
        </>
      )}
    </>
  );
};

export default MossScene;
