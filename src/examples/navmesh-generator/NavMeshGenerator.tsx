import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { Canvas } from "@react-three/fiber";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { NavMesh, NavMeshQuery } from "recast-navigation";
import { NavMeshScene } from "./NavMeshScene";
import {
  buildNavMeshFromGeometry,
  createSampleScene,
  DEFAULT_NAVMESH_PARAMS,
  DEFAULT_SIMPLE_NAVMESH_CONFIG,
  disposeNavMeshIntermediates,
  disposeObject3D,
  downloadNavMeshBin,
  downloadNavMeshGlb,
  ensureRecast,
  estimateVoxelGrid,
  extractGeometryFromObject,
  pruneNavMeshAtPoint,
  resolveSimpleNavMeshParams,
  restoreAllNavMeshPolys,
  type CylinderRegion,
  type ExtractedGeometry,
  type NavMeshIntermediates,
  type NavMeshParams,
  type NavMeshStats,
  type ObstacleBox,
  type SimpleNavMeshConfig,
  type SimpleNavMeshQuality,
} from "./recastUtils";
import "./navmesh-generator.css";

interface LoadedModel {
  name: string;
  object: THREE.Object3D;
  geometry: ExtractedGeometry;
  radius: number;
  isSample: boolean;
}

interface GeneratedNavMesh {
  navMesh: NavMesh;
  binData: Uint8Array;
  stats: NavMeshStats;
  intermediates: NavMeshIntermediates | null;
  version: number;
  builtBoxes: ObstacleBox[];
  builtCh: number;
  builtWalkableClimb: number;
}

interface PathTestState {
  start: THREE.Vector3 | null;
  end: THREE.Vector3 | null;
  points: THREE.Vector3[];
  distance: number | null;
  message: string | null;
}

const EMPTY_PATH: PathTestState = {
  start: null,
  end: null,
  points: [],
  distance: null,
  message: null,
};

const DEFAULT_REGION: CylinderRegion = {
  enabled: true,
  centerX: 0,
  centerY: 0,
  centerZ: 0,
  radius: 10,
  upHeight: 5,
  downHeight: 2,
};

function createDefaultRegion(
  geometry: ExtractedGeometry,
  enabled = true,
): CylinderRegion {
  const centerX = Number(
    ((geometry.boundsMin[0] + geometry.boundsMax[0]) * 0.5).toFixed(2),
  );
  const centerZ = Number(
    ((geometry.boundsMin[2] + geometry.boundsMax[2]) * 0.5).toFixed(2),
  );
  const spansZeroY = geometry.boundsMin[1] <= 0 && geometry.boundsMax[1] >= 0;
  const centerY = spansZeroY
    ? 0
    : Number(((geometry.boundsMin[1] + geometry.boundsMax[1]) * 0.5).toFixed(2));
  const halfDiag =
    Math.hypot(geometry.boundsSize[0], geometry.boundsSize[2]) * 0.5;
  const snappedRadius = Math.ceil(halfDiag * 2) / 2;
  const radius = Math.max(2, Math.min(30, snappedRadius));
  const aboveSpan = Math.max(1, geometry.boundsMax[1] - centerY + 0.5);
  const belowSpan = Math.max(1, centerY - geometry.boundsMin[1] + 0.5);
  const upHeight = Number(Math.max(1, Math.min(20, aboveSpan)).toFixed(1));
  const downHeight = Number(Math.max(1, Math.min(10, belowSpan)).toFixed(1));

  return {
    enabled,
    centerX,
    centerY,
    centerZ,
    radius,
    upHeight,
    downHeight,
  };
}

type ConfigMode = "simple" | "advanced";

const SIMPLE_QUALITY_OPTIONS: Array<{
  value: SimpleNavMeshQuality;
  label: string;
  hint: string;
}> = [
  {
    value: "fast",
    label: "Nhanh",
    hint: "Tạo nhanh, nhẹ — phù hợp không gian rộng hoặc xem thử (ô 0.3m).",
  },
  {
    value: "balanced",
    label: "Cân bằng",
    hint: "Mặc định — cân bằng tốt giữa tốc độ và độ chính xác (ô 0.2m).",
  },
  {
    value: "fine",
    label: "Chi tiết",
    hint: "Mịn và bám sát lối hẹp / cầu thang — tạo chậm hơn (ô 0.1m).",
  },
];

type NumericParamKey = Exclude<keyof NavMeshParams, "keepIntermediates">;

const CONFIG_FIELDS: Array<{
  key: NumericParamKey;
  label: string;
  step: number;
  min?: number;
  max?: number;
}> = [
  { key: "cs", label: "Cell Size", step: 0.05, min: 0.01, max: 5 },
  { key: "ch", label: "Cell Height", step: 0.05, min: 0.01, max: 5 },
  { key: "tileSize", label: "Tile Size", step: 1, min: 0, max: 256 },
  { key: "borderSize", label: "Border Size", step: 1, min: 0, max: 64 },
  {
    key: "walkableSlopeAngle",
    label: "Walkable Slope Angle",
    step: 1,
    min: 0,
    max: 89,
  },
  { key: "walkableHeight", label: "Walkable Height", step: 0.5, min: 0 },
  { key: "walkableClimb", label: "Walkable Climb", step: 0.5, min: 0 },
  { key: "walkableRadius", label: "Walkable Radius", step: 0.5, min: 0 },
  { key: "maxEdgeLen", label: "Max Edge Length", step: 1, min: 0 },
  {
    key: "maxSimplificationError",
    label: "Max Simplification Error",
    step: 0.1,
    min: 0,
  },
  { key: "minRegionArea", label: "Min Region Area", step: 1, min: 0 },
  { key: "mergeRegionArea", label: "Merge Region Area", step: 1, min: 0 },
  {
    key: "maxVertsPerPoly",
    label: "Max Verts Per Poly",
    step: 1,
    min: 3,
    max: 6,
  },
  { key: "detailSampleDist", label: "Detail Sample Dist", step: 0.5, min: 0 },
  {
    key: "detailSampleMaxError",
    label: "Detail Sample Max Error",
    step: 0.1,
    min: 0,
  },
  {
    key: "expectedLayersPerTile",
    label: "Expected Layers Per Tile",
    step: 1,
    min: 1,
  },
  { key: "maxLayers", label: "Max Layers", step: 1, min: 1 },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getBoundingRadius(object: THREE.Object3D): number {
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return 5;
  return Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 0.5);
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

export default function NavMeshGenerator() {
  const [model, setModel] = useState<LoadedModel | null>(null);
  const [configMode, setConfigMode] = useState<ConfigMode>("simple");
  const [simpleConfig, setSimpleConfig] = useState<SimpleNavMeshConfig>(
    DEFAULT_SIMPLE_NAVMESH_CONFIG,
  );
  const [params, setParams] = useState<NavMeshParams>(DEFAULT_NAVMESH_PARAMS);
  const [region, setRegion] = useState<CylinderRegion>(DEFAULT_REGION);
  const [pickCenterEnabled, setPickCenterEnabled] = useState(false);
  const [obstacleBoxes, setObstacleBoxes] = useState<ObstacleBox[]>([]);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [placeBoxEnabled, setPlaceBoxEnabled] = useState(false);
  const [generated, setGenerated] = useState<GeneratedNavMesh | null>(null);
  const [urlInput, setUrlInput] = useState("");

  const [isLoadingModel, setIsLoadingModel] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isExportingGlb, setIsExportingGlb] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusText, setStatusText] = useState("Đang khởi tạo mẫu demo…");

  const [panelOpen, setPanelOpen] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  // Display options
  const [showModel, setShowModel] = useState(true);
  const [modelOpacity, setModelOpacity] = useState(1);
  const [showNavMesh, setShowNavMesh] = useState(true);
  const [showWireframe, setShowWireframe] = useState(true);
  const [showHeightfield, setShowHeightfield] = useState(false);
  const [navMeshOpacity, setNavMeshOpacity] = useState(0.55);
  const [showGrid, setShowGrid] = useState(true);
  const [showBoxes, setShowBoxes] = useState(true);

  // Interactive modes (prune connected region / pathfinding test)
  const [pruneModeEnabled, setPruneModeEnabled] = useState(false);
  const [pathTestEnabled, setPathTestEnabled] = useState(false);
  const [pathState, setPathState] = useState<PathTestState>(EMPTY_PATH);

  const dragDepthRef = useRef(0);
  const boxSeqRef = useRef(0);
  const resourcesRef = useRef<{
    loadSeq: number;
    buildSeq: number;
    blobUrl: string | null;
    modelObj: THREE.Object3D | null;
    navMesh: NavMesh | null;
    intermediates: NavMeshIntermediates | null;
    navQuery: NavMeshQuery | null;
    renderer: THREE.WebGLRenderer | null;
    ktx2Detected: boolean;
    loader: {
      gltf: GLTFLoader;
      draco: DRACOLoader;
      ktx2: KTX2Loader;
    } | null;
  }>({
    loadSeq: 0,
    buildSeq: 0,
    blobUrl: null,
    modelObj: null,
    navMesh: null,
    intermediates: null,
    navQuery: null,
    renderer: null,
    ktx2Detected: false,
    loader: null,
  });

  const getLoader = useCallback(() => {
    const res = resourcesRef.current;
    if (!res.loader) {
      const draco = new DRACOLoader();
      draco.setDecoderPath("/draco/");

      const ktx2 = new KTX2Loader();
      ktx2.setTranscoderPath("/basis/");

      const gltf = new GLTFLoader();
      gltf.setDRACOLoader(draco);
      gltf.setKTX2Loader(ktx2);
      gltf.setMeshoptDecoder(MeshoptDecoder);

      res.loader = { gltf, draco, ktx2 };
      res.ktx2Detected = false;
    }

    if (res.renderer && !res.ktx2Detected) {
      res.loader.ktx2.detectSupport(res.renderer);
      res.ktx2Detected = true;
    }

    return res.loader.gltf;
  }, []);

  const clearNavMesh = useCallback(() => {
    const res = resourcesRef.current;
    res.navQuery?.destroy();
    res.navQuery = null;
    res.navMesh?.destroy();
    res.navMesh = null;
    disposeNavMeshIntermediates(res.intermediates);
    res.intermediates = null;
    setGenerated(null);
    setPruneModeEnabled(false);
    setPathState(EMPTY_PATH);
  }, []);

  const replaceModel = useCallback(
    (next: LoadedModel) => {
      clearNavMesh();
      const res = resourcesRef.current;
      if (res.modelObj) {
        disposeObject3D(res.modelObj);
      }
      res.modelObj = next.object;
      setModel(next);
      setObstacleBoxes([]);
      setSelectedBoxId(null);
      setPlaceBoxEnabled(false);
    },
    [clearNavMesh],
  );

  const runBuild = useCallback(
    async (
      geometry: ExtractedGeometry,
      nextParams: NavMeshParams,
      nextRegion: CylinderRegion,
      nextBoxes: ObstacleBox[],
    ) => {
      const res = resourcesRef.current;
      const seq = ++res.buildSeq;
      setError(null);
      setIsGenerating(true);
      setStatusText("Đang sinh NavMesh bằng Recast…");

      // Let the UI paint loading state before running synchronous WASM build
      await nextFrame();
      if (seq !== res.buildSeq) return;

      try {
        const result = await buildNavMeshFromGeometry(
          geometry,
          nextParams,
          nextRegion,
          nextBoxes,
        );
        if (seq !== res.buildSeq) {
          result.navMesh.destroy();
          disposeNavMeshIntermediates(result.intermediates);
          return;
        }
        res.navQuery?.destroy();
        res.navQuery = null;
        res.navMesh?.destroy();
        res.navMesh = result.navMesh;
        disposeNavMeshIntermediates(res.intermediates);
        res.intermediates = result.intermediates;

        setGenerated({
          ...result,
          version: 0,
          builtBoxes: nextBoxes.map((b) => ({ ...b })),
          builtCh: Math.max(0.01, nextParams.ch),
          builtWalkableClimb: Math.max(0, nextParams.walkableClimb),
        });
        setPruneModeEnabled(false);
        setPlaceBoxEnabled(false);
        setPathState(EMPTY_PATH);
        setShowNavMesh(true);
        if (!result.intermediates) {
          setShowHeightfield(false);
        }
        const boxNote =
          nextBoxes.length > 0 ? ` · tránh ${nextBoxes.length} decor box` : "";
        setStatusText(
          `Đã sinh ${result.stats.polyCount.toLocaleString()} polygon (${result.stats.mode}${boxNote}) trong ${result.stats.buildTimeMs.toFixed(0)} ms`,
        );
      } catch (err) {
        if (seq !== res.buildSeq) return;
        const msg =
          err instanceof Error ? err.message : "Sinh NavMesh thất bại.";
        setError(msg);
        setStatusText("Sinh NavMesh thất bại");
      } finally {
        if (seq === res.buildSeq) {
          setIsGenerating(false);
        }
      }
    },
    [],
  );

  const loadSample = useCallback(async () => {
    const res = resourcesRef.current;
    const seq = ++res.loadSeq;
    if (res.blobUrl) {
      URL.revokeObjectURL(res.blobUrl);
      res.blobUrl = null;
    }

    setError(null);
    setIsLoadingModel(false);
    const sampleObj = createSampleScene();
    const geometry = extractGeometryFromObject(sampleObj);
    const radius = getBoundingRadius(sampleObj);

    if (seq !== res.loadSeq) {
      disposeObject3D(sampleObj);
      return;
    }

    const nextRegion = createDefaultRegion(geometry, true);
    replaceModel({
      name: "sample-room",
      object: sampleObj,
      geometry,
      radius,
      isSample: true,
    });
    setSimpleConfig(DEFAULT_SIMPLE_NAVMESH_CONFIG);
    setParams(DEFAULT_NAVMESH_PARAMS);
    setRegion(nextRegion);
    setPickCenterEnabled(false);
    const buildRegion =
      configMode === "simple"
        ? { ...nextRegion, unlimitedHeight: true }
        : nextRegion;
    await runBuild(geometry, DEFAULT_NAVMESH_PARAMS, buildRegion, []);
  }, [configMode, replaceModel, runBuild]);

  // Initial load of built-in sample scene + cleanup on unmount
  useEffect(() => {
    const res = resourcesRef.current;
    let cancelled = false;

    const initSample = async () => {
      const seq = ++res.loadSeq;
      try {
        await ensureRecast();
        if (cancelled || seq !== res.loadSeq) return;

        const sampleObj = createSampleScene();
        const geometry = extractGeometryFromObject(sampleObj);
        const radius = getBoundingRadius(sampleObj);
        const initialRegion = createDefaultRegion(geometry, true);
        const result = await buildNavMeshFromGeometry(
          geometry,
          DEFAULT_NAVMESH_PARAMS,
          { ...initialRegion, unlimitedHeight: true },
        );

        if (cancelled || seq !== res.loadSeq) {
          result.navMesh.destroy();
          disposeNavMeshIntermediates(result.intermediates);
          disposeObject3D(sampleObj);
          return;
        }

        if (res.modelObj) disposeObject3D(res.modelObj);
        res.modelObj = sampleObj;
        res.navQuery?.destroy();
        res.navQuery = null;
        res.navMesh?.destroy();
        res.navMesh = result.navMesh;
        disposeNavMeshIntermediates(res.intermediates);
        res.intermediates = result.intermediates;

        setModel({
          name: "sample-room",
          object: sampleObj,
          geometry,
          radius,
          isSample: true,
        });
        setRegion(initialRegion);
        setGenerated({
          ...result,
          version: 0,
          builtBoxes: [],
          builtCh: DEFAULT_NAVMESH_PARAMS.ch,
          builtWalkableClimb: DEFAULT_NAVMESH_PARAMS.walkableClimb,
        });
        setStatusText(
          `Đã sinh ${result.stats.polyCount.toLocaleString()} polygon (${result.stats.mode}) trong ${result.stats.buildTimeMs.toFixed(0)} ms`,
        );
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : "Khởi tạo mẫu demo thất bại.",
        );
        setStatusText("Khởi tạo thất bại");
      }
    };

    void initSample();

    return () => {
      cancelled = true;
      res.loadSeq++;
      res.buildSeq++;
      res.navQuery?.destroy();
      res.navQuery = null;
      res.navMesh?.destroy();
      res.navMesh = null;
      disposeNavMeshIntermediates(res.intermediates);
      res.intermediates = null;
      if (res.modelObj) {
        disposeObject3D(res.modelObj);
        res.modelObj = null;
      }
      if (res.blobUrl) {
        URL.revokeObjectURL(res.blobUrl);
        res.blobUrl = null;
      }
      if (res.loader) {
        res.loader.draco.dispose();
        res.loader.ktx2.dispose();
        res.loader = null;
      }
      res.renderer = null;
      res.ktx2Detected = false;
    };
  }, []);

  const loadGltfFromUrl = useCallback(
    async (sourceUrl: string, displayName: string, isBlob: boolean) => {
      const res = resourcesRef.current;
      const seq = ++res.loadSeq;
      res.buildSeq++;
      setError(null);
      setIsLoadingModel(true);
      setStatusText(`Đang tải ${displayName}…`);

      try {
        const loader = getLoader();
        const gltf = await loader.loadAsync(sourceUrl);

        if (seq !== res.loadSeq) {
          disposeObject3D(gltf.scene);
          if (isBlob) URL.revokeObjectURL(sourceUrl);
          return;
        }

        if (res.blobUrl && res.blobUrl !== sourceUrl) {
          URL.revokeObjectURL(res.blobUrl);
        }
        res.blobUrl = isBlob ? sourceUrl : null;

        const geometry = extractGeometryFromObject(gltf.scene);
        if (geometry.triangleCount === 0) {
          disposeObject3D(gltf.scene);
          throw new Error("File không chứa mesh geometry nào.");
        }

        const radius = getBoundingRadius(gltf.scene);
        const fullGrid = estimateVoxelGrid(
          geometry.boundsSize,
          DEFAULT_NAVMESH_PARAMS.cs,
        );
        const isLargeModel = fullGrid.cells > 4_000_000;
        const nextRegion = createDefaultRegion(geometry, true);

        replaceModel({
          name: displayName,
          object: gltf.scene,
          geometry,
          radius,
          isSample: false,
        });
        setRegion(nextRegion);
        setPickCenterEnabled(false);

        setStatusText(
          isLargeModel
            ? `Đã tải ${displayName} — model rộng, vùng sinh mặc định R=${nextRegion.radius}m. Chỉnh bán kính/tâm rồi bấm "Sinh NavMesh"`
            : `Đã tải ${displayName} (${geometry.triangleCount.toLocaleString()} tris) — vùng R=${nextRegion.radius}m, bấm "Sinh NavMesh"`,
        );
      } catch (err) {
        if (seq !== res.loadSeq) return;
        if (isBlob) URL.revokeObjectURL(sourceUrl);
        const msg =
          err instanceof Error ? err.message : "Không thể tải model 3D.";
        setError(msg);
        setStatusText("Lỗi tải model");
      } finally {
        if (seq === res.loadSeq) {
          setIsLoadingModel(false);
        }
      }
    },
    [getLoader, replaceModel],
  );

  const handleFile = useCallback(
    (file: File | undefined | null) => {
      if (!file) return;
      if (!/\.(glb|gltf)$/i.test(file.name)) {
        setError("Chỉ hỗ trợ file định dạng .glb hoặc .gltf.");
        return;
      }
      const blobUrl = URL.createObjectURL(file);
      void loadGltfFromUrl(blobUrl, file.name, true);
    },
    [loadGltfFromUrl],
  );

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    handleFile(e.target.files?.[0]);
    e.target.value = "";
  };

  const handleUrlSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    const name = trimmed.split("/").pop()?.split("?")[0] || "remote-model.glb";
    void loadGltfFromUrl(trimmed, name, false);
  };

  // Drag & Drop handlers
  const onDragEnter = (e: DragEvent) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };
  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  const onDragLeave = (e: DragEvent) => {
    e.preventDefault();
    dragDepthRef.current -= 1;
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0;
      setIsDragging(false);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragging(false);
    handleFile(e.dataTransfer.files?.[0]);
  };

  const handleConfigModeChange = (nextMode: ConfigMode) => {
    setConfigMode(nextMode);
    if (nextMode === "simple") {
      setPlaceBoxEnabled(false);
    }
  };

  const updateSimpleConfig = (patch: Partial<SimpleNavMeshConfig>) => {
    const next = { ...simpleConfig, ...patch };
    setSimpleConfig(next);
    setParams(
      resolveSimpleNavMeshParams(next, model?.geometry.boundsSize, region),
    );
  };

  const handleResetConfig = () => {
    if (configMode === "simple") {
      setSimpleConfig(DEFAULT_SIMPLE_NAVMESH_CONFIG);
      setParams(
        resolveSimpleNavMeshParams(
          DEFAULT_SIMPLE_NAVMESH_CONFIG,
          model?.geometry.boundsSize,
          region,
        ),
      );
    } else {
      setParams(DEFAULT_NAVMESH_PARAMS);
    }
  };

  const handleGenerate = () => {
    if (!model || isGenerating) return;
    if (configMode === "simple") {
      const simpleRegion: CylinderRegion = {
        ...region,
        unlimitedHeight: true,
      };
      const resolved = resolveSimpleNavMeshParams(
        simpleConfig,
        model.geometry.boundsSize,
        simpleRegion,
      );
      void runBuild(model.geometry, resolved, simpleRegion, []);
      return;
    }
    void runBuild(model.geometry, params, region, obstacleBoxes);
  };

  const selectedBox = useMemo(
    () => obstacleBoxes.find((b) => b.id === selectedBoxId) ?? null,
    [obstacleBoxes, selectedBoxId],
  );

  const spawnObstacleBox = useCallback(
    (x: number, y: number, z: number) => {
      const seq = ++boxSeqRef.current;
      const template = selectedBox;
      const newBox: ObstacleBox = {
        id: `box-${seq}`,
        name: `Box ${seq}`,
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        z: Number(z.toFixed(2)),
        width: template?.width ?? 1.4,
        height: template?.height ?? 1.4,
        depth: template?.depth ?? 1.4,
        rotationY: template?.rotationY ?? 0,
      };
      setObstacleBoxes((prev) => [...prev, newBox]);
      setSelectedBoxId(newBox.id);
      setShowBoxes(true);
      setStatusText(
        `Đã đặt ${newBox.name} tại (${newBox.x}, ${newBox.z}) — bấm "Sinh NavMesh" để áp dụng`,
      );
    },
    [selectedBox],
  );

  const handlePlaceBox = useCallback(
    (point: THREE.Vector3) => {
      spawnObstacleBox(point.x, point.y, point.z);
    },
    [spawnObstacleBox],
  );

  const handleAddQuickBox = () => {
    const cx = region.enabled ? region.centerX : 0;
    const cy = region.enabled ? region.centerY : 0;
    const cz = region.enabled ? region.centerZ : 0;
    spawnObstacleBox(cx, cy, cz);
  };

  const updateSelectedBox = (
    key: keyof Omit<ObstacleBox, "id" | "name">,
    raw: string,
  ) => {
    if (!selectedBoxId) return;
    const num = Number(raw);
    if (!Number.isFinite(num)) return;
    const clamped =
      key === "width" || key === "height" || key === "depth"
        ? Math.max(0.1, num)
        : num;
    setObstacleBoxes((prev) =>
      prev.map((b) => (b.id === selectedBoxId ? { ...b, [key]: clamped } : b)),
    );
  };

  const removeBox = (id: string) => {
    setObstacleBoxes((prev) => prev.filter((b) => b.id !== id));
    setSelectedBoxId((prev) => (prev === id ? null : prev));
  };

  const handlePickRegionCenter = useCallback((point: THREE.Vector3) => {
    setRegion((prev) => ({
      ...prev,
      enabled: true,
      centerX: Number(point.x.toFixed(2)),
      centerY: Number(point.y.toFixed(2)),
      centerZ: Number(point.z.toFixed(2)),
    }));
    setPickCenterEnabled(false);
    setStatusText(
      `Đã đặt tâm hình trụ tại (${point.x.toFixed(1)}, ${point.y.toFixed(1)}, ${point.z.toFixed(1)})`,
    );
  }, []);

  const handleResetRegionCenter = () => {
    if (!model) return;
    const base = createDefaultRegion(model.geometry, region.enabled);
    setRegion((prev) => ({
      ...prev,
      centerX: base.centerX,
      centerY: base.centerY,
      centerZ: base.centerZ,
    }));
  };

  const handleDownloadBin = () => {
    if (!generated || !model) return;
    downloadNavMeshBin(generated.binData, model.name);
  };

  const handleDownloadGlb = async () => {
    if (!generated || !model || isExportingGlb) return;
    setIsExportingGlb(true);
    setError(null);
    try {
      await downloadNavMeshGlb(generated.navMesh, model.name);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Xuất file .glb thất bại.",
      );
    } finally {
      setIsExportingGlb(false);
    }
  };

  const handleRestorePruned = () => {
    const navMesh = resourcesRef.current.navMesh;
    if (!navMesh || !generated) return;
    const updated = restoreAllNavMeshPolys(
      navMesh,
      generated.stats,
      generated.builtBoxes,
      generated.builtCh,
      generated.builtWalkableClimb,
    );
    setGenerated((prev) =>
      prev
        ? {
            ...prev,
            binData: updated.binData,
            stats: updated.stats,
            version: prev.version + 1,
          }
        : null,
    );
    setPathState(EMPTY_PATH);
    setPruneModeEnabled(false);
    setError(null);
    setStatusText(
      `Đã khôi phục toàn bộ ${updated.stats.polyCount.toLocaleString()} polygon`,
    );
  };

  const handlePickNavPoint = useCallback(
    (point: THREE.Vector3) => {
      const res = resourcesRef.current;
      const navMesh = res.navMesh;
      if (!navMesh) return;

      if (pruneModeEnabled) {
        if (!generated) return;
        try {
          const pruned = pruneNavMeshAtPoint(
            navMesh,
            { x: point.x, y: point.y, z: point.z },
            generated.stats,
          );
          setGenerated((prev) =>
            prev
              ? {
                  ...prev,
                  binData: pruned.binData,
                  stats: pruned.stats,
                  version: prev.version + 1,
                }
              : null,
          );
          setPathState(EMPTY_PATH);
          setPruneModeEnabled(false);
          setError(null);
          setStatusText(
            pruned.removedCount > 0
              ? `Đã giữ ${pruned.stats.polyCount.toLocaleString()} polygon liên thông, loại bỏ ${pruned.removedCount.toLocaleString()} polygon cô lập`
              : `Toàn bộ ${pruned.stats.polyCount.toLocaleString()} polygon đã liên thông (không có vùng thừa)`,
          );
        } catch (err) {
          setError(
            err instanceof Error ? err.message : "Lọc vùng liên thông thất bại.",
          );
        }
        return;
      }

      if (!res.navQuery) {
        res.navQuery = new NavMeshQuery(navMesh);
      }
      const query = res.navQuery;

      const snapped = query.findClosestPoint(
        { x: point.x, y: point.y, z: point.z },
        { halfExtents: { x: 2, y: 4, z: 2 } },
      );
      const picked = snapped.success
        ? new THREE.Vector3(snapped.point.x, snapped.point.y, snapped.point.z)
        : point.clone();

      setPathState((prev) => {
        if (!prev.start || prev.end) {
          return {
            start: picked,
            end: null,
            points: [],
            distance: null,
            message: "Đã chọn điểm bắt đầu — click điểm đích trên NavMesh.",
          };
        }

        const pathRes = query.computePath(
          { x: prev.start.x, y: prev.start.y, z: prev.start.z },
          { x: picked.x, y: picked.y, z: picked.z },
          { halfExtents: { x: 2, y: 4, z: 2 } },
        );

        if (!pathRes.success || pathRes.path.length === 0) {
          return {
            start: prev.start,
            end: picked,
            points: [],
            distance: null,
            message: "Không tìm thấy đường nối giữa 2 điểm này.",
          };
        }

        const pts = pathRes.path.map((p) => new THREE.Vector3(p.x, p.y, p.z));
        let dist = 0;
        for (let i = 1; i < pts.length; i++) {
          dist += pts[i - 1].distanceTo(pts[i]);
        }

        return {
          start: prev.start,
          end: picked,
          points: pts,
          distance: dist,
          message: `Quãng đường: ${dist.toFixed(2)} m (${pts.length} điểm)`,
        };
      });
    },
    [pruneModeEnabled, generated],
  );

  const updateNumberParam = (key: NumericParamKey, raw: string) => {
    const num = Number(raw);
    if (!Number.isFinite(num)) return;
    setParams((prev) => ({ ...prev, [key]: num }));
  };

  const gridEstimate = useMemo(() => {
    if (!model) return null;
    return estimateVoxelGrid(model.geometry.boundsSize, params.cs, region);
  }, [model, params.cs, region]);

  const maxRegionRadius = useMemo(() => {
    if (!model) return 100;
    const halfDiag =
      Math.hypot(model.geometry.boundsSize[0], model.geometry.boundsSize[2]) *
      0.5;
    return Math.max(10, Math.ceil(halfDiag));
  }, [model]);

  const maxRegionHeight = useMemo(() => {
    if (!model) return 50;
    return Math.max(10, Math.min(200, Math.ceil(model.geometry.boundsSize[1] + 2)));
  }, [model]);

  const isTiled = Math.floor(params.tileSize) > 0;
  const isGridHeavy =
    gridEstimate !== null &&
    gridEstimate.cells > (isTiled ? 4_000_000 : 1_000_000);

  const activeQualityMeta =
    SIMPLE_QUALITY_OPTIONS.find((opt) => opt.value === simpleConfig.quality) ??
    SIMPLE_QUALITY_OPTIONS[1];

  const isAdvanced = configMode === "advanced";
  const displayRegion = useMemo<CylinderRegion>(() => {
    if (isAdvanced) return region;
    if (!model) return { ...region, unlimitedHeight: true };
    const pad = 0.5;
    const minY = Math.min(
      region.centerY - 1,
      model.geometry.boundsMin[1] - pad,
    );
    const maxY = Math.max(
      region.centerY + 1,
      model.geometry.boundsMax[1] + pad,
    );
    return {
      ...region,
      upHeight: Math.max(0.5, maxY - region.centerY),
      downHeight: Math.max(0.5, region.centerY - minY),
      unlimitedHeight: true,
    };
  }, [isAdvanced, model, region]);
  const busy = isLoadingModel || isGenerating;

  return (
    <div
      className="nm-page"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="nm-viewport">
        <div className="nm-floating-bar">
          <div className="nm-badge" role="status">
            <span
              className={`nm-badge-dot${busy ? " busy" : error ? " error" : ""}`}
            />
            <span>{statusText}</span>
          </div>

          <button
            type="button"
            className="nm-toggle-panel"
            onClick={() => setPanelOpen((v) => !v)}
          >
            {panelOpen ? "Ẩn bảng điều khiển →" : "← Mở bảng điều khiển"}
          </button>
        </div>

        {isDragging && (
          <div className="nm-drop-overlay">
            Thả file .glb / .gltf vào đây để tạo NavMesh
          </div>
        )}

        <Canvas
          camera={{ position: [14, 13, 16], fov: 50 }}
          dpr={[1, 2]}
          onCreated={({ gl }) => {
            const res = resourcesRef.current;
            res.renderer = gl;
            if (res.loader && !res.ktx2Detected) {
              res.loader.ktx2.detectSupport(gl);
              res.ktx2Detected = true;
            }
          }}
        >
          <NavMeshScene
            modelObject={model?.object ?? null}
            modelRadius={model?.radius ?? 10}
            navMesh={generated?.navMesh ?? null}
            navMeshVersion={generated?.version ?? 0}
            intermediates={generated?.intermediates ?? null}
            region={displayRegion}
            pickCenterEnabled={pickCenterEnabled}
            onPickRegionCenter={handlePickRegionCenter}
            obstacleBoxes={obstacleBoxes}
            selectedBoxId={selectedBoxId}
            showBoxes={isAdvanced && showBoxes}
            placeBoxEnabled={isAdvanced && placeBoxEnabled}
            onPlaceBox={handlePlaceBox}
            onSelectBox={setSelectedBoxId}
            showModel={showModel}
            modelOpacity={modelOpacity}
            showNavMesh={showNavMesh}
            showWireframe={showWireframe}
            showHeightfield={isAdvanced && showHeightfield}
            navMeshOpacity={navMeshOpacity}
            showGrid={showGrid}
            navMeshClickEnabled={pruneModeEnabled || pathTestEnabled}
            pathTestEnabled={pathTestEnabled}
            pathStart={pathState.start}
            pathEnd={pathState.end}
            pathPoints={pathState.points}
            onPickNavPoint={handlePickNavPoint}
          />
        </Canvas>
      </div>

      {panelOpen && (
        <aside className="nm-panel">
          <div className="nm-panel-header">
            <span className="nm-panel-title">NavMesh Generator</span>
            <button
              type="button"
              className="nm-btn nm-btn-ghost"
              onClick={() => void loadSample()}
              disabled={busy}
            >
              Mẫu demo
            </button>
          </div>

          {/* 1. Model Input */}
          <section className="nm-section">
            <div className="nm-section-head">
              <span className="nm-section-title">1. Model đầu vào</span>
            </div>

            <label className="nm-upload-zone">
              <span className="nm-upload-title">Chọn hoặc kéo thả file 3D</span>
              <span className="nm-upload-sub">
                Hỗ trợ .glb, .gltf (Draco, KTX2, Meshopt)
              </span>
              <input
                type="file"
                accept=".glb,.gltf"
                onChange={handleFileInput}
                style={{ display: "none" }}
              />
            </label>

            <form className="nm-row" onSubmit={handleUrlSubmit}>
              <input
                type="url"
                className="nm-input"
                placeholder="https://.../model.glb"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
              />
              <button
                type="submit"
                className="nm-btn"
                disabled={busy || !urlInput.trim()}
              >
                Tải
              </button>
            </form>

            {model && (
              <div className="nm-meta">
                <div className="nm-meta-row">
                  <span className="nm-meta-key">Model</span>
                  <span className="nm-meta-val" title={model.name}>
                    {model.name}
                  </span>
                </div>
                <div className="nm-meta-row">
                  <span className="nm-meta-key">Mesh / Tam giác</span>
                  <span className="nm-meta-val">
                    {model.geometry.meshCount} /{" "}
                    {model.geometry.triangleCount.toLocaleString()}
                  </span>
                </div>
                <div className="nm-meta-row">
                  <span className="nm-meta-key">Kích thước (m)</span>
                  <span className="nm-meta-val">
                    {model.geometry.boundsSize
                      .map((n) => n.toFixed(1))
                      .join(" × ")}
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* 2. NavMesh Generation Config */}
          <section className="nm-section">
            <div className="nm-section-head">
              <span className="nm-section-title">2. Cấu hình NavMesh</span>
              <button
                type="button"
                className="nm-btn nm-btn-ghost"
                onClick={handleResetConfig}
              >
                Reset
              </button>
            </div>

            <div className="nm-segmented" role="group" aria-label="Chế độ cấu hình">
              <button
                type="button"
                aria-pressed={configMode === "simple"}
                onClick={() => handleConfigModeChange("simple")}
              >
                Đơn giản
              </button>
              <button
                type="button"
                aria-pressed={configMode === "advanced"}
                onClick={() => handleConfigModeChange("advanced")}
              >
                Nâng cao
              </button>
            </div>

            {!isAdvanced ? (
              <>
                <div className="nm-field">
                  <span className="nm-field-label">
                    <span>Độ chi tiết lưới</span>
                  </span>
                  <div
                    className="nm-segmented nm-segmented-3"
                    role="group"
                    aria-label="Độ chi tiết lưới"
                  >
                    {SIMPLE_QUALITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={simpleConfig.quality === opt.value}
                        onClick={() =>
                          updateSimpleConfig({ quality: opt.value })
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <span className="nm-simple-hint">
                    {activeQualityMeta.hint}
                  </span>
                </div>

                <label className="nm-slider-row">
                  <span className="nm-meta-row">
                    <span>Khoảng cách né tường</span>
                    <span className="nm-meta-val">
                      {simpleConfig.agentRadius.toFixed(2)} m
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={simpleConfig.agentRadius}
                    onChange={(e) =>
                      updateSimpleConfig({
                        agentRadius: Number(e.target.value),
                      })
                    }
                  />
                </label>

                <label className="nm-slider-row">
                  <span className="nm-meta-row">
                    <span>Độ cao bậc bước tối đa</span>
                    <span className="nm-meta-val">
                      {simpleConfig.maxStepHeight.toFixed(2)} m
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={simpleConfig.maxStepHeight}
                    onChange={(e) =>
                      updateSimpleConfig({
                        maxStepHeight: Number(e.target.value),
                      })
                    }
                  />
                </label>

                <label className="nm-slider-row">
                  <span className="nm-meta-row">
                    <span>Độ dốc tối đa</span>
                    <span className="nm-meta-val">
                      {simpleConfig.maxSlopeAngle}°
                    </span>
                  </span>
                  <input
                    type="range"
                    min={15}
                    max={75}
                    step={5}
                    value={simpleConfig.maxSlopeAngle}
                    onChange={(e) =>
                      updateSimpleConfig({
                        maxSlopeAngle: Number(e.target.value),
                      })
                    }
                  />
                </label>

                <div className="nm-region-box">
                  <label className="nm-check">
                    <input
                      type="checkbox"
                      checked={region.enabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setRegion((prev) => ({ ...prev, enabled: checked }));
                        if (!checked) setPickCenterEnabled(false);
                      }}
                    />
                    <span>Giới hạn khu vực tạo</span>
                  </label>

                  {region.enabled && (
                    <>
                      <div className="nm-slider-row">
                        <span className="nm-meta-row">
                          <span>Bán kính (m)</span>
                          <input
                            type="number"
                            className="nm-input"
                            style={{
                              width: 76,
                              textAlign: "right",
                              padding: "3px 6px",
                            }}
                            min={0.5}
                            step={0.5}
                            value={region.radius}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v) && v > 0) {
                                setRegion((prev) => ({ ...prev, radius: v }));
                              }
                            }}
                          />
                        </span>
                        <input
                          type="range"
                          min={1}
                          max={Math.max(maxRegionRadius, region.radius)}
                          step={0.5}
                          value={region.radius}
                          onChange={(e) =>
                            setRegion((prev) => ({
                              ...prev,
                              radius: Number(e.target.value),
                            }))
                          }
                        />
                      </div>

                      <div className="nm-row">
                        <button
                          type="button"
                          className={`nm-btn${pickCenterEnabled ? " nm-btn-active" : ""}`}
                          style={{ flex: 1 }}
                          onClick={() => {
                            setPickCenterEnabled((v) => {
                              const next = !v;
                              if (next) {
                                setPlaceBoxEnabled(false);
                                setPruneModeEnabled(false);
                                setPathTestEnabled(false);
                                setStatusText(
                                  "Click lên bề mặt model để đặt tâm khu vực",
                                );
                              }
                              return next;
                            });
                          }}
                        >
                          {pickCenterEnabled
                            ? "Đang chọn tâm…"
                            : "Click model đặt tâm"}
                        </button>
                        <button
                          type="button"
                          className="nm-btn"
                          onClick={handleResetRegionCenter}
                          disabled={!model}
                        >
                          Về tâm
                        </button>
                      </div>

                      <span className="nm-simple-hint">
                        Chỉ giới hạn theo bán kính (chiều cao không giới hạn).
                      </span>
                    </>
                  )}
                </div>
              </>
            ) : (
              <>
                {/* Vật cản / Decor Boxes */}
                <div className="nm-obstacle-box">
                  <div className="nm-section-head">
                    <span className="nm-sub-title">
                      Vật cản / Decor Box ({obstacleBoxes.length})
                    </span>
                    {obstacleBoxes.length > 0 && (
                      <button
                        type="button"
                        className="nm-btn nm-btn-ghost"
                        onClick={() => {
                          setObstacleBoxes([]);
                          setSelectedBoxId(null);
                        }}
                      >
                        Xóa hết
                      </button>
                    )}
                  </div>

                  <div className="nm-row">
                    <button
                      type="button"
                      className={`nm-btn${placeBoxEnabled ? " nm-btn-rose-active" : ""}`}
                      style={{ flex: 1 }}
                      disabled={!model}
                      onClick={() => {
                        setPlaceBoxEnabled((v) => {
                          const next = !v;
                          if (next) {
                            setPickCenterEnabled(false);
                            setPruneModeEnabled(false);
                            setPathTestEnabled(false);
                            setShowBoxes(true);
                            setStatusText(
                              "Click lên mặt sàn model để đặt Box vật cản (click nút này lần nữa để dừng)",
                            );
                          }
                          return next;
                        });
                      }}
                    >
                      {placeBoxEnabled
                        ? "Đang đặt Box (dừng)"
                        : "Click sàn đặt Box"}
                    </button>
                    <button
                      type="button"
                      className="nm-btn"
                      disabled={!model}
                      onClick={handleAddQuickBox}
                    >
                      + Thêm
                    </button>
                  </div>

                  {obstacleBoxes.length > 0 && (
                    <div className="nm-box-list">
                      {obstacleBoxes.map((box) => (
                        <div
                          key={box.id}
                          className={`nm-box-item${box.id === selectedBoxId ? " selected" : ""}`}
                          onClick={() => setSelectedBoxId(box.id)}
                        >
                          <span>
                            {box.name} ({box.width}×{box.height}×{box.depth}m)
                          </span>
                          <button
                            type="button"
                            className="nm-btn nm-btn-ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeBox(box.id);
                            }}
                            title="Xóa box này"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {selectedBox && (
                    <div className="nm-box-editor">
                      <div className="nm-field-grid-3">
                        <label className="nm-field">
                          <span className="nm-field-label">Rộng (W)</span>
                          <input
                            type="number"
                            className="nm-input"
                            step={0.1}
                            min={0.1}
                            value={selectedBox.width}
                            onChange={(e) =>
                              updateSelectedBox("width", e.target.value)
                            }
                          />
                        </label>
                        <label className="nm-field">
                          <span className="nm-field-label">Cao (H)</span>
                          <input
                            type="number"
                            className="nm-input"
                            step={0.1}
                            min={0.1}
                            value={selectedBox.height}
                            onChange={(e) =>
                              updateSelectedBox("height", e.target.value)
                            }
                          />
                        </label>
                        <label className="nm-field">
                          <span className="nm-field-label">Sâu (D)</span>
                          <input
                            type="number"
                            className="nm-input"
                            step={0.1}
                            min={0.1}
                            value={selectedBox.depth}
                            onChange={(e) =>
                              updateSelectedBox("depth", e.target.value)
                            }
                          />
                        </label>
                      </div>

                      <div className="nm-field-grid-3">
                        <label className="nm-field">
                          <span className="nm-field-label">X</span>
                          <input
                            type="number"
                            className="nm-input"
                            step={0.2}
                            value={selectedBox.x}
                            onChange={(e) =>
                              updateSelectedBox("x", e.target.value)
                            }
                          />
                        </label>
                        <label className="nm-field">
                          <span className="nm-field-label">Đáy Y</span>
                          <input
                            type="number"
                            className="nm-input"
                            step={0.2}
                            value={selectedBox.y}
                            onChange={(e) =>
                              updateSelectedBox("y", e.target.value)
                            }
                          />
                        </label>
                        <label className="nm-field">
                          <span className="nm-field-label">Z</span>
                          <input
                            type="number"
                            className="nm-input"
                            step={0.2}
                            value={selectedBox.z}
                            onChange={(e) =>
                              updateSelectedBox("z", e.target.value)
                            }
                          />
                        </label>
                      </div>

                      <label className="nm-slider-row">
                        <span className="nm-meta-row">
                          <span>Xoay Y</span>
                          <span>{selectedBox.rotationY}°</span>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={180}
                          step={5}
                          value={selectedBox.rotationY}
                          onChange={(e) =>
                            updateSelectedBox("rotationY", e.target.value)
                          }
                        />
                      </label>
                    </div>
                  )}

                  <div className="nm-upload-sub">
                    Đặt box đại diện cho decor/tủ/bàn rồi bấm <b>Sinh NavMesh</b>{" "}
                    để đục lỗ tránh vật cản.
                  </div>
                </div>

                {/* Vùng sinh hình trụ */}
                <div className="nm-region-box">
                  <label className="nm-check">
                    <input
                      type="checkbox"
                      checked={region.enabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setRegion((prev) => ({ ...prev, enabled: checked }));
                        if (!checked) setPickCenterEnabled(false);
                      }}
                    />
                    <span>Giới hạn vùng sinh (Hình trụ)</span>
                  </label>

                  {region.enabled && (
                    <>
                      <div className="nm-slider-row">
                        <span className="nm-meta-row">
                          <span>Bán kính (m)</span>
                          <input
                            type="number"
                            className="nm-input"
                            style={{
                              width: 76,
                              textAlign: "right",
                              padding: "3px 6px",
                            }}
                            min={0.5}
                            step={0.5}
                            value={region.radius}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v) && v > 0) {
                                setRegion((prev) => ({ ...prev, radius: v }));
                              }
                            }}
                          />
                        </span>
                        <input
                          type="range"
                          min={1}
                          max={Math.max(maxRegionRadius, region.radius)}
                          step={0.5}
                          value={region.radius}
                          onChange={(e) =>
                            setRegion((prev) => ({
                              ...prev,
                              radius: Number(e.target.value),
                            }))
                          }
                        />
                      </div>

                      <div className="nm-slider-row">
                        <span className="nm-meta-row">
                          <span>
                            Hướng lên (+Y · đỉnh{" "}
                            {(region.centerY + region.upHeight).toFixed(1)} m)
                          </span>
                          <input
                            type="number"
                            className="nm-input"
                            style={{
                              width: 70,
                              textAlign: "right",
                              padding: "3px 6px",
                            }}
                            min={0}
                            step={0.5}
                            value={region.upHeight}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v) && v >= 0) {
                                setRegion((prev) => ({ ...prev, upHeight: v }));
                              }
                            }}
                          />
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(maxRegionHeight, region.upHeight)}
                          step={0.5}
                          value={region.upHeight}
                          onChange={(e) =>
                            setRegion((prev) => ({
                              ...prev,
                              upHeight: Number(e.target.value),
                            }))
                          }
                        />
                      </div>

                      <div className="nm-slider-row">
                        <span className="nm-meta-row">
                          <span>
                            Hướng xuống (-Y · đáy{" "}
                            {(region.centerY - region.downHeight).toFixed(1)} m)
                          </span>
                          <input
                            type="number"
                            className="nm-input"
                            style={{
                              width: 70,
                              textAlign: "right",
                              padding: "3px 6px",
                            }}
                            min={0}
                            step={0.5}
                            value={region.downHeight}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v) && v >= 0) {
                                setRegion((prev) => ({
                                  ...prev,
                                  downHeight: v,
                                }));
                              }
                            }}
                          />
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(maxRegionHeight, region.downHeight)}
                          step={0.5}
                          value={region.downHeight}
                          onChange={(e) =>
                            setRegion((prev) => ({
                              ...prev,
                              downHeight: Number(e.target.value),
                            }))
                          }
                        />
                      </div>

                      <div className="nm-field-grid-3">
                        <label className="nm-field">
                          <span className="nm-field-label">Tâm X</span>
                          <input
                            type="number"
                            className="nm-input"
                            step={0.5}
                            value={region.centerX}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v)) {
                                setRegion((prev) => ({ ...prev, centerX: v }));
                              }
                            }}
                          />
                        </label>
                        <label className="nm-field">
                          <span className="nm-field-label">Tâm Y</span>
                          <input
                            type="number"
                            className="nm-input"
                            step={0.5}
                            value={region.centerY}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v)) {
                                setRegion((prev) => ({ ...prev, centerY: v }));
                              }
                            }}
                          />
                        </label>
                        <label className="nm-field">
                          <span className="nm-field-label">Tâm Z</span>
                          <input
                            type="number"
                            className="nm-input"
                            step={0.5}
                            value={region.centerZ}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (Number.isFinite(v)) {
                                setRegion((prev) => ({ ...prev, centerZ: v }));
                              }
                            }}
                          />
                        </label>
                      </div>

                      <div className="nm-row">
                        <button
                          type="button"
                          className={`nm-btn${pickCenterEnabled ? " nm-btn-active" : ""}`}
                          style={{ flex: 1 }}
                          onClick={() => {
                            setPickCenterEnabled((v) => {
                              const next = !v;
                              if (next) {
                                setPlaceBoxEnabled(false);
                                setPruneModeEnabled(false);
                                setPathTestEnabled(false);
                                setStatusText(
                                  "Click lên bề mặt model để đặt tâm hình trụ",
                                );
                              }
                              return next;
                            });
                          }}
                        >
                          {pickCenterEnabled
                            ? "Đang chọn tâm…"
                            : "Click model đặt tâm"}
                        </button>
                        <button
                          type="button"
                          className="nm-btn"
                          onClick={handleResetRegionCenter}
                          disabled={!model}
                        >
                          Về tâm
                        </button>
                      </div>
                    </>
                  )}
                </div>

                <div className="nm-config-list">
                  {CONFIG_FIELDS.map((field) => (
                    <label key={field.key} className="nm-config-row">
                      <span>{field.label}</span>
                      <input
                        type="number"
                        className="nm-input"
                        step={field.step}
                        min={field.min}
                        max={field.max}
                        value={params[field.key]}
                        onChange={(e) =>
                          updateNumberParam(field.key, e.target.value)
                        }
                      />
                    </label>
                  ))}

                  <label className="nm-config-row">
                    <span>Keep Intermediates</span>
                    <input
                      type="checkbox"
                      checked={params.keepIntermediates}
                      onChange={(e) =>
                        setParams((prev) => ({
                          ...prev,
                          keepIntermediates: e.target.checked,
                        }))
                      }
                    />
                  </label>
                </div>

                {gridEstimate && (
                  <div className="nm-meta">
                    <div className="nm-meta-row">
                      <span className="nm-meta-key">
                        Chế độ ({isTiled ? "Tiled" : "Solo"})
                      </span>
                      <span
                        className={`nm-meta-val${isGridHeavy ? " nm-meta-warn" : ""}`}
                      >
                        {gridEstimate.width} × {gridEstimate.height} (
                        {gridEstimate.cells.toLocaleString()})
                      </span>
                    </div>
                  </div>
                )}

                <details className="nm-details">
                  <summary>Tips</summary>
                  <ul className="nm-tips">
                    <li>
                      Chỉnh Cell Size &amp; Cell Height trước, bật &quot;Show
                      Heightfield&quot; để xem trực quan các ô voxel.
                    </li>
                    <li>
                      Đặt Tile Size = 0 để sinh solo navmesh, đặt giá trị &gt; 0
                      (vd: 32) để sinh tiled navmesh.
                    </li>
                    <li>
                      Bỏ chọn &quot;Keep Intermediates&quot; nếu model lớn và
                      thiếu bộ nhớ WASM.
                    </li>
                  </ul>
                </details>
              </>
            )}

            <button
              type="button"
              className="nm-btn nm-btn-primary"
              onClick={handleGenerate}
              disabled={!model || busy}
            >
              {isGenerating ? "Đang sinh NavMesh…" : "Sinh NavMesh"}
            </button>
          </section>

          {error && (
            <div className="nm-error" role="alert">
              {error}
            </div>
          )}

          {/* 3. Result & Export */}
          {generated && (
            <section className="nm-section">
              <div className="nm-section-head">
                <span className="nm-section-title">3. Kết quả & Xuất file</span>
              </div>

              <div className="nm-meta">
                <div className="nm-meta-row">
                  <span className="nm-meta-key">Polygons / Triangles</span>
                  <span className="nm-meta-val">
                    {generated.stats.polyCount.toLocaleString()} /{" "}
                    {generated.stats.triangleCount.toLocaleString()}
                  </span>
                </div>
                <div className="nm-meta-row">
                  <span className="nm-meta-key">Vertices / Tiles</span>
                  <span className="nm-meta-val">
                    {generated.stats.vertexCount.toLocaleString()} /{" "}
                    {generated.stats.tileCount}
                  </span>
                </div>
                <div className="nm-meta-row">
                  <span className="nm-meta-key">Thời gian / Dung lượng</span>
                  <span className="nm-meta-val">
                    {generated.stats.buildTimeMs.toFixed(0)} ms ·{" "}
                    {formatBytes(generated.stats.byteLength)}
                  </span>
                </div>
                {generated.stats.prunedPolyCount > 0 && (
                  <div className="nm-meta-row">
                    <span className="nm-meta-key">Đã loại bỏ</span>
                    <span className="nm-meta-val nm-meta-warn">
                      {generated.stats.prunedPolyCount.toLocaleString()} polygon
                      cô lập
                    </span>
                  </div>
                )}
              </div>

              <div className="nm-row">
                <button
                  type="button"
                  className={`nm-btn${pruneModeEnabled ? " nm-btn-active" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => {
                    setPruneModeEnabled((v) => {
                      const next = !v;
                      if (next) {
                        setPlaceBoxEnabled(false);
                        setPathTestEnabled(false);
                        setPickCenterEnabled(false);
                        setShowNavMesh(true);
                        setStatusText(
                          "Click 1 điểm trên mặt sàn NavMesh muốn giữ — các vùng cô lập (mái, trời...) sẽ bị xóa",
                        );
                      }
                      return next;
                    });
                  }}
                >
                  {pruneModeEnabled
                    ? "Click lên sàn cần giữ…"
                    : "Xóa vùng cô lập (click sàn)"}
                </button>
                {generated.stats.prunedPolyCount > 0 && (
                  <button
                    type="button"
                    className="nm-btn"
                    onClick={handleRestorePruned}
                  >
                    Khôi phục
                  </button>
                )}
              </div>

              <div className="nm-export-row">
                <button
                  type="button"
                  className="nm-btn"
                  onClick={handleDownloadBin}
                >
                  Tải .bin (Recast)
                </button>
                <button
                  type="button"
                  className="nm-btn"
                  onClick={() => void handleDownloadGlb()}
                  disabled={isExportingGlb}
                >
                  {isExportingGlb ? "Đang xuất…" : "Tải .glb (Mesh)"}
                </button>
              </div>
            </section>
          )}

          {/* 4. Display & Pathfinding Test */}
          <section className="nm-section">
            <div className="nm-section-head">
              <span className="nm-section-title">4. Hiển thị & Kiểm tra</span>
            </div>

            <div className="nm-check-grid">
              <label className="nm-check">
                <input
                  type="checkbox"
                  checked={showModel}
                  onChange={(e) => setShowModel(e.target.checked)}
                />
                <span>Hiện Model</span>
              </label>
              <label className="nm-check">
                <input
                  type="checkbox"
                  checked={showNavMesh}
                  onChange={(e) => setShowNavMesh(e.target.checked)}
                />
                <span>Hiện NavMesh</span>
              </label>
              <label className="nm-check">
                <input
                  type="checkbox"
                  checked={showWireframe}
                  onChange={(e) => setShowWireframe(e.target.checked)}
                />
                <span>Wireframe</span>
              </label>
              <label className="nm-check">
                <input
                  type="checkbox"
                  checked={showGrid}
                  onChange={(e) => setShowGrid(e.target.checked)}
                />
                <span>Lưới nền</span>
              </label>
              {isAdvanced && (
                <label className="nm-check">
                  <input
                    type="checkbox"
                    checked={showBoxes}
                    onChange={(e) => setShowBoxes(e.target.checked)}
                  />
                  <span>Hiện Decor Box</span>
                </label>
              )}
            </div>

            {isAdvanced && (
              <label className="nm-check">
                <input
                  type="checkbox"
                  checked={showHeightfield}
                  disabled={!generated?.intermediates}
                  onChange={(e) => setShowHeightfield(e.target.checked)}
                />
                <span>Show Heightfield (cần bật Keep Intermediates)</span>
              </label>
            )}

            <label className="nm-slider-row">
              <span className="nm-meta-row">
                <span>Độ rõ Model</span>
                <span>{Math.round(modelOpacity * 100)}%</span>
              </span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={modelOpacity}
                onChange={(e) => setModelOpacity(Number(e.target.value))}
              />
            </label>

            <label className="nm-slider-row">
              <span className="nm-meta-row">
                <span>Độ rõ NavMesh</span>
                <span>{Math.round(navMeshOpacity * 100)}%</span>
              </span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={navMeshOpacity}
                onChange={(e) => setNavMeshOpacity(Number(e.target.value))}
              />
            </label>

            <label className="nm-check">
              <input
                type="checkbox"
                checked={pathTestEnabled}
                disabled={!generated}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setPathTestEnabled(checked);
                  if (checked) {
                    setPlaceBoxEnabled(false);
                    setPickCenterEnabled(false);
                    setPruneModeEnabled(false);
                  }
                  if (!checked) setPathState(EMPTY_PATH);
                }}
              />
              <span>Test tìm đường (click 2 điểm trên NavMesh)</span>
            </label>

            {pathTestEnabled && generated && (
              <div className="nm-path-box">
                <span>
                  {pathState.message ??
                    "Click điểm bắt đầu (xanh) rồi click điểm đích (đỏ) trên NavMesh."}
                </span>
                {(pathState.start || pathState.end) && (
                  <button
                    type="button"
                    className="nm-btn nm-btn-ghost"
                    style={{ alignSelf: "flex-start" }}
                    onClick={() => setPathState(EMPTY_PATH)}
                  >
                    Xóa điểm test
                  </button>
                )}
              </div>
            )}
          </section>
        </aside>
      )}
    </div>
  );
}
