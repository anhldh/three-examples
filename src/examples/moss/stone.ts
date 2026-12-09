import * as THREE from "three/webgpu";
import { fbm, noise, smoothstep } from "./random";

// One scene unit is five centimetres. This unscaled source is about 20 cm across.
export const STONE_SCALE = new THREE.Vector3(1.95, 0.96, 1.38);
export const STONE_CENTER = new THREE.Vector3(0, 0.56, 0);

interface FracturePlane {
  normal: THREE.Vector3;
  offset: number;
}

interface ColonySite {
  direction: THREE.Vector3;
  radius: number;
  height: number;
}

// Intersect weathered fracture planes in the unit rock domain. Their unequal
// offsets make an asymmetric block; a small smooth minimum bevels old edges.
const fractures: FracturePlane[] = (
  [
    [0.14, 1, -0.1, 0.88],
    [-0.12, -1, 0.07, 0.94],
    [1, 0.1, 0.04, 0.93],
    [-1, -0.07, 0.12, 0.99],
    [0.13, 0.16, 1, 0.88],
    [-0.2, -0.03, -1, 0.92],
    [0.74, 0.64, 0.31, 1.01],
    [-0.73, 0.58, 0.33, 1.02],
    [0.39, 0.67, -0.72, 0.99],
    [-0.46, 0.72, -0.48, 1.04],
    [0.78, -0.39, 0.52, 1.01],
    [-0.73, -0.36, 0.65, 1.04],
    [0.76, -0.34, -0.61, 1.03],
    [-0.72, -0.42, -0.59, 1.02],
    [0.72, 0.09, 0.72, 1.04],
    [-0.71, 0.06, 0.72, 1.04],
    [0.74, 0.05, -0.67, 1.02],
    [-0.71, 0.03, -0.73, 1.06],
  ] as const
).map(([x, y, z, offset]) => ({
  normal: new THREE.Vector3(x, y, z).normalize(),
  offset,
}));

function bevelMin(a: number, b: number, radius: number): number {
  const h = Math.max(radius - Math.abs(a - b), 0) / radius;
  return Math.min(a, b) - h * h * radius * 0.25;
}

export function rockRadius(d: THREE.Vector3): number {
  let radius = 3;
  for (const plane of fractures) {
    const facing = d.dot(plane.normal);
    if (facing > 0) radius = bevelMin(radius, plane.offset / facing, 0.055);
  }
  return radius;
}

const colonies: ColonySite[] = (
  [
    [-0.66, 0.67, 0.3, 0.39, 0.2],
    [-0.24, 0.91, 0.36, 0.4, 0.23],
    [0.3, 0.86, 0.4, 0.46, 0.26],
    [0.73, 0.51, 0.45, 0.32, 0.2],
    [0.35, 0.35, 0.87, 0.29, 0.19],
    [-0.25, 0.34, 0.91, 0.25, 0.16],
    [-0.74, 0.19, 0.65, 0.26, 0.16],
    [0.8, 0.4, -0.38, 0.36, 0.19],
    [0.15, 0.89, -0.43, 0.32, 0.24],
    [-0.57, 0.66, -0.51, 0.34, 0.17],
    [-0.29, 0.02, 0.96, 0.19, 0.12],
    [0.87, -0.02, 0.49, 0.18, 0.12],
    [0.02, 0.55, -0.83, 0.27, 0.16],
  ] as const
).map(([x, y, z, radius, height]) => ({
  direction: new THREE.Vector3(x, y, z).normalize(),
  radius,
  height,
}));

export function rockPoint(
  d: THREE.Vector3,
  out = new THREE.Vector3(),
  widthFactor = 1,
): THREE.Vector3 {
  const radius = rockRadius(d);
  const x = d.x * radius * STONE_SCALE.x * widthFactor;
  const y = d.y * radius * STONE_SCALE.y;
  const z = d.z * radius * STONE_SCALE.z;
  const erosion =
    (fbm(x * 3.1 + 12, y * 3.1, z * 3.1) - 0.45) * 0.065 +
    (fbm(x * 15, y * 15 + 7, z * 15, 3) - 0.43) * 0.017;
  const warp = (noise(x * 5 + 8, y * 5, z * 5) - 0.5) * 0.045;
  const seamA = x * 0.43 + y * 0.77 + z * 0.31 - 0.11 + warp;
  const seamB = x * -0.58 + y * 0.23 + z * 0.71 + 0.48 + warp * 0.65;
  const fissure =
    Math.exp(-Math.pow(seamA / 0.018, 2)) * 0.033 +
    Math.exp(-Math.pow(seamB / 0.012, 2)) * 0.022;
  out.copy(d).multiplyScalar(radius + erosion - fissure).multiply(STONE_SCALE);
  out.x *= widthFactor;
  return out.add(STONE_CENTER);
}

export function colonyAt(d: THREE.Vector3): { height: number; coverage: number } {
  const edge = (fbm(d.x * 10 + 2, d.y * 10, d.z * 10) - 0.45) * 0.14;
  let height = 0;
  let coverage = 0;
  for (const c of colonies) {
    const distance = d.distanceTo(c.direction) + edge;
    const t = Math.max(0, 1 - (distance * distance) / (c.radius * c.radius));
    height = Math.max(height, Math.pow(t, 0.68) * c.height);
    coverage = Math.max(coverage, smoothstep(0, 0.16, t));
  }
  return { height, coverage };
}

export function surfacePoint(
  d: THREE.Vector3,
  moss = false,
  out = new THREE.Vector3(),
  widthFactor = 1,
): THREE.Vector3 {
  rockPoint(d, out, widthFactor);
  if (moss) {
    const normal = new THREE.Vector3(
      d.x / (STONE_SCALE.x * widthFactor),
      d.y / STONE_SCALE.y,
      d.z / STONE_SCALE.z,
    ).normalize();
    out.addScaledVector(normal, colonyAt(d).height);
  }
  return out;
}

export function surfaceNormal(
  d: THREE.Vector3,
  moss = false,
  widthFactor = 1,
): THREE.Vector3 {
  const tangent = new THREE.Vector3()
    .crossVectors(
      d,
      Math.abs(d.y) < 0.95
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0),
    )
    .normalize();
  const bitangent = new THREE.Vector3().crossVectors(d, tangent);
  const eps = 0.001;
  const a = surfacePoint(
    d.clone().addScaledVector(tangent, eps).normalize(),
    moss,
    undefined,
    widthFactor,
  ).sub(
    surfacePoint(
      d.clone().addScaledVector(tangent, -eps).normalize(),
      moss,
      undefined,
      widthFactor,
    ),
  );
  const b = surfacePoint(
    d.clone().addScaledVector(bitangent, eps).normalize(),
    moss,
    undefined,
    widthFactor,
  ).sub(
    surfacePoint(
      d.clone().addScaledVector(bitangent, -eps).normalize(),
      moss,
      undefined,
      widthFactor,
    ),
  );
  return a.cross(b).normalize();
}

export function createStoneGeometry(
  moss = false,
  width = 288,
  height = 192,
  widthFactor = 1,
): THREE.SphereGeometry {
  const geometry = new THREE.SphereGeometry(1, width, height);
  const p = geometry.attributes.position;
  const d = new THREE.Vector3();
  const coverage = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    d.fromBufferAttribute(p, i).normalize();
    coverage[i] = colonyAt(d).coverage;
    const v = surfacePoint(d, moss, undefined, widthFactor);
    // Bury the substrate just below the shoot roots.
    if (moss) v.addScaledVector(d, -0.012);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  if (moss && geometry.index) {
    const original = geometry.index.array;
    const indices: number[] = [];
    for (let i = 0; i < original.length; i += 3) {
      const a = original[i];
      const b = original[i + 1];
      const c = original[i + 2];
      if (coverage[a] + coverage[b] + coverage[c] > 0.08) {
        indices.push(a, b, c);
      }
    }
    geometry.setIndex(indices);
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
