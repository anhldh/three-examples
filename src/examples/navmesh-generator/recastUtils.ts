import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import {
  exportNavMesh,
  floodFillPruneNavMesh,
  freeCompactHeightfield,
  freeContourSet,
  freeHeightfield,
  freePolyMesh,
  freePolyMeshDetail,
  getNavMeshPositionsAndIndices,
  init as initRecast,
  NavMesh,
  NavMeshQuery,
} from "recast-navigation";
import {
  generateSoloNavMesh,
  generateTiledNavMesh,
  type SoloNavMeshGeneratorIntermediates,
  type TiledNavMeshGeneratorIntermediates,
} from "recast-navigation/generators";

export type NavMeshIntermediates =
  | SoloNavMeshGeneratorIntermediates
  | TiledNavMeshGeneratorIntermediates;

export interface NavMeshParams {
  cs: number;
  ch: number;
  tileSize: number;
  borderSize: number;
  walkableSlopeAngle: number;
  walkableHeight: number;
  walkableClimb: number;
  walkableRadius: number;
  maxEdgeLen: number;
  maxSimplificationError: number;
  minRegionArea: number;
  mergeRegionArea: number;
  maxVertsPerPoly: number;
  detailSampleDist: number;
  detailSampleMaxError: number;
  expectedLayersPerTile: number;
  maxLayers: number;
  keepIntermediates: boolean;
}

export const DEFAULT_NAVMESH_PARAMS: NavMeshParams = {
  cs: 0.2,
  ch: 0.2,
  tileSize: 0,
  borderSize: 0,
  walkableSlopeAngle: 60,
  walkableHeight: 2,
  walkableClimb: 2,
  walkableRadius: 1,
  maxEdgeLen: 12,
  maxSimplificationError: 1.3,
  minRegionArea: 8,
  mergeRegionArea: 20,
  maxVertsPerPoly: 6,
  detailSampleDist: 6,
  detailSampleMaxError: 1,
  expectedLayersPerTile: 4,
  maxLayers: 32,
  keepIntermediates: true,
};

export type SimpleNavMeshQuality = "fast" | "balanced" | "fine";

export interface SimpleNavMeshConfig {
  quality: SimpleNavMeshQuality;
  agentRadius: number;
  maxStepHeight: number;
  maxSlopeAngle: number;
}

export const SIMPLE_QUALITY_PRESETS: Record<
  SimpleNavMeshQuality,
  { cs: number; ch: number }
> = {
  fast: { cs: 0.3, ch: 0.2 },
  balanced: { cs: 0.2, ch: 0.2 },
  fine: { cs: 0.1, ch: 0.1 },
};

export const DEFAULT_SIMPLE_NAVMESH_CONFIG: SimpleNavMeshConfig = {
  quality: "balanced",
  agentRadius: 0.2,
  maxStepHeight: 0.4,
  maxSlopeAngle: 60,
};

export function resolveSimpleNavMeshParams(
  simple: SimpleNavMeshConfig,
  boundsSize?: [number, number, number],
  region?: CylinderRegion,
): NavMeshParams {
  const { cs, ch } = SIMPLE_QUALITY_PRESETS[simple.quality];
  const scale = DEFAULT_NAVMESH_PARAMS.cs / cs;
  const grid = boundsSize ? estimateVoxelGrid(boundsSize, cs, region) : null;
  const autoTiled = grid !== null && grid.cells > 2_000_000;

  return {
    ...DEFAULT_NAVMESH_PARAMS,
    cs,
    ch,
    tileSize: autoTiled ? 64 : 0,
    borderSize: 0,
    walkableSlopeAngle: Math.max(0, Math.min(89, simple.maxSlopeAngle)),
    walkableHeight: Math.max(2, Math.round(0.4 / ch)),
    walkableClimb: Math.max(0, Math.round(simple.maxStepHeight / ch)),
    walkableRadius: Math.max(0, Math.round(simple.agentRadius / cs)),
    maxEdgeLen: Math.max(
      6,
      Math.round(DEFAULT_NAVMESH_PARAMS.maxEdgeLen * scale),
    ),
    minRegionArea: Math.max(
      4,
      Math.round(DEFAULT_NAVMESH_PARAMS.minRegionArea * Math.min(1, scale)),
    ),
    mergeRegionArea: Math.max(
      10,
      Math.round(DEFAULT_NAVMESH_PARAMS.mergeRegionArea * Math.min(1, scale)),
    ),
    keepIntermediates: grid === null || grid.cells <= 1_000_000,
  };
}

export interface CylinderRegion {
  enabled: boolean;
  centerX: number;
  centerY: number;
  centerZ: number;
  radius: number;
  upHeight: number;
  downHeight: number;
  unlimitedHeight?: boolean;
}

export interface ObstacleBox {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  rotationY: number;
}

export interface ExtractedGeometry {
  positions: Float32Array;
  indices: Uint32Array;
  meshCount: number;
  triangleCount: number;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  boundsSize: [number, number, number];
}

export const ACTIVE_POLY_FLAGS = 0xffff;

export interface NavMeshStats {
  mode: "solo" | "tiled";
  tileCount: number;
  polyCount: number;
  prunedPolyCount: number;
  blockedPolyCount: number;
  triangleCount: number;
  vertexCount: number;
  buildTimeMs: number;
  byteLength: number;
}

export interface BuildNavMeshResult {
  navMesh: NavMesh;
  binData: Uint8Array;
  stats: NavMeshStats;
  intermediates: NavMeshIntermediates | null;
}

let recastInitPromise: Promise<void> | null = null;

function getEffectiveBoxHeight(
  box: ObstacleBox,
  ch: number,
  walkableClimb: number,
): number {
  const minBlockHeight = (Math.max(0, walkableClimb) + 1.5) * Math.max(0.01, ch);
  return Math.max(Math.max(0.1, box.height), minBlockHeight);
}

export function mergeObstacleBoxesIntoGeometry(
  base: ExtractedGeometry,
  boxes: ObstacleBox[],
  ch: number,
  walkableClimb: number,
): ExtractedGeometry {
  if (boxes.length === 0) return base;

  const boxGroup = new THREE.Group();
  for (const box of boxes) {
    const effH = getEffectiveBoxHeight(box, ch, walkableClimb);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(
        Math.max(0.05, box.width),
        effH,
        Math.max(0.05, box.depth),
      ),
    );
    mesh.position.set(box.x, box.y + effH * 0.5, box.z);
    mesh.rotation.y = THREE.MathUtils.degToRad(box.rotationY);
    boxGroup.add(mesh);
  }

  try {
    const boxGeo = extractGeometryFromObject(boxGroup);
    if (boxGeo.triangleCount === 0) return base;

    const positions = new Float32Array(
      base.positions.length + boxGeo.positions.length,
    );
    positions.set(base.positions, 0);
    positions.set(boxGeo.positions, base.positions.length);

    const vertexOffset = base.positions.length / 3;
    const indices = new Uint32Array(
      base.indices.length + boxGeo.indices.length,
    );
    indices.set(base.indices, 0);
    for (let i = 0; i < boxGeo.indices.length; i++) {
      indices[base.indices.length + i] = boxGeo.indices[i] + vertexOffset;
    }

    const boundsMin: [number, number, number] = [
      Math.min(base.boundsMin[0], boxGeo.boundsMin[0]),
      Math.min(base.boundsMin[1], boxGeo.boundsMin[1]),
      Math.min(base.boundsMin[2], boxGeo.boundsMin[2]),
    ];
    const boundsMax: [number, number, number] = [
      Math.max(base.boundsMax[0], boxGeo.boundsMax[0]),
      Math.max(base.boundsMax[1], boxGeo.boundsMax[1]),
      Math.max(base.boundsMax[2], boxGeo.boundsMax[2]),
    ];

    return {
      positions,
      indices,
      meshCount: base.meshCount + boxGeo.meshCount,
      triangleCount: base.triangleCount + boxGeo.triangleCount,
      boundsMin,
      boundsMax,
      boundsSize: [
        boundsMax[0] - boundsMin[0],
        boundsMax[1] - boundsMin[1],
        boundsMax[2] - boundsMin[2],
      ],
    };
  } finally {
    disposeObject3D(boxGroup);
  }
}

export function disableObstacleBoxPolys(
  navMesh: NavMesh,
  boxes: ObstacleBox[],
  ch: number,
  walkableClimb: number,
): number {
  if (boxes.length === 0) return 0;

  const prepared = boxes.map((b) => {
    const effH = getEffectiveBoxHeight(b, ch, walkableClimb);
    const theta = THREE.MathUtils.degToRad(b.rotationY);
    return {
      x: b.x,
      z: b.z,
      minY: b.y - ch,
      maxY: b.y + effH + ch * 2,
      halfW: Math.max(0.05, b.width) * 0.5 + 0.05,
      halfD: Math.max(0.05, b.depth) * 0.5 + 0.05,
      cos: Math.cos(theta),
      sin: Math.sin(theta),
    };
  });

  let blocked = 0;
  const maxTiles = navMesh.getMaxTiles();
  for (let ti = 0; ti < maxTiles; ti++) {
    const tile = navMesh.getTile(ti);
    const header = tile.header();
    if (!header) continue;
    const base = navMesh.getPolyRefBase(tile);
    const polyCount = header.polyCount();

    for (let pi = 0; pi < polyCount; pi++) {
      const poly = tile.polys(pi);
      const vc = poly.vertCount();
      if (vc === 0) continue;

      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let k = 0; k < vc; k++) {
        const vi = poly.verts(k) * 3;
        cx += tile.verts(vi);
        cy += tile.verts(vi + 1);
        cz += tile.verts(vi + 2);
      }
      cx /= vc;
      cy /= vc;
      cz /= vc;

      for (let bi = 0; bi < prepared.length; bi++) {
        const box = prepared[bi];
        if (cy < box.minY || cy > box.maxY) continue;
        const dx = cx - box.x;
        const dz = cz - box.z;
        // Inverse of Three.js Y rotation (+theta):
        // lx = dx * cos(theta) - dz * sin(theta), lz = dx * sin(theta) + dz * cos(theta)
        const lx = dx * box.cos - dz * box.sin;
        const lz = dx * box.sin + dz * box.cos;
        if (Math.abs(lx) <= box.halfW && Math.abs(lz) <= box.halfD) {
          navMesh.setPolyFlags(base | pi, 0);
          blocked++;
          break;
        }
      }
    }
  }
  return blocked;
}

export function inspectNavMesh(
  navMesh: NavMesh,
  mode: "solo" | "tiled",
  buildTimeMs: number,
  blockedPolyCount = 0,
): { binData: Uint8Array; stats: NavMeshStats } {
  const [navPositions, navIndices] = getNavMeshPositionsAndIndices(
    navMesh,
    ACTIVE_POLY_FLAGS,
  );

  let tileCount = 0;
  let polyCount = 0;
  let disabledPolyCount = 0;
  const maxTiles = navMesh.getMaxTiles();
  for (let i = 0; i < maxTiles; i++) {
    const tile = navMesh.getTile(i);
    const header = tile.header();
    if (!header) continue;
    tileCount++;
    const count = header.polyCount();
    for (let p = 0; p < count; p++) {
      if (tile.polys(p).flags() !== 0) {
        polyCount++;
      } else {
        disabledPolyCount++;
      }
    }
  }

  const binData = exportNavMesh(navMesh);

  return {
    binData,
    stats: {
      mode,
      tileCount,
      polyCount,
      blockedPolyCount,
      prunedPolyCount: Math.max(0, disabledPolyCount - blockedPolyCount),
      triangleCount: Math.floor(navIndices.length / 3),
      vertexCount: Math.floor(navPositions.length / 3),
      buildTimeMs,
      byteLength: binData.byteLength,
    },
  };
}

export function pruneNavMeshAtPoint(
  navMesh: NavMesh,
  point: { x: number; y: number; z: number },
  prevStats: NavMeshStats,
): { binData: Uint8Array; stats: NavMeshStats; removedCount: number } {
  const query = new NavMeshQuery(navMesh);
  try {
    let nearest = query.findNearestPoly(point, {
      halfExtents: { x: 1, y: 1, z: 1 },
    });
    if (!nearest.success || nearest.nearestRef === 0) {
      nearest = query.findNearestPoly(point, {
        halfExtents: { x: 2, y: 4, z: 2 },
      });
    }
    if (!nearest.success || nearest.nearestRef === 0) {
      throw new Error(
        "Không tìm thấy polygon NavMesh tại vị trí vừa click. Hãy click trực tiếp lên bề mặt NavMesh.",
      );
    }

    const activeBefore = prevStats.polyCount;
    floodFillPruneNavMesh(navMesh, [nearest.nearestRef]);
    const updated = inspectNavMesh(
      navMesh,
      prevStats.mode,
      prevStats.buildTimeMs,
      prevStats.blockedPolyCount,
    );
    return {
      ...updated,
      removedCount: Math.max(0, activeBefore - updated.stats.polyCount),
    };
  } finally {
    query.destroy();
  }
}

export function restoreAllNavMeshPolys(
  navMesh: NavMesh,
  prevStats: NavMeshStats,
  boxes: ObstacleBox[] = [],
  ch = 0.2,
  walkableClimb = 2,
): { binData: Uint8Array; stats: NavMeshStats } {
  const maxTiles = navMesh.getMaxTiles();
  for (let i = 0; i < maxTiles; i++) {
    const tile = navMesh.getTile(i);
    const header = tile.header();
    if (!header) continue;
    const base = navMesh.getPolyRefBase(tile);
    const count = header.polyCount();
    for (let p = 0; p < count; p++) {
      navMesh.setPolyFlags(base | p, 1);
    }
  }
  const blocked = disableObstacleBoxPolys(navMesh, boxes, ch, walkableClimb);
  return inspectNavMesh(navMesh, prevStats.mode, prevStats.buildTimeMs, blocked);
}

export function ensureRecast(): Promise<void> {
  if (!recastInitPromise) {
    recastInitPromise = initRecast().catch((err) => {
      recastInitPromise = null;
      throw err;
    });
  }
  return recastInitPromise;
}

export function disposeNavMeshIntermediates(
  intermediates: NavMeshIntermediates | null | undefined,
) {
  if (!intermediates) return;
  if (intermediates.type === "solo") {
    if (intermediates.heightfield) {
      freeHeightfield(intermediates.heightfield);
      intermediates.heightfield = undefined;
    }
    if (intermediates.compactHeightfield) {
      freeCompactHeightfield(intermediates.compactHeightfield);
      intermediates.compactHeightfield = undefined;
    }
    if (intermediates.contourSet) {
      freeContourSet(intermediates.contourSet);
      intermediates.contourSet = undefined;
    }
    if (intermediates.polyMesh) {
      freePolyMesh(intermediates.polyMesh);
      intermediates.polyMesh = undefined;
    }
    if (intermediates.polyMeshDetail) {
      freePolyMeshDetail(intermediates.polyMeshDetail);
      intermediates.polyMeshDetail = undefined;
    }
  } else if (intermediates.type === "tiled") {
    for (const tile of intermediates.tileIntermediates) {
      if (tile.heightfield) {
        freeHeightfield(tile.heightfield);
        tile.heightfield = undefined;
      }
      if (tile.compactHeightfield) {
        freeCompactHeightfield(tile.compactHeightfield);
        tile.compactHeightfield = undefined;
      }
      if (tile.contourSet) {
        freeContourSet(tile.contourSet);
        tile.contourSet = undefined;
      }
      if (tile.polyMesh) {
        freePolyMesh(tile.polyMesh);
        tile.polyMesh = undefined;
      }
      if (tile.polyMeshDetail) {
        freePolyMeshDetail(tile.polyMeshDetail);
        tile.polyMeshDetail = undefined;
      }
    }
    intermediates.tileIntermediates = [];
    intermediates.chunkyTriMesh = undefined;
  }
}

export function estimateVoxelGrid(
  boundsSize: [number, number, number],
  cs: number,
  region?: CylinderRegion,
) {
  const safeCs = Math.max(0.001, cs);
  const spanX = region?.enabled ? Math.max(0.1, region.radius * 2) : boundsSize[0];
  const spanZ = region?.enabled ? Math.max(0.1, region.radius * 2) : boundsSize[2];
  const width = Math.max(1, Math.ceil(spanX / safeCs));
  const height = Math.max(1, Math.ceil(spanZ / safeCs));
  return { width, height, cells: width * height };
}

const CYLINDER_CLIP_SIDES = 32;

interface ClipPlane {
  nx: number;
  ny: number;
  nz: number;
  d: number;
}

function createCylinderPlanes(
  centerX: number,
  centerZ: number,
  radius: number,
  minY?: number,
  maxY?: number,
): ClipPlane[] {
  // Half-spaces: nx * x + ny * y + nz * z <= d
  const planes: ClipPlane[] = [];
  if (maxY !== undefined) {
    planes.push({ nx: 0, ny: 1, nz: 0, d: maxY });
  }
  if (minY !== undefined) {
    planes.push({ nx: 0, ny: -1, nz: 0, d: -minY });
  }
  for (let i = 0; i < CYLINDER_CLIP_SIDES; i++) {
    const angle = (i / CYLINDER_CLIP_SIDES) * Math.PI * 2;
    const nx = Math.cos(angle);
    const nz = Math.sin(angle);
    planes.push({
      nx,
      ny: 0,
      nz,
      d: nx * centerX + nz * centerZ + radius,
    });
  }
  return planes;
}

type ClipVertex = [number, number, number];

function clipPolygonByPlane(
  poly: ClipVertex[],
  plane: ClipPlane,
): ClipVertex[] {
  const out: ClipVertex[] = [];
  const len = poly.length;
  if (len === 0) return out;

  const { nx, ny, nz, d } = plane;
  let prev = poly[len - 1];
  let prevDist = nx * prev[0] + ny * prev[1] + nz * prev[2] - d;

  for (let i = 0; i < len; i++) {
    const curr = poly[i];
    const currDist = nx * curr[0] + ny * curr[1] + nz * curr[2] - d;
    const currInside = currDist <= 1e-6;
    const prevInside = prevDist <= 1e-6;

    if (currInside !== prevInside) {
      const denom = prevDist - currDist;
      const t = Math.abs(denom) > 1e-12 ? prevDist / denom : 0;
      out.push([
        prev[0] + t * (curr[0] - prev[0]),
        prev[1] + t * (curr[1] - prev[1]),
        prev[2] + t * (curr[2] - prev[2]),
      ]);
    }

    if (currInside) {
      out.push(curr);
    }

    prev = curr;
    prevDist = currDist;
  }

  return out;
}

export function clipGeometryToCylinder(
  geometry: ExtractedGeometry,
  centerX: number,
  centerZ: number,
  radius: number,
  minY?: number,
  maxY?: number,
): ExtractedGeometry {
  const safeR = Math.max(0.1, radius);
  const clipY = minY !== undefined && maxY !== undefined;
  const safeMinY = clipY ? minY : undefined;
  const safeMaxY = clipY ? Math.max(minY + 0.1, maxY) : undefined;
  const rSq = safeR * safeR;
  const minX = centerX - safeR;
  const maxX = centerX + safeR;
  const minZ = centerZ - safeR;
  const maxZ = centerZ + safeR;

  const planes = createCylinderPlanes(
    centerX,
    centerZ,
    safeR,
    safeMinY,
    safeMaxY,
  );
  const srcPos = geometry.positions;
  const srcIdx = geometry.indices;
  const triCount = Math.floor(srcIdx.length / 3);

  const outPositions: number[] = [];
  const outIndices: number[] = [];

  let bMinX = Infinity;
  let bMinY = Infinity;
  let bMinZ = Infinity;
  let bMaxX = -Infinity;
  let bMaxY = -Infinity;
  let bMaxZ = -Infinity;

  const pushVertex = (x: number, y: number, z: number): number => {
    const idx = outPositions.length / 3;
    outPositions.push(x, y, z);
    if (x < bMinX) bMinX = x;
    if (y < bMinY) bMinY = y;
    if (z < bMinZ) bMinZ = z;
    if (x > bMaxX) bMaxX = x;
    if (y > bMaxY) bMaxY = y;
    if (z > bMaxZ) bMaxZ = z;
    return idx;
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = srcIdx[t * 3] * 3;
    const i1 = srcIdx[t * 3 + 1] * 3;
    const i2 = srcIdx[t * 3 + 2] * 3;

    const x0 = srcPos[i0];
    const y0 = srcPos[i0 + 1];
    const z0 = srcPos[i0 + 2];
    const x1 = srcPos[i1];
    const y1 = srcPos[i1 + 1];
    const z1 = srcPos[i1 + 2];
    const x2 = srcPos[i2];
    const y2 = srcPos[i2 + 1];
    const z2 = srcPos[i2 + 2];

    // Fast 3D AABB reject (discards outer sky sphere & distant geometry immediately)
    if (
      (x0 < minX && x1 < minX && x2 < minX) ||
      (x0 > maxX && x1 > maxX && x2 > maxX) ||
      (z0 < minZ && z1 < minZ && z2 < minZ) ||
      (z0 > maxZ && z1 > maxZ && z2 > maxZ) ||
      (safeMinY !== undefined &&
        y0 < safeMinY &&
        y1 < safeMinY &&
        y2 < safeMinY) ||
      (safeMaxY !== undefined &&
        y0 > safeMaxY &&
        y1 > safeMaxY &&
        y2 > safeMaxY)
    ) {
      continue;
    }

    // Fast accept when all 3 vertices lie strictly inside the cylinder
    const d0 = (x0 - centerX) * (x0 - centerX) + (z0 - centerZ) * (z0 - centerZ);
    const d1 = (x1 - centerX) * (x1 - centerX) + (z1 - centerZ) * (z1 - centerZ);
    const d2 = (x2 - centerX) * (x2 - centerX) + (z2 - centerZ) * (z2 - centerZ);
    const insideY =
      safeMinY === undefined ||
      safeMaxY === undefined ||
      (y0 >= safeMinY &&
        y0 <= safeMaxY &&
        y1 >= safeMinY &&
        y1 <= safeMaxY &&
        y2 >= safeMinY &&
        y2 <= safeMaxY);

    if (d0 <= rSq && d1 <= rSq && d2 <= rSq && insideY) {
      const a = pushVertex(x0, y0, z0);
      const b = pushVertex(x1, y1, z1);
      const c = pushVertex(x2, y2, z2);
      outIndices.push(a, b, c);
      continue;
    }

    // Boundary-straddling triangle: clip against top/bottom caps + 32 side planes
    let poly: ClipVertex[] = [
      [x0, y0, z0],
      [x1, y1, z1],
      [x2, y2, z2],
    ];

    for (let p = 0; p < planes.length; p++) {
      poly = clipPolygonByPlane(poly, planes[p]);
      if (poly.length < 3) break;
    }

    if (poly.length < 3) continue;

    const baseIdx = pushVertex(poly[0][0], poly[0][1], poly[0][2]);
    let prevIdx = pushVertex(poly[1][0], poly[1][1], poly[1][2]);
    for (let k = 2; k < poly.length; k++) {
      const currIdx = pushVertex(poly[k][0], poly[k][1], poly[k][2]);
      outIndices.push(baseIdx, prevIdx, currIdx);
      prevIdx = currIdx;
    }
  }

  const hasData = outIndices.length > 0;
  return {
    positions: Float32Array.from(outPositions),
    indices: Uint32Array.from(outIndices),
    meshCount: geometry.meshCount,
    triangleCount: Math.floor(outIndices.length / 3),
    boundsMin: hasData ? [bMinX, bMinY, bMinZ] : [0, 0, 0],
    boundsMax: hasData ? [bMaxX, bMaxY, bMaxZ] : [0, 0, 0],
    boundsSize: hasData
      ? [bMaxX - bMinX, bMaxY - bMinY, bMaxZ - bMinZ]
      : [0, 0, 0],
  };
}

export function extractGeometryFromObject(
  root: THREE.Object3D,
): ExtractedGeometry {
  root.updateWorldMatrix(true, true);

  const chunks: Array<{ positions: Float32Array; indices: Uint32Array }> = [];
  let totalVertices = 0;
  let totalIndices = 0;
  let meshCount = 0;

  const v = new THREE.Vector3();
  const instanceMatrix = new THREE.Matrix4();
  const worldMatrix = new THREE.Matrix4();
  const box = new THREE.Box3();

  const appendGeometry = (
    geometry: THREE.BufferGeometry,
    matrix: THREE.Matrix4,
  ) => {
    const posAttr = geometry.getAttribute("position");
    if (!posAttr || posAttr.count === 0) return;

    const vertCount = posAttr.count;
    const positions = new Float32Array(vertCount * 3);

    for (let i = 0; i < vertCount; i++) {
      v.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).applyMatrix4(
        matrix,
      );
      positions[i * 3] = v.x;
      positions[i * 3 + 1] = v.y;
      positions[i * 3 + 2] = v.z;
      box.expandByPoint(v);
    }

    const flipWinding = matrix.determinant() < 0;
    const indexAttr = geometry.getIndex();
    let indices: Uint32Array;

    if (indexAttr) {
      const triCount = Math.floor(indexAttr.count / 3);
      indices = new Uint32Array(triCount * 3);
      for (let t = 0; t < triCount; t++) {
        const i0 = indexAttr.getX(t * 3);
        const i1 = indexAttr.getX(t * 3 + 1);
        const i2 = indexAttr.getX(t * 3 + 2);
        indices[t * 3] = i0;
        indices[t * 3 + 1] = flipWinding ? i2 : i1;
        indices[t * 3 + 2] = flipWinding ? i1 : i2;
      }
    } else {
      const triCount = Math.floor(vertCount / 3);
      indices = new Uint32Array(triCount * 3);
      for (let t = 0; t < triCount; t++) {
        const base = t * 3;
        indices[base] = base;
        indices[base + 1] = flipWinding ? base + 2 : base + 1;
        indices[base + 2] = flipWinding ? base + 1 : base + 2;
      }
    }

    if (indices.length === 0) return;

    chunks.push({ positions, indices });
    totalVertices += vertCount;
    totalIndices += indices.length;
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible || !obj.geometry) return;
    meshCount++;

    if (obj instanceof THREE.InstancedMesh) {
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, instanceMatrix);
        worldMatrix.multiplyMatrices(obj.matrixWorld, instanceMatrix);
        appendGeometry(obj.geometry, worldMatrix);
      }
    } else {
      appendGeometry(obj.geometry, obj.matrixWorld);
    }
  });

  const positions = new Float32Array(totalVertices * 3);
  const indices = new Uint32Array(totalIndices);

  let vertexOffset = 0;
  let indexOffset = 0;

  for (const chunk of chunks) {
    positions.set(chunk.positions, vertexOffset * 3);
    for (let i = 0; i < chunk.indices.length; i++) {
      indices[indexOffset + i] = chunk.indices[i] + vertexOffset;
    }
    vertexOffset += chunk.positions.length / 3;
    indexOffset += chunk.indices.length;
  }

  const size = new THREE.Vector3();
  if (!box.isEmpty()) {
    box.getSize(size);
  }

  return {
    positions,
    indices,
    meshCount,
    triangleCount: Math.floor(totalIndices / 3),
    boundsMin: box.isEmpty() ? [0, 0, 0] : [box.min.x, box.min.y, box.min.z],
    boundsMax: box.isEmpty() ? [0, 0, 0] : [box.max.x, box.max.y, box.max.z],
    boundsSize: [size.x, size.y, size.z],
  };
}

const MAX_SOLO_VOXEL_CELLS = 4_000_000;
const MAX_TILED_VOXEL_CELLS = 16_000_000;

export async function buildNavMeshFromGeometry(
  geometry: ExtractedGeometry,
  params: NavMeshParams,
  region?: CylinderRegion,
  obstacleBoxes: ObstacleBox[] = [],
): Promise<BuildNavMeshResult> {
  if (geometry.triangleCount === 0) {
    throw new Error("Model không có geometry mesh hợp lệ để tạo NavMesh.");
  }

  const cs = Math.max(0.01, params.cs);
  const ch = Math.max(0.01, params.ch);
  const walkableClimb = Math.max(0, params.walkableClimb);
  const tileSize = Math.max(0, Math.floor(params.tileSize));
  const isTiled = tileSize > 0;
  const grid = estimateVoxelGrid(geometry.boundsSize, cs, region);
  const maxCells = isTiled ? MAX_TILED_VOXEL_CELLS : MAX_SOLO_VOXEL_CELLS;

  if (grid.cells > maxCells) {
    throw new Error(
      `Lưới voxel quá lớn (${grid.width} × ${grid.height} ô). Hãy bật giới hạn vùng hình trụ, tăng Cell Size (cs) hoặc đặt Tile Size > 0.`,
    );
  }

  const mergedGeometry = mergeObstacleBoxesIntoGeometry(
    geometry,
    obstacleBoxes,
    ch,
    walkableClimb,
  );

  const unlimitedY = Boolean(region?.unlimitedHeight);
  const minY = region ? region.centerY - Math.max(0, region.downHeight) : 0;
  const rawMaxY = region ? region.centerY + Math.max(0, region.upHeight) : 0;
  const maxY = Math.max(minY + 0.1, rawMaxY);

  const targetGeometry = region?.enabled
    ? clipGeometryToCylinder(
        mergedGeometry,
        region.centerX,
        region.centerZ,
        region.radius,
        unlimitedY ? undefined : minY,
        unlimitedY ? undefined : maxY,
      )
    : mergedGeometry;

  if (targetGeometry.triangleCount === 0) {
    throw new Error(
      unlimitedY
        ? "Không có bề mặt mesh nào nằm trong bán kính đã chọn. Hãy chỉnh tâm hoặc tăng bán kính."
        : "Không có bề mặt mesh nào nằm trong hình trụ đã chọn. Hãy chỉnh tâm, bán kính hoặc chiều cao lên/xuống.",
    );
  }

  await ensureRecast();

  const boundsMinY = unlimitedY ? targetGeometry.boundsMin[1] : minY;
  const boundsMaxY = unlimitedY ? targetGeometry.boundsMax[1] : maxY;
  const bounds: [[number, number, number], [number, number, number]] | undefined =
    region?.enabled
      ? [
          [
            region.centerX - region.radius,
            boundsMinY - ch * 0.5,
            region.centerZ - region.radius,
          ],
          [
            region.centerX + region.radius,
            boundsMaxY + ch * 0.5,
            region.centerZ + region.radius,
          ],
        ]
      : undefined;

  const recastConfig = {
    cs,
    ch,
    borderSize: Math.max(0, params.borderSize),
    walkableSlopeAngle: Math.max(0, Math.min(89, params.walkableSlopeAngle)),
    walkableHeight: Math.max(0, params.walkableHeight),
    walkableClimb,
    walkableRadius: Math.max(0, params.walkableRadius),
    maxEdgeLen: Math.max(0, params.maxEdgeLen),
    maxSimplificationError: Math.max(0, params.maxSimplificationError),
    minRegionArea: Math.max(0, params.minRegionArea),
    mergeRegionArea: Math.max(0, params.mergeRegionArea),
    maxVertsPerPoly: Math.max(3, Math.min(6, Math.round(params.maxVertsPerPoly))),
    detailSampleDist: Math.max(0, params.detailSampleDist),
    detailSampleMaxError: Math.max(0, params.detailSampleMaxError),
    ...(bounds ? { bounds } : {}),
  };

  const t0 = performance.now();

  const result = isTiled
    ? generateTiledNavMesh(
        targetGeometry.positions,
        targetGeometry.indices,
        {
          ...recastConfig,
          tileSize,
        },
        params.keepIntermediates,
      )
    : generateSoloNavMesh(
        targetGeometry.positions,
        targetGeometry.indices,
        recastConfig,
        params.keepIntermediates,
      );

  const buildTimeMs = performance.now() - t0;

  if (!result.success || !result.navMesh) {
    if (params.keepIntermediates) {
      disposeNavMeshIntermediates(result.intermediates);
    }
    throw new Error(
      result.error || "Không thể sinh NavMesh với bộ thông số hiện tại.",
    );
  }

  const navMesh = result.navMesh;
  const blockedPolyCount = disableObstacleBoxPolys(
    navMesh,
    obstacleBoxes,
    ch,
    walkableClimb,
  );
  const { binData, stats } = inspectNavMesh(
    navMesh,
    isTiled ? "tiled" : "solo",
    buildTimeMs,
    blockedPolyCount,
  );

  if (stats.triangleCount === 0) {
    navMesh.destroy();
    if (params.keepIntermediates) {
      disposeNavMeshIntermediates(result.intermediates);
    }
    throw new Error(
      "NavMesh rỗng (0 polygon). Hãy thử giảm Walkable Height / Radius, giảm Min Region Area, hoặc chỉnh Cell Size.",
    );
  }

  return {
    navMesh,
    binData,
    intermediates: params.keepIntermediates ? result.intermediates : null,
    stats,
  };
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function sanitizeBaseName(name: string): string {
  const stripped = name.replace(/\.(glb|gltf)$/i, "").trim();
  const safe = stripped.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return safe || "model";
}

export function downloadNavMeshBin(binData: Uint8Array, baseName: string) {
  const copy = new Uint8Array(binData.byteLength);
  copy.set(binData);
  const blob = new Blob([copy], { type: "application/octet-stream" });
  triggerDownload(blob, `${sanitizeBaseName(baseName)}-navmesh.bin`);
}

export async function downloadNavMeshGlb(navMesh: NavMesh, baseName: string) {
  const [positions, indices] = getNavMeshPositionsAndIndices(
    navMesh,
    ACTIVE_POLY_FLAGS,
  );
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(Float32Array.from(positions), 3),
  );
  geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(indices), 1));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    roughness: 0.6,
    metalness: 0.1,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "NavMesh";

  try {
    const exporter = new GLTFExporter();
    const result = await exporter.parseAsync(mesh, { binary: true });
    if (!(result instanceof ArrayBuffer)) {
      throw new Error("Không thể xuất định dạng GLB nhị phân.");
    }
    const blob = new Blob([result], { type: "model/gltf-binary" });
    triggerDownload(blob, `${sanitizeBaseName(baseName)}-navmesh.glb`);
  } finally {
    geometry.dispose();
    material.dispose();
  }
}

export function disposeObject3D(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture) {
            value.dispose();
          }
        }
        mat.dispose();
      }
    }
  });
}

export function createSampleScene(): THREE.Group {
  const group = new THREE.Group();
  group.name = "SampleRoom";

  const floorMat = new THREE.MeshStandardMaterial({
    color: "#33394a",
    roughness: 0.85,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: "#6b7280",
    roughness: 0.75,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: "#8b7355",
    roughness: 0.7,
  });
  const pillarMat = new THREE.MeshStandardMaterial({
    color: "#525b6e",
    roughness: 0.65,
  });

  const addBox = (
    name: string,
    size: [number, number, number],
    pos: [number, number, number],
    mat: THREE.Material,
    rot?: [number, number, number],
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    mesh.name = name;
    mesh.position.set(...pos);
    if (rot) mesh.rotation.set(...rot);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  // Main floor (18m x 18m)
  addBox("Floor", [18, 0.3, 18], [0, -0.15, 0], floorMat);

  // Outer perimeter walls
  addBox("WallNorth", [18, 3.2, 0.4], [0, 1.6, -8.8], wallMat);
  addBox("WallSouth", [18, 3.2, 0.4], [0, 1.6, 8.8], wallMat);
  addBox("WallWest", [0.4, 3.2, 18], [-8.8, 1.6, 0], wallMat);
  addBox("WallEast", [0.4, 3.2, 18], [8.8, 1.6, 0], wallMat);

  // Dividing wall with a wide central doorway and an east stair opening
  addBox("DividerLeft", [6.2, 3.0, 0.4], [-5.5, 1.5, -1.2], wallMat);
  addBox("DividerMid", [3.2, 3.0, 0.4], [2.9, 1.5, -1.2], wallMat);

  // Pillars & low showcase pedestal in lower hall
  addBox("PillarA", [1.3, 3.0, 1.3], [-3.8, 1.5, 3.6], pillarMat);
  addBox("PillarB", [1.3, 3.0, 1.3], [2.4, 1.5, 3.6], pillarMat);
  addBox("Pedestal", [2.6, 0.9, 1.4], [-0.8, 0.45, 5.4], accentMat);

  // Mezzanine platform (x: 3.2..8.4, z: -8.4..-3.2, top y: 1.5)
  addBox("Mezzanine", [5.2, 0.3, 5.2], [5.8, 1.35, -5.8], accentMat);

  // 6 solid steps ascending along -Z into the mezzanine south edge (z: -0.5..-3.2)
  const stepCount = 6;
  const stepH = 0.25;
  const stepD = 0.45;
  for (let i = 0; i < stepCount; i++) {
    const h = (i + 1) * stepH;
    addBox(
      `Step_${i}`,
      [2.4, h, stepD],
      [6.4, h * 0.5, -0.5 - stepD * (i + 0.5)],
      accentMat,
    );
  }

  // Gentle walkable ramp (~21.5 deg) ascending along +X into mezzanine west edge (x: -0.6..3.2)
  const rampRun = 3.8;
  const rampRise = 1.5;
  const rampLen = Math.hypot(rampRun, rampRise);
  const rampAngle = Math.atan2(rampRise, rampRun);
  addBox(
    "Ramp",
    [rampLen, 0.2, 2.2],
    [1.3, 0.65, -5.8],
    accentMat,
    [0, 0, rampAngle],
  );

  // Steep unwalkable wedge (~68 deg) to demonstrate slope filtering above 60 deg
  addBox(
    "SteepSlope",
    [2.2, 0.2, 2.0],
    [-6.2, 0.9, -5.6],
    pillarMat,
    [0, 0, THREE.MathUtils.degToRad(68)],
  );

  group.updateWorldMatrix(true, true);
  return group;
}
