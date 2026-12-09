import { MeshStandardNodeMaterial } from "three/webgpu";
import type * as THREE from "three/webgpu";
import {
  Fn,
  Loop,
  abs,
  cameraViewMatrix,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  fract,
  ivec3,
  length,
  mat3,
  max,
  mix,
  normalWorldGeometry,
  normalize,
  positionLocal,
  positionWorld,
  sign,
  smoothstep,
  struct,
  uint,
  uvec3,
  vec3,
  vec4,
} from "three/tsl";

// Deterministic 3D integer hash in pure TSL (replaces the raw WGSL hash).
const hashUvec3 = Fn(
  ([q]: [THREE.Node<"uvec3">]) => {
    const h = q.x
      .mul(uint(1597334677))
      .bitXor(q.y.mul(uint(3812015801)))
      .bitXor(q.z.mul(uint(2798796415)))
      .toVar();
    h.assign(h.bitXor(h.shiftRight(uint(16))).mul(uint(2246822519)));
    h.assign(h.bitXor(h.shiftRight(uint(13))));
    return float(h.bitAnd(uint(65535))).div(65535.0);
  },
  { q: "uvec3", return: "float" },
);

// Oblique orthonormal rotation avoids aligning the 3D noise lattice with flat soil.
const ROCK_ROTATION = mat3(
  vec3(0.8, 0.0, 0.6),
  vec3(0.36, 0.8, -0.48),
  vec3(-0.48, 0.6, 0.64),
);
const ROCK_ROTATION_T = mat3(
  vec3(0.8, 0.36, -0.48),
  vec3(0.0, 0.8, 0.6),
  vec3(0.6, -0.48, 0.64),
);

// Value and analytic cubic gradient with pixel-footprint anti-aliasing.
export const mossGrain = Fn(
  ([p]: [THREE.Node<"vec3">]) => {
    const cell = uvec3(ivec3(floor(p))).toVar();
    const f = fract(p).toVar();
    const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0))).toVar();
    const du = f.mul(6.0).mul(float(1.0).sub(f)).toVar();
    const value = float(0.0).toVar();
    const gradient = vec3(0.0).toVar();

    Loop({ start: 0, end: 8, type: "uint" }, ({ i }) => {
      const corner = uvec3(
        i.bitAnd(uint(1)),
        i.shiftRight(uint(1)).bitAnd(uint(1)),
        i.shiftRight(uint(2)).bitAnd(uint(1)),
      );
      const n = hashUvec3(cell.add(corner));
      const b = vec3(float(corner.x), float(corner.y), float(corner.z));
      const w = mix(u.oneMinus(), u, b).toVar();
      value.addAssign(n.mul(w.x).mul(w.y).mul(w.z));
      gradient.addAssign(
        n
          .mul(b.mul(2.0).sub(1.0))
          .mul(du)
          .mul(vec3(w.y.mul(w.z), w.x.mul(w.z), w.x.mul(w.y))),
      );
    });

    const footprint = max(abs(dFdx(p)), abs(dFdy(p)));
    const visible = smoothstep(
      0.4,
      1.3,
      max(footprint.x, max(footprint.y, footprint.z)),
    ).oneMinus();
    return vec4(gradient.mul(visible), mix(0.5, value, visible));
  },
  { p: "vec3", return: "vec4" },
);

// Quintic-interpolated 3D value noise in pure TSL.
export const rockNoise = Fn(
  ([p]: [THREE.Node<"vec3">]) => {
    const cell = uvec3(ivec3(floor(p))).toVar();
    const f = fract(p).toVar();
    const u = f
      .mul(f)
      .mul(f)
      .mul(f.mul(f.mul(6.0).sub(15.0)).add(10.0))
      .toVar();
    const n = float(0.0).toVar();

    Loop({ start: 0, end: 8, type: "uint" }, ({ i }) => {
      const corner = uvec3(
        i.bitAnd(uint(1)),
        i.shiftRight(uint(1)).bitAnd(uint(1)),
        i.shiftRight(uint(2)).bitAnd(uint(1)),
      );
      const c = vec3(float(corner.x), float(corner.y), float(corner.z));
      const w = mix(u.oneMinus(), u, c);
      n.addAssign(hashUvec3(cell.add(corner)).mul(w.x).mul(w.y).mul(w.z));
    });

    return n;
  },
  { p: "vec3", return: "float" },
);

// Exact quintic-noise slopes evaluated independently per fragment, faded below pixel size.
export const rockGrain = Fn(
  ([p]: [THREE.Node<"vec3">]) => {
    const q = ROCK_ROTATION.mul(p).toVar();
    const cell = uvec3(ivec3(floor(q))).toVar();
    const f = fract(q).toVar();
    const u = f
      .mul(f)
      .mul(f)
      .mul(f.mul(f.mul(6.0).sub(15.0)).add(10.0))
      .toVar();
    const fMinus1 = f.sub(1.0);
    const du = f.mul(f).mul(30.0).mul(fMinus1).mul(fMinus1).toVar();
    const value = float(0.0).toVar();
    const gradient = vec3(0.0).toVar();

    Loop({ start: 0, end: 8, type: "uint" }, ({ i }) => {
      const corner = uvec3(
        i.bitAnd(uint(1)),
        i.shiftRight(uint(1)).bitAnd(uint(1)),
        i.shiftRight(uint(2)).bitAnd(uint(1)),
      );
      const c = vec3(float(corner.x), float(corner.y), float(corner.z));
      const w = mix(u.oneMinus(), u, c).toVar();
      const n = hashUvec3(cell.add(corner));
      value.addAssign(n.mul(w.x).mul(w.y).mul(w.z));
      gradient.addAssign(
        n
          .mul(c.mul(2.0).sub(1.0))
          .mul(du)
          .mul(vec3(w.y.mul(w.z), w.x.mul(w.z), w.x.mul(w.y))),
      );
    });

    const footprint = max(length(dFdx(p)), length(dFdy(p)));
    const resolved = smoothstep(0.18, 0.75, footprint).oneMinus();
    return vec4(
      ROCK_ROTATION_T.mul(gradient).mul(resolved),
      mix(0.5, value, resolved),
    );
  },
  { p: "vec3", return: "vec4" },
);

const RockSurfaceStruct = struct(
  {
    color: "vec3",
    height: "float",
    roughness: "float",
    lichen: "float",
  },
  "RockSurface",
);

// Continuous, warped mineral fields + crustose lichen in pure TSL.
const rockSurface = Fn(([p]: [THREE.Node<"vec3">]) => {
  const q = ROCK_ROTATION.mul(p).toVar();
  const coarse = rockNoise(q.mul(2.4).add(11.0));
  const middle = rockNoise(q.mul(11.0).add(vec3(3.0, 19.0, 7.0))).toVar();
  const warp = vec3(middle, rockNoise(q.mul(9.0).add(27.0)), coarse)
    .sub(0.5)
    .toVar();
  const grainP = q.mul(145.0).add(warp.mul(5.2)).toVar();
  const footprint = max(length(dFdx(grainP)), length(dFdy(grainP))).toVar();
  const resolved = smoothstep(0.4, 1.5, footprint).oneMinus().toVar();
  const microResolved = smoothstep(0.35, 1.3, footprint.mul(2.73)).oneMinus();
  const grain = rockNoise(grainP).toVar();
  const micro = mix(
    0.5,
    rockNoise(ROCK_ROTATION.mul(grainP).mul(2.73).add(31.0)),
    microResolved,
  ).toVar();
  const mineral = grain.mul(0.68).add(micro.mul(0.32)).toVar();
  const fine = mix(
    0.5,
    rockNoise(q.mul(92.0)),
    smoothstep(0.4, 1.5, footprint.mul(0.635)).oneMinus(),
  ).toVar();
  const mica = smoothstep(0.29, 0.43, mineral).oneMinus().mul(resolved).toVar();
  const quartz = smoothstep(0.57, 0.72, mineral).mul(resolved).toVar();

  // Linear-light albedos: muted feldspar, pale quartz, dark mica.
  const color = mix(
    vec3(0.075, 0.083, 0.08),
    vec3(0.175, 0.174, 0.156),
    coarse,
  ).toVar();
  color.mulAssign(middle.mul(0.26).add(0.86));
  color.assign(mix(color, vec3(0.032, 0.038, 0.035), mica.mul(0.65)));
  color.assign(mix(color, vec3(0.29, 0.31, 0.28), quartz.mul(0.48)));
  color.mulAssign(micro.sub(0.5).mul(resolved).mul(0.15).add(1.0));
  const stains = smoothstep(0.56, 0.76, rockNoise(q.mul(3.8).add(57.0))).mul(
    0.33,
  );
  color.assign(mix(color, color.mul(vec3(1.11, 0.9, 0.69)), stains));

  // Sparse crustose lichen: a ragged outer colony with smaller broken areoles.
  const field = rockNoise(q.mul(5.3).add(vec3(17.0, 3.0, 21.0)));
  const islands = rockNoise(q.mul(43.0).add(warp.mul(1.8))).toVar();
  const lichen = smoothstep(
    0.64,
    0.72,
    field.add(middle.sub(0.5).mul(0.22)).add(islands.sub(0.5).mul(0.18)),
  ).toVar();
  const cracks = smoothstep(0.19, 0.36, islands).toVar();
  color.assign(
    mix(
      color,
      mix(vec3(0.19, 0.23, 0.16), vec3(0.38, 0.41, 0.31), fine),
      lichen.mul(cracks).mul(0.85),
    ),
  );

  const height = middle
    .sub(0.5)
    .mul(0.006)
    .add(fine.sub(0.5).mul(0.0012))
    .add(grain.sub(0.5).mul(resolved).mul(0.0009))
    .add(micro.sub(0.5).mul(resolved).mul(0.00035))
    .add(lichen.mul(cracks).mul(0.0015));
  const roughness = clamp(
    float(0.9).sub(mica.mul(0.15)).sub(quartz.mul(0.09)).add(lichen.mul(0.06)),
    0.65,
    1.0,
  );
  return RockSurfaceStruct(color, height, roughness, lichen);
});

// Surface-gradient bump mapping from screen derivatives of a world-space height field.
export const reliefNormal = Fn(
  ([p, n, h]: [THREE.Node<"vec3">, THREE.Node<"vec3">, THREE.Node<"float">]) => {
    const sx = dFdx(p);
    const sy = dFdy(p);
    const r1 = cross(sy, n);
    const r2 = cross(n, sx);
    const det = dot(sx, r1);
    const gradient = dFdx(h).mul(r1).add(dFdy(h).mul(r2)).mul(sign(det));
    return normalize(abs(det).mul(n).sub(gradient));
  },
  { p: "vec3", n: "vec3", h: "float", return: "vec3" },
);

export function createRockMaterial(
  wetness: THREE.UniformNode<"float">,
  attached = false,
): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({ roughness: 0.9 });
  const surface = (
    rockSurface(attached ? positionLocal : positionWorld) as unknown as {
      toVar: (name: string) => { get: (field: string) => THREE.Node };
    }
  ).toVar("geology");
  const stoneColor = surface.get("color") as THREE.Node<"vec3">;
  const stoneHeight = surface.get("height") as THREE.Node<"float">;
  const stoneRoughness = surface.get("roughness") as THREE.Node<"float">;
  material.colorNode = stoneColor.mul(mix(1, 0.72, wetness));
  material.roughnessNode = stoneRoughness.mul(mix(1, 0.8, wetness));
  const n = reliefNormal(positionWorld, normalWorldGeometry, stoneHeight);
  material.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  return material;
}
