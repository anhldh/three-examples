import { useEffect, useMemo, useRef, type ComponentRef } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import {
  Edges,
  Environment,
  Grid,
  Line,
  OrbitControls,
} from "@react-three/drei";
import * as THREE from "three";
import {
  DebugDrawerUtils,
  getNavMeshPositionsAndIndices,
  type NavMesh,
  type RecastHeightfield,
} from "recast-navigation";
import {
  ACTIVE_POLY_FLAGS,
  type CylinderRegion,
  type NavMeshIntermediates,
  type ObstacleBox,
} from "./recastUtils";

export interface NavMeshSceneProps {
  modelObject: THREE.Object3D | null;
  modelRadius: number;
  navMesh: NavMesh | null;
  navMeshVersion: number;
  intermediates: NavMeshIntermediates | null;
  region: CylinderRegion;
  pickCenterEnabled: boolean;
  onPickRegionCenter: (point: THREE.Vector3) => void;
  obstacleBoxes: ObstacleBox[];
  selectedBoxId: string | null;
  showBoxes: boolean;
  placeBoxEnabled: boolean;
  onPlaceBox: (point: THREE.Vector3) => void;
  onSelectBox: (id: string) => void;
  showModel: boolean;
  modelOpacity: number;
  showNavMesh: boolean;
  showWireframe: boolean;
  showHeightfield: boolean;
  navMeshOpacity: number;
  showGrid: boolean;
  navMeshClickEnabled: boolean;
  pathTestEnabled: boolean;
  pathStart: THREE.Vector3 | null;
  pathEnd: THREE.Vector3 | null;
  pathPoints: THREE.Vector3[];
  onPickNavPoint: (point: THREE.Vector3) => void;
}

interface OriginalMaterialState {
  transparent: boolean;
  opacity: number;
  depthWrite: boolean;
}

const originalMaterialStates = new WeakMap<
  THREE.Material,
  OriginalMaterialState
>();

function applyModelOpacity(root: THREE.Object3D, opacity: number) {
  const isFaded = opacity < 0.99;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!originalMaterialStates.has(mat)) {
        originalMaterialStates.set(mat, {
          transparent: mat.transparent,
          opacity: mat.opacity,
          depthWrite: mat.depthWrite,
        });
      }
      const orig = originalMaterialStates.get(mat)!;
      if (isFaded) {
        mat.transparent = true;
        mat.opacity = orig.opacity * opacity;
        mat.depthWrite = false;
      } else {
        mat.transparent = orig.transparent;
        mat.opacity = orig.opacity;
        mat.depthWrite = orig.depthWrite;
      }
      mat.needsUpdate = true;
    }
  });
}

function CameraFitter({
  modelObject,
  controlsRef,
}: {
  modelObject: THREE.Object3D | null;
  controlsRef: React.RefObject<ComponentRef<typeof OrbitControls> | null>;
}) {
  const get = useThree((s) => s.get);

  useEffect(() => {
    if (!modelObject) return;
    const box = new THREE.Box3().setFromObject(modelObject);
    if (box.isEmpty()) return;

    const center = box.getCenter(new THREE.Vector3());
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 0.5);

    const camera = get().camera;
    const persp = camera as THREE.PerspectiveCamera;
    const fovRad = THREE.MathUtils.degToRad(persp.fov ?? 50);
    const dist = Math.max((radius / Math.sin(fovRad / 2)) * 1.1, radius * 1.8);

    camera.position.set(
      center.x + dist * 0.62,
      center.y + dist * 0.58,
      center.z + dist * 0.72,
    );
    camera.near = Math.max(0.01, radius / 500);
    camera.far = Math.max(500, radius * 40);
    camera.updateProjectionMatrix();

    if (controlsRef.current) {
      controlsRef.current.target.copy(center);
      controlsRef.current.update();
    } else {
      camera.lookAt(center);
    }
  }, [modelObject, get, controlsRef]);

  return null;
}

const noopRaycast = () => {};

function NavMeshOverlay({
  navMesh,
  visible,
  showWireframe,
  opacity,
  clickEnabled,
  onPickNavPoint,
}: {
  navMesh: NavMesh;
  visible: boolean;
  showWireframe: boolean;
  opacity: number;
  clickEnabled: boolean;
  onPickNavPoint: (point: THREE.Vector3) => void;
}) {
  const geometry = useMemo(() => {
    const [positions, indices] = getNavMeshPositionsAndIndices(
      navMesh,
      ACTIVE_POLY_FLAGS,
    );
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(Float32Array.from(positions), 3),
    );
    geo.setIndex(new THREE.BufferAttribute(Uint32Array.from(indices), 1));
    geo.computeVertexNormals();
    return geo;
  }, [navMesh]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (!clickEnabled || e.delta > 4) return;
    e.stopPropagation();
    onPickNavPoint(e.point.clone());
  };

  return (
    <group visible={visible}>
      <mesh geometry={geometry} renderOrder={2} onClick={handleClick}>
        <meshBasicMaterial
          color="#22d3ee"
          transparent
          opacity={opacity}
          depthWrite={false}
          side={THREE.DoubleSide}
          polygonOffset
          polygonOffsetFactor={-1}
          polygonOffsetUnits={-1}
        />
      </mesh>
      {showWireframe && (
        <mesh
          geometry={geometry}
          position={[0, 0.005, 0]}
          renderOrder={3}
          raycast={noopRaycast}
        >
          <meshBasicMaterial
            color="#a5f3fc"
            wireframe
            transparent
            opacity={0.75}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}

function HeightfieldOverlay({
  intermediates,
}: {
  intermediates: NavMeshIntermediates;
}) {
  const geometry = useMemo(() => {
    const utils = new DebugDrawerUtils();
    const positions: number[] = [];
    const colors: number[] = [];

    const appendHeightfield = (hf: RecastHeightfield) => {
      const primitives = utils.drawHeightfieldSolid(hf);
      for (const prim of primitives) {
        if (prim.type === "quads") {
          for (let i = 0; i < prim.vertices.length; i += 4) {
            const quad = [
              prim.vertices[i],
              prim.vertices[i + 1],
              prim.vertices[i + 2],
              prim.vertices[i],
              prim.vertices[i + 2],
              prim.vertices[i + 3],
            ];
            for (const [x, y, z, r, g, b] of quad) {
              positions.push(x, y, z);
              colors.push(r, g, b);
            }
          }
        } else if (prim.type === "tris") {
          for (const [x, y, z, r, g, b] of prim.vertices) {
            positions.push(x, y, z);
            colors.push(r, g, b);
          }
        }
      }
    };

    try {
      if (intermediates.type === "solo" && intermediates.heightfield) {
        appendHeightfield(intermediates.heightfield);
      } else if (intermediates.type === "tiled") {
        for (const tile of intermediates.tileIntermediates) {
          if (tile.heightfield) {
            appendHeightfield(tile.heightfield);
          }
        }
      }
    } finally {
      utils.dispose();
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(Float32Array.from(positions), 3),
    );
    geo.setAttribute(
      "color",
      new THREE.BufferAttribute(Float32Array.from(colors), 3),
    );
    return geo;
  }, [intermediates]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <mesh geometry={geometry} renderOrder={4} raycast={noopRaycast}>
      <meshBasicMaterial
        vertexColors
        transparent
        opacity={0.45}
        depthWrite={false}
      />
    </mesh>
  );
}

function RegionCylinderOverlay({
  region,
  markerRadius,
}: {
  region: CylinderRegion;
  markerRadius: number;
}) {
  const safeR = Math.max(0.1, region.radius);
  const upH = Math.max(0, region.upHeight);
  const downH = Math.max(0, region.downHeight);
  const totalH = Math.max(0.1, upH + downH);
  const midOffsetY = (upH - downH) * 0.5;

  const { bottomRing, midRing, topRing, pillars } = useMemo(() => {
    const segs = 64;
    const bottom: Array<[number, number, number]> = [];
    const mid: Array<[number, number, number]> = [];
    const top: Array<[number, number, number]> = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const x = Math.cos(a) * safeR;
      const z = Math.sin(a) * safeR;
      bottom.push([x, -downH, z]);
      mid.push([x, 0, z]);
      top.push([x, upH, z]);
    }
    const guides: Array<[number, number, number]> = [
      [safeR, -downH, 0],
      [safeR, upH, 0],
      [-safeR, -downH, 0],
      [-safeR, upH, 0],
      [0, -downH, safeR],
      [0, upH, safeR],
      [0, -downH, -safeR],
      [0, upH, -safeR],
    ];
    return { bottomRing: bottom, midRing: mid, topRing: top, pillars: guides };
  }, [safeR, upH, downH]);

  const isUnlimited = Boolean(region.unlimitedHeight);

  return (
    <group position={[region.centerX, region.centerY, region.centerZ]}>
      {!isUnlimited && (
        <Line
          points={bottomRing}
          color="#f97316"
          lineWidth={2.2}
          depthTest={false}
          renderOrder={8}
        />
      )}
      <Line
        points={midRing}
        color={isUnlimited ? "#f59e0b" : "#ffffff"}
        lineWidth={isUnlimited ? 2.2 : 1.2}
        transparent
        opacity={isUnlimited ? 0.95 : 0.5}
        depthTest={false}
        renderOrder={8}
      />
      {!isUnlimited && (
        <Line
          points={topRing}
          color="#fbbf24"
          lineWidth={2.2}
          depthTest={false}
          renderOrder={8}
        />
      )}
      <Line
        points={pillars}
        segments
        color="#f59e0b"
        lineWidth={1.5}
        transparent
        opacity={0.75}
        depthTest={false}
        renderOrder={8}
      />
      {!isUnlimited && (
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, -downH, 0]}
          renderOrder={6}
          raycast={noopRaycast}
        >
          <circleGeometry args={[safeR, 64]} />
          <meshBasicMaterial
            color="#f97316"
            transparent
            opacity={0.09}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
      {!isUnlimited && (
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, upH, 0]}
          renderOrder={6}
          raycast={noopRaycast}
        >
          <circleGeometry args={[safeR, 64]} />
          <meshBasicMaterial
            color="#fbbf24"
            transparent
            opacity={0.07}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
      <mesh
        position={[0, midOffsetY, 0]}
        renderOrder={5}
        raycast={noopRaycast}
      >
        <cylinderGeometry args={[safeR, safeR, totalH, 64, 1, true]} />
        <meshBasicMaterial
          color="#f59e0b"
          transparent
          opacity={0.09}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh position={[0, 0, 0]} raycast={noopRaycast}>
        <sphereGeometry args={[markerRadius * 0.85, 16, 16]} />
        <meshStandardMaterial color="#f59e0b" emissive="#b45309" />
      </mesh>
    </group>
  );
}

function PathPreview({
  start,
  end,
  points,
  markerRadius,
}: {
  start: THREE.Vector3 | null;
  end: THREE.Vector3 | null;
  points: THREE.Vector3[];
  markerRadius: number;
}) {
  const liftedPoints = useMemo(
    () =>
      points.map(
        (p): [number, number, number] => [p.x, p.y + markerRadius * 0.45, p.z],
      ),
    [points, markerRadius],
  );

  return (
    <group>
      {start && (
        <mesh position={[start.x, start.y + markerRadius, start.z]}>
          <sphereGeometry args={[markerRadius, 20, 20]} />
          <meshStandardMaterial color="#22c55e" emissive="#15803d" />
        </mesh>
      )}
      {end && (
        <mesh position={[end.x, end.y + markerRadius, end.z]}>
          <sphereGeometry args={[markerRadius, 20, 20]} />
          <meshStandardMaterial color="#f43f5e" emissive="#be123c" />
        </mesh>
      )}
      {liftedPoints.length >= 2 && (
        <Line
          points={liftedPoints}
          color="#fbbf24"
          lineWidth={3}
          depthTest={false}
          renderOrder={10}
        />
      )}
    </group>
  );
}

function ObstacleBoxesOverlay({
  boxes,
  selectedBoxId,
  selectable,
  onSelectBox,
}: {
  boxes: ObstacleBox[];
  selectedBoxId: string | null;
  selectable: boolean;
  onSelectBox: (id: string) => void;
}) {
  return (
    <group>
      {boxes.map((box) => {
        const isSelected = box.id === selectedBoxId;
        const w = Math.max(0.05, box.width);
        const h = Math.max(0.1, box.height);
        const d = Math.max(0.05, box.depth);
        return (
          <mesh
            key={box.id}
            position={[box.x, box.y + h * 0.5, box.z]}
            rotation={[0, THREE.MathUtils.degToRad(box.rotationY), 0]}
            renderOrder={7}
            raycast={selectable ? undefined : noopRaycast}
            onClick={
              selectable
                ? (e) => {
                    if (e.delta > 4) return;
                    e.stopPropagation();
                    onSelectBox(box.id);
                  }
                : undefined
            }
          >
            <boxGeometry args={[w, h, d]} />
            <meshStandardMaterial
              color={isSelected ? "#fb7185" : "#e11d48"}
              transparent
              opacity={isSelected ? 0.55 : 0.38}
              roughness={0.5}
              depthWrite={false}
            />
            <Edges color={isSelected ? "#fff1f2" : "#fda4af"} />
          </mesh>
        );
      })}
    </group>
  );
}

export function NavMeshScene({
  modelObject,
  modelRadius,
  navMesh,
  navMeshVersion,
  intermediates,
  region,
  pickCenterEnabled,
  onPickRegionCenter,
  obstacleBoxes,
  selectedBoxId,
  showBoxes,
  placeBoxEnabled,
  onPlaceBox,
  onSelectBox,
  showModel,
  modelOpacity,
  showNavMesh,
  showWireframe,
  showHeightfield,
  navMeshOpacity,
  showGrid,
  navMeshClickEnabled,
  pathTestEnabled,
  pathStart,
  pathEnd,
  pathPoints,
  onPickNavPoint,
}: NavMeshSceneProps) {
  const controlsRef = useRef<ComponentRef<typeof OrbitControls> | null>(null);

  useEffect(() => {
    if (!modelObject) return;
    applyModelOpacity(modelObject, modelOpacity);
  }, [modelObject, modelOpacity]);

  const handleModelClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return;
    if (pickCenterEnabled) {
      e.stopPropagation();
      onPickRegionCenter(e.point.clone());
    } else if (placeBoxEnabled) {
      e.stopPropagation();
      onPlaceBox(e.point.clone());
    }
  };

  const boxesSelectable =
    !pickCenterEnabled && !placeBoxEnabled && !navMeshClickEnabled;

  const markerRadius = Math.max(0.08, Math.min(0.4, modelRadius * 0.018));

  return (
    <>
      <color attach="background" args={["#11131a"]} />
      <ambientLight intensity={0.6} />
      <directionalLight position={[10, 16, 10]} intensity={1.2} />
      <directionalLight position={[-10, 8, -10]} intensity={0.45} />
      <Environment files="/neutral.hdr" />

      <CameraFitter modelObject={modelObject} controlsRef={controlsRef} />
      <OrbitControls ref={controlsRef} makeDefault enableDamping dampingFactor={0.08} />

      {showGrid && (
        <Grid
          infiniteGrid
          cellSize={1}
          sectionSize={5}
          cellColor="#262a38"
          sectionColor="#3b4259"
          fadeDistance={Math.max(50, modelRadius * 6)}
          position={[0, -0.01, 0]}
        />
      )}

      {modelObject && (
        <primitive
          object={modelObject}
          visible={showModel}
          onClick={handleModelClick}
        />
      )}

      {region.enabled && (
        <RegionCylinderOverlay region={region} markerRadius={markerRadius} />
      )}

      {showBoxes && obstacleBoxes.length > 0 && (
        <ObstacleBoxesOverlay
          boxes={obstacleBoxes}
          selectedBoxId={selectedBoxId}
          selectable={boxesSelectable}
          onSelectBox={onSelectBox}
        />
      )}

      {navMesh && (
        <NavMeshOverlay
          key={navMeshVersion}
          navMesh={navMesh}
          visible={showNavMesh}
          showWireframe={showWireframe}
          opacity={navMeshOpacity}
          clickEnabled={navMeshClickEnabled}
          onPickNavPoint={onPickNavPoint}
        />
      )}

      {showHeightfield && intermediates && (
        <HeightfieldOverlay intermediates={intermediates} />
      )}

      {pathTestEnabled && (
        <PathPreview
          start={pathStart}
          end={pathEnd}
          points={pathPoints}
          markerRadius={markerRadius}
        />
      )}
    </>
  );
}
