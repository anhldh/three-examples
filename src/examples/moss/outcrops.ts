import * as THREE from "three/webgpu";
import {
  cameraViewMatrix,
  mix,
  normalWorldGeometry,
  positionWorld,
  vec4,
} from "three/tsl";
import { noise, randomSeed, smoothstep } from "./random";
import { rockPoint, STONE_CENTER } from "./stone";
import { mossGrain } from "./geology";
import type { GroundHeightFn } from "./floorMoss";
import { createOutcropMoss, type OutcropSurface } from "./outcropMoss";

function createOutcropGeometry(
  variant: number,
  moss: boolean,
): THREE.SphereGeometry {
  const geometry = new THREE.SphereGeometry(1, 64, 40);
  const positions = geometry.attributes.position;
  const coverage: number[] = [];
  const direction = new THREE.Vector3();
  const point = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    direction.fromBufferAttribute(positions, i).normalize();
    const { x, y, z } = direction;
    rockPoint(direction, point).sub(STONE_CENTER);
    const shape = 1 + (noise(x * 2 + variant * 13, y * 2, z * 2) - 0.5) * 0.22;
    point.multiplyScalar(shape);
    point.x += y * y * (0.12 - variant * 0.07);
    point.z += x * y * (0.08 + variant * 0.04);
    const field = noise(x * 3 + variant * 17, y * 3 + 9, z * 3);
    const edge = noise(x * 13 + 8, y * 13, z * 13) * 0.09;
    const mask = smoothstep(0.36, 0.57, field + edge) * smoothstep(-0.1, 0.45, y);
    coverage.push(mask);
    if (moss) point.addScaledVector(direction, 0.018 + mask * (0.1 + field * 0.07));
    positions.setXYZ(i, point.x, point.y, point.z);
  }
  if (moss && geometry.index) {
    geometry.setAttribute(
      "coverage",
      new THREE.Float32BufferAttribute(coverage, 1),
    );
    const original = geometry.index.array;
    const indices: number[] = [];
    for (let i = 0; i < original.length; i += 3) {
      const a = original[i];
      const b = original[i + 1];
      const c = original[i + 2];
      if ((coverage[a] + coverage[b] + coverage[c]) / 3 > 0.17) {
        indices.push(a, b, c);
      }
    }
    geometry.setIndex(indices);
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export interface OutcropsSystem {
  group: THREE.BundleGroup;
  count: number;
  smallRocks: number;
  mossTufts: number;
  mossRocks: number;
  focusSurfaces: THREE.Object3D[];
  dispose: () => void;
}

export function createOutcrops(
  stoneMaterial: THREE.Material,
  groundHeight: GroundHeightFn,
): OutcropsSystem {
  const group = new THREE.BundleGroup();
  group.name = "Mossy outcrops";

  const random = randomSeed(59713);
  const sites: Array<{ x: number; z: number; size: number }> = [];
  const anchors: ReadonlyArray<[number, number, number]> = [
    [-3.9, -2.1, 0.65],
    [3.7, -3.5, 0.8],
    [-1.5, -5.8, 0.95],
    [-5.8, 2.8, 0.72],
    [6.3, 2.0, 0.9],
    [1.4, 6.7, 0.55],
  ];
  for (const [x, z, size] of anchors) {
    sites.push({ x, z, size });
    const angle = random() * Math.PI * 2;
    sites.push({
      x: x + Math.cos(angle) * 1.6,
      z: z + Math.sin(angle) * 1.6,
      size: size * 0.36,
    });
  }
  for (let i = 0; i < 64; i++) {
    const angle = i * 2.399963 + (random() - 0.5) * 0.6;
    const radius = 14 + Math.pow(random(), 0.8) * 38;
    sites.push({
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius,
      size:
        0.45 +
        Math.pow(random(), 0.7) * (0.65 + smoothstep(16, 40, radius) * 1.1),
    });
  }

  const nearbyRandom = randomSeed(50971);
  const pockets: ReadonlyArray<[number, number]> = [
    [-2.7, 0.6],
    [1.1, -2.4],
    [2.9, -1.3],
    [-0.6, 2.3],
    [2.4, 1.6],
    [-2.6, -1.8],
  ];
  let smallRocks = 0;
  for (const [cx, cz] of pockets) {
    let placed = 0;
    for (let attempt = 0; attempt < 100 && placed < 6; attempt++) {
      const x = cx + (nearbyRandom() - 0.5) * 1.6;
      const z = cz + (nearbyRandom() - 0.5) * 1.4;
      const size = 0.09 + Math.pow(nearbyRandom(), 0.8) * 0.19;
      if ((x / (2.15 + size * 1.8)) ** 2 + (z / (1.55 + size * 1.8)) ** 2 < 1) {
        continue;
      }
      if (
        sites.some(
          (site) => Math.hypot(x - site.x, z - site.z) < (size + site.size) * 1.6,
        )
      ) {
        continue;
      }
      sites.push({ x, z, size });
      placed++;
      smallRocks++;
    }
  }

  const mossMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.98 });
  const field = mossGrain(positionWorld.mul(3.5).add(17));
  const grain = mossGrain(positionWorld.mul(85));
  mossMaterial.colorNode = mix(
    new THREE.Color("#273b0d"),
    new THREE.Color("#627922"),
    field.w,
  ).mul(grain.w.mul(0.18).add(0.785));
  const gradient = field.xyz.mul(0.06).add(grain.xyz.mul(0.18));
  const tangent = gradient.sub(
    normalWorldGeometry.mul(gradient.dot(normalWorldGeometry)),
  );
  const n = normalWorldGeometry.sub(tangent).normalize();
  mossMaterial.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();

  const geometries: THREE.BufferGeometry[] = [];
  const meshes: THREE.InstancedMesh[] = [];
  const surfaces: OutcropSurface[] = [];
  const transform = new THREE.Object3D();
  const point = new THREE.Vector3();
  const tint = new THREE.Color();

  for (let variant = 0; variant < 4; variant++) {
    const stoneGeometry = createOutcropGeometry(variant, false);
    const mossGeometry = createOutcropGeometry(variant, true);
    geometries.push(stoneGeometry, mossGeometry);
    const items = sites.filter((_, i) => i % 4 === variant);
    const stone = new THREE.InstancedMesh(
      stoneGeometry,
      stoneMaterial,
      items.length,
    );
    const moss = new THREE.InstancedMesh(
      mossGeometry,
      mossMaterial,
      items.length,
    );
    stone.name = `Surrounding rocks ${variant + 1}`;
    moss.name = `Outcrop moss ${variant + 1}`;

    for (let i = 0; i < items.length; i++) {
      const { x, z, size } = items[i];
      transform.position.set(x, 0, z);
      transform.rotation.set(
        (random() - 0.5) * 0.35,
        random() * Math.PI * 2,
        (random() - 0.5) * 0.35,
      );
      transform.scale.set(
        size * (0.8 + random() * 0.4),
        size * (0.65 + random() * 0.5),
        size,
      );
      transform.updateMatrix();

      let support = -Infinity;
      const positions = stoneGeometry.attributes.position;
      for (let j = 0; j < positions.count; j += 3) {
        point.fromBufferAttribute(positions, j).applyMatrix4(transform.matrix);
        support = Math.max(support, groundHeight(point.x, point.z) - point.y);
      }
      transform.position.y = support - size * 0.25;
      transform.updateMatrix();
      stone.setMatrixAt(i, transform.matrix);
      moss.setMatrixAt(i, transform.matrix);
      if (Math.hypot(x, z) < 10) {
        surfaces.push({
          geometry: mossGeometry,
          matrix: transform.matrix.clone(),
        });
      }
      const shade = 0.67 + random() * 0.3;
      stone.setColorAt(i, tint.setRGB(shade, shade * 1.02, shade));
      moss.setColorAt(
        i,
        tint.setRGB(0.75 + random() * 0.3, 0.8 + random() * 0.25, 0.7 + random() * 0.3),
      );
    }

    for (const mesh of [stone, moss]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
      meshes.push(mesh);
    }
  }

  const shoots = createOutcropMoss(surfaces, groundHeight);
  group.add(shoots.group);

  return {
    group,
    count: sites.length,
    smallRocks,
    mossTufts: shoots.tufts,
    mossRocks: shoots.coveredRocks,
    focusSurfaces: meshes,
    dispose() {
      shoots.dispose();
      meshes.forEach((mesh) => mesh.dispose());
      geometries.forEach((geometry) => geometry.dispose());
      mossMaterial.dispose();
    },
  };
}
