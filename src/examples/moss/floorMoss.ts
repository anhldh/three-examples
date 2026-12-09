import * as THREE from "three/webgpu";
import {
  attribute,
  cameraViewMatrix,
  mix,
  normalWorldGeometry,
  positionWorld,
  vec4,
} from "three/tsl";
import { fbm, noise, randomSeed, smoothstep } from "./random";
import { mossGrain, rockNoise } from "./geology";

export type GroundHeightFn = (x: number, z: number) => number;

export function floorColonyAt(
  x: number,
  z: number,
): { coverage: number; height: number } {
  const field =
    fbm(x * 0.53 + 71, 4, z * 0.53 - 17, 3) +
    (noise(x * 3.1, 13, z * 3.1) - 0.5) * 0.12;
  const coverage =
    smoothstep(0.35, 0.54, field) * (1 - smoothstep(9, 12, Math.hypot(x, z)));
  const pillows = noise(x * 2.8 + 41, 7, z * 2.8);
  const height =
    coverage * (0.035 + pillows * 0.15 + noise(x * 7, 6, z * 7) * 0.035);
  return { coverage, height };
}

function createCarpetGeometry(groundHeight: GroundHeightFn): THREE.BufferGeometry {
  const positions: number[] = [];
  const coverage: number[] = [];
  const indices: number[] = [];
  const divisions = 240;
  const size = 24;
  for (let j = 0; j <= divisions; j++) {
    for (let i = 0; i <= divisions; i++) {
      const x = (i / divisions) * size - size / 2;
      const z = (j / divisions) * size - size / 2;
      const colony = floorColonyAt(x, z);
      positions.push(x, groundHeight(x, z) + colony.height - 0.004, z);
      coverage.push(colony.coverage);
    }
  }
  for (let j = 0; j < divisions; j++) {
    for (let i = 0; i < divisions; i++) {
      const a = j * (divisions + 1) + i;
      const b = a + 1;
      const c = a + divisions + 1;
      const d = c + 1;
      if (Math.max(coverage[a], coverage[b], coverage[c], coverage[d]) < 0.025) {
        continue;
      }
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export function createFloorTuftGeometry(seed: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const shade: number[] = [];
  const indices: number[] = [];
  const random = randomSeed(seed);
  const olive = new THREE.Color("#405b14");
  const fresh = new THREE.Color("#7b932b");
  const color = new THREE.Color();

  for (let shoot = 0; shoot < 8; shoot++) {
    const angle = shoot * 2.399963;
    const radius = 0.052 * Math.sqrt(shoot / 7);
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const height = 0.027 + random() * 0.028;
    for (let leaf = 0; leaf < 5; leaf++) {
      const t = leaf / 4;
      const a = angle + leaf * 2.399963;
      const length = (0.018 + random() * 0.014) * (1 - t * 0.25);
      const width = length * 0.21;
      const rise = 0.35 + t * 0.5;
      const dx = Math.cos(a) * length;
      const dz = Math.sin(a) * length;
      const sideX = -Math.sin(a) * width;
      const sideZ = Math.cos(a) * width;
      const y = height * t;
      const keel = width * 0.45;
      const start = positions.length / 3;
      const vertices: [number, number, number][] = [
        [x, y, z],
        [x + dx * 0.5 + sideX, y + length * rise * 0.45, z + dz * 0.5 + sideZ],
        [x + dx * 0.5, y + length * rise * 0.45 + keel, z + dz * 0.5],
        [x + dx * 0.5 - sideX, y + length * rise * 0.45, z + dz * 0.5 - sideZ],
        [x + dx, y + length * rise, z + dz],
        [x + dx * 0.5, y + length * rise * 0.45 - 0.0005, z + dz * 0.5],
      ];
      color.copy(olive).lerp(fresh, t * 0.4 + random() * 0.3);
      for (const vertex of vertices) {
        positions.push(...vertex);
        colors.push(color.r, color.g, color.b);
        shade.push(t, 1, 0.5 + t * 0.45);
      }
      for (const index of [
        0, 1, 2, 0, 2, 3, 1, 4, 2, 2, 4, 3, 0, 5, 1, 0, 3, 5, 1, 5, 4, 5, 3, 4,
      ]) {
        indices.push(start + index);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("pigment", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("plant", new THREE.Float32BufferAttribute(shade, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export interface FloorMossSystem {
  group: THREE.BundleGroup;
  carpet: THREE.Mesh;
  tufts: number;
  dispose: () => void;
}

export function createFloorMoss(groundHeight: GroundHeightFn): FloorMossSystem {
  const group = new THREE.BundleGroup();
  group.name = "Forest floor moss";

  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.96 });
  const broad = rockNoise(positionWorld.mul(2).add(19));
  const grain = mossGrain(positionWorld.mul(65));
  material.colorNode = mix(
    new THREE.Color("#1e2e08"),
    new THREE.Color("#405516"),
    broad,
  ).mul(grain.w.mul(0.35).add(0.72));
  material.normalNode = cameraViewMatrix
    .mul(vec4(normalWorldGeometry.add(grain.xyz.mul(0.3)).normalize(), 0))
    .xyz.normalize();

  const carpet = new THREE.Mesh(createCarpetGeometry(groundHeight), material);
  carpet.name = "Raised floor moss cushions";
  carpet.castShadow = carpet.receiveShadow = true;
  group.add(carpet);

  const shootsMaterial = new THREE.MeshStandardNodeMaterial({ roughness: 0.93 });
  shootsMaterial.colorNode = attribute("pigment", "vec3");
  shootsMaterial.aoNode = attribute("plant", "vec3").z;

  const random = randomSeed(5092026);
  const sites: Array<Array<{ x: number; z: number; height: number }>> = [
    [],
    [],
    [],
  ];
  for (let z = -7.2; z <= 7.2; z += 0.115) {
    for (let x = -7.2; x <= 7.2; x += 0.115) {
      const px = x + (random() - 0.5) * 0.095;
      const pz = z + (random() - 0.5) * 0.095;
      const colony = floorColonyAt(px, pz);
      const edge = 1 - smoothstep(6, 8, Math.hypot(px, pz));
      if (colony.coverage < 0.1 || random() > Math.sqrt(colony.coverage) * edge * 0.9) {
        continue;
      }
      sites[Math.floor(random() * sites.length)].push({
        x: px,
        z: pz,
        height: colony.height,
      });
    }
  }

  const meshes: THREE.InstancedMesh[] = [];
  const transform = new THREE.Object3D();
  const tint = new THREE.Color();
  for (let variant = 0; variant < sites.length; variant++) {
    const items = sites[variant];
    const geometry = createFloorTuftGeometry(5059 + variant * 73);
    const mesh = new THREE.InstancedMesh(geometry, shootsMaterial, items.length);
    mesh.name = `Floor moss shoots ${variant + 1}`;
    for (const [i, site] of items.entries()) {
      transform.position.set(
        site.x,
        groundHeight(site.x, site.z) + site.height - 0.006,
        site.z,
      );
      transform.rotation.set(
        (random() - 0.5) * 0.22,
        random() * Math.PI * 2,
        (random() - 0.5) * 0.22,
      );
      transform.scale.setScalar(0.8 + random() * 0.5);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
      const value = 0.7 + random() * 0.3;
      mesh.setColorAt(i, tint.setRGB(value * 0.95, value, value * 0.85));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
    meshes.push(mesh);
  }

  return {
    group,
    carpet,
    tufts: meshes.reduce((sum, mesh) => sum + mesh.count, 0),
    dispose() {
      carpet.geometry.dispose();
      material.dispose();
      shootsMaterial.dispose();
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
    },
  };
}
