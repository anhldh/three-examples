import * as THREE from "three/webgpu";
import {
  attribute,
  cameraViewMatrix,
  mix,
  normalWorldGeometry,
  positionWorld,
  uv,
  vec3,
  vec4,
} from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { fbm, noise, randomSeed, smoothstep } from "./random";
import { reliefNormal, rockGrain, rockNoise } from "./geology";
import { createStoneGeometry, STONE_CENTER } from "./stone";
import { createOutcrops } from "./outcrops";
import { createFloorMoss, type FloorMossSystem } from "./floorMoss";

export function groundHeight(x: number, z: number): number {
  const radius = Math.hypot(x, z);
  const hollow = Math.exp(
    -Math.pow((x - 5 - Math.sin(z * 0.07) * 3) / 4.5, 2),
  );
  return (
    -0.31 +
    (fbm(x * 0.28 + 13, 0, z * 0.28) - 0.44) * 1.4 * smoothstep(2.2, 7, radius) +
    (1.8 + fbm(x * 0.07 + 31, 0, z * 0.07) * 5 - hollow * 2.8) *
      smoothstep(7, 40, radius) +
    (noise(x * 11, 3, z * 11) - 0.5) * 0.025
  );
}

export function createTerrainGeometry(
  size = 80,
  divisions = 160,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const remap = (t: number) => Math.sign(t) * Math.pow(Math.abs(t), 2.4) * size;
  for (let j = 0; j <= divisions; j++) {
    for (let i = 0; i <= divisions; i++) {
      const x = remap((i / divisions) * 2 - 1);
      const z = remap((j / divisions) * 2 - 1);
      positions.push(x, groundHeight(x, z), z);
    }
  }
  for (let j = 0; j < divisions; j++) {
    for (let i = 0; i < divisions; i++) {
      const a = j * (divisions + 1) + i;
      const b = a + 1;
      const c = a + divisions + 1;
      const d = c + 1;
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
  return geometry;
}

function createLeafGeometry(seed = 0): THREE.BufferGeometry {
  const random = randomSeed(seed);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const segments = 8;
  const width = 0.14 + random() * 0.05;
  for (let side = 0; side < 2; side++) {
    for (let j = 0; j <= segments; j++) {
      const t = j / segments;
      const shape =
        Math.pow(Math.sin(Math.PI * t), 0.8) * (0.9 + random() * 0.1);
      for (let k = -1; k <= 1; k++) {
        positions.push(
          k * width * Math.max(0.003, shape),
          Math.sin(Math.PI * t) * (0.045 + (1 - Math.abs(k)) * 0.038) +
            Math.pow(t, 3) * 0.08 +
            (side ? -0.001 : 0.001),
          t,
        );
        uvs.push((k + 1) * 0.5, t);
      }
    }
  }
  const layer = (segments + 1) * 3;
  for (let side = 0; side < 2; side++) {
    for (let j = 0; j < segments; j++) {
      for (let k = 0; k < 2; k++) {
        const a = side * layer + j * 3 + k;
        const b = a + 1;
        const c = a + 3;
        if (side === 0) indices.push(a, c, b, b, c, c + 1);
        else indices.push(a, b, c, b, c + 1, c);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createSprayGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const random = randomSeed(551);
  for (let j = 0; j < 14; j++) {
    for (const side of [-1, 1]) {
      const t = j / 14;
      const leaf = createLeafGeometry(j + 40);
      const length = (0.4 - t * 0.24) * (0.8 + random() * 0.2);
      leaf.scale(length, length, length);
      leaf.rotateY(side * (1.15 - t * 0.35));
      leaf.translate(side * 0.008, Math.sin(t * Math.PI) * 0.18, t * 1.1);
      parts.push(leaf);
    }
  }
  const result = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  result.computeBoundingSphere();
  return result;
}

function createCrownGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const random = randomSeed(1298);
  const matrix = new THREE.Matrix4();
  const transform = new THREE.Object3D();
  const point = new THREE.Vector3();
  const dark = new THREE.Color("#20371c");
  const light = new THREE.Color("#687d37");
  const color = new THREE.Color();

  const bladeVerts: ReadonlyArray<[number, number, number]> = [
    [0, 0, 0],
    [-1, 0.08, 0.42],
    [0, 0.18, 0.43],
    [1, 0.08, 0.42],
    [0, 0.02, 1],
    [0, 0.16, 0.43],
  ];
  const bladeIndices = [
    0, 2, 1, 0, 3, 2, 1, 2, 4, 2, 3, 4, 0, 1, 5, 0, 5, 3, 1, 4, 5, 5, 4, 3,
  ];

  for (let i = 0; i < 240; i++) {
    const branch = Math.floor(i / 20);
    const t = (i % 20) / 20;
    const a = branch * 2.399963;
    const r = 0.18 + t * 0.9;
    transform.position.set(
      Math.cos(a) * r + (random() - 0.5) * 0.25,
      Math.sin(branch * 8.3) * 0.32 +
        Math.sin(t * Math.PI) * 0.18 +
        (random() - 0.5) * 0.22,
      Math.sin(a) * r + (random() - 0.5) * 0.25,
    );
    transform.rotation.set(
      (random() - 0.5) * 1.4,
      a + (i % 2 ? -1 : 1) * 0.8,
      (random() - 0.5) * 1.2,
    );
    const length = 0.2 + random() * 0.18;
    transform.scale.set(length * (0.25 + random() * 0.16), length, length);
    transform.updateMatrix();
    matrix.copy(transform.matrix);
    color.copy(dark).lerp(light, random() ** 0.65);
    const offset = positions.length / 3;
    for (const [vx, vy, vz] of bladeVerts) {
      point.set(vx, vy, vz).applyMatrix4(matrix);
      positions.push(point.x, point.y, point.z);
      colors.push(color.r, color.g, color.b);
    }
    for (const index of bladeIndices) indices.push(offset + index);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute(
    "forestTint",
    new THREE.Float32BufferAttribute(colors, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export interface WoodlandSystem {
  group: THREE.Group;
  ground: THREE.Mesh;
  floorMoss: FloorMossSystem;
  focusSurfaces: THREE.Object3D[];
  stats: {
    trees: number;
    fallenLeaves: number;
    crowns: number;
    shrubs: number;
    fronds: number;
    pebbles: number;
    rocks: number;
    smallRocks: number;
    floorMossTufts: number;
    outcropMossTufts: number;
    outcropMossRocks: number;
  };
  dispose: () => void;
}

export function createWoodland(stoneMaterial: THREE.Material): WoodlandSystem {
  const group = new THREE.Group();
  group.name = "Procedural woodland";
  const staticPlants = new THREE.BundleGroup();
  staticPlants.name = "Static woodland geometry";
  group.add(staticPlants);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const instances: THREE.InstancedMesh[] = [];
  const keepGeometry = <T extends THREE.BufferGeometry>(geometry: T): T => {
    geometries.push(geometry);
    return geometry;
  };
  const keepMaterial = <T extends THREE.Material>(material: T): T => {
    materials.push(material);
    return material;
  };
  const random = randomSeed(2026110502);
  const transform = new THREE.Object3D();
  const makeInstances = (
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    count: number,
  ) => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = name;
    instances.push(mesh);
    staticPlants.add(mesh);
    return mesh;
  };
  const finish = (mesh: THREE.InstancedMesh) => {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  };

  const terrainMaterial = keepMaterial(
    new THREE.MeshStandardNodeMaterial({ roughness: 1 }),
  );
  const broad = rockNoise(positionWorld.mul(0.75).add(13));
  const loam = rockGrain(positionWorld.mul(36));
  const fine = rockGrain(positionWorld.mul(210));
  const groundMoss = rockNoise(positionWorld.mul(0.85).add(47)).smoothstep(
    0.34,
    0.64,
  );
  const earth = mix(
    new THREE.Color("#30332a"),
    new THREE.Color("#655e49"),
    broad,
  );
  const canopyShade = rockNoise(positionWorld.mul(0.38).add(92))
    .smoothstep(0.47, 0.68)
    .mul(0.7)
    .add(0.22);
  const shadeWeight = positionWorld.xz.length().smoothstep(3, 12);
  terrainMaterial.colorNode = mix(
    earth,
    new THREE.Color("#475b27"),
    groundMoss.mul(0.85),
  )
    .mul(loam.w.mul(0.3).add(0.75))
    .mul(mix(1, canopyShade, shadeWeight));

  const groundGradient = loam.xyz.mul(0.2).add(fine.xyz.mul(0.07));
  const tangent = groundGradient.sub(
    normalWorldGeometry.mul(groundGradient.dot(normalWorldGeometry)),
  );
  const groundNormal = normalWorldGeometry.sub(tangent).normalize();
  terrainMaterial.normalNode = cameraViewMatrix
    .mul(vec4(groundNormal, 0))
    .xyz.normalize();

  const ground = new THREE.Mesh(
    keepGeometry(createTerrainGeometry()),
    terrainMaterial,
  );
  ground.name = "Forest soil";
  ground.receiveShadow = true;
  staticPlants.add(ground);

  const outcrops = createOutcrops(stoneMaterial, groundHeight);
  group.add(outcrops.group);
  const floorMoss = createFloorMoss(groundHeight);
  group.add(floorMoss.group);

  const pebbleGeometry = keepGeometry(createStoneGeometry(false, 36, 24));
  pebbleGeometry.translate(-STONE_CENTER.x, -STONE_CENTER.y, -STONE_CENTER.z);
  const pebbles = makeInstances(
    "Weathered pebbles",
    pebbleGeometry,
    stoneMaterial,
    650,
  );
  const pebbleTint = new THREE.Color();
  for (let i = 0; i < pebbles.count; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 2.2 + Math.pow(random(), 0.7) * 19;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const size = 0.018 + Math.pow(random(), 3) * 0.2;
    transform.position.set(x, groundHeight(x, z) + size * 0.12, z);
    transform.rotation.set(
      (random() - 0.5) * 0.25,
      random() * 6.28,
      (random() - 0.5) * 0.25,
    );
    transform.scale.set(size, size * (0.7 + random() * 0.4), size);
    transform.updateMatrix();
    pebbles.setMatrixAt(i, transform.matrix);
    const shade = 0.45 + random() * 0.4;
    pebbles.setColorAt(i, pebbleTint.setRGB(shade, shade, shade * 0.94));
  }
  pebbles.castShadow = pebbles.receiveShadow = true;
  finish(pebbles);

  const litterMaterial = keepMaterial(
    new THREE.MeshStandardNodeMaterial({ roughness: 0.96 }),
  );
  const litter = makeInstances(
    "Fallen leaves",
    keepGeometry(createLeafGeometry(41)),
    litterMaterial,
    1500,
  );
  const litterColors = [
    "#4d3821",
    "#665130",
    "#393825",
    "#816340",
    "#453022",
  ].map((c) => new THREE.Color(c));
  for (let i = 0; i < litter.count; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 1.8 + Math.pow(random(), 0.7) * 24;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const size = 0.16 + random() * 0.46;
    transform.position.set(x, groundHeight(x, z) + 0.012, z);
    transform.rotation.set(
      (random() - 0.5) * 0.16,
      random() * 6.28,
      (random() - 0.5) * 0.2,
    );
    transform.scale.set(size, size * (0.5 + random()), size);
    transform.updateMatrix();
    litter.setMatrixAt(i, transform.matrix);
    litter.setColorAt(
      i,
      litterColors[Math.floor(random() * litterColors.length)],
    );
  }
  litter.receiveShadow = true;
  finish(litter);

  const barkMaterial = keepMaterial(
    new THREE.MeshStandardNodeMaterial({ roughness: 0.96 }),
  );
  const bark = rockNoise(positionWorld.mul(vec3(8, 0.18, 8)));
  const barkGrain = rockNoise(positionWorld.mul(vec3(42, 2, 42)));
  barkMaterial.colorNode = mix(
    new THREE.Color("#24271f"),
    new THREE.Color("#55503e"),
    bark,
  ).mul(barkGrain.mul(0.3).add(0.75));
  const barkNormal = reliefNormal(
    positionWorld,
    normalWorldGeometry,
    bark.mul(0.025).add(barkGrain.mul(0.005)),
  );
  barkMaterial.normalNode = cameraViewMatrix
    .mul(vec4(barkNormal, 0))
    .xyz.normalize();

  const cylinder = keepGeometry(new THREE.CylinderGeometry(0.48, 1, 1, 9, 8));
  cylinder.translate(0, 0.5, 0);
  const trunkPositions = cylinder.attributes.position;
  for (let i = 0; i < trunkPositions.count; i++) {
    const x = trunkPositions.getX(i);
    const y = trunkPositions.getY(i);
    const z = trunkPositions.getZ(i);
    const radius = 1 + (noise(x * 5, y * 8, z * 5) - 0.5) * 0.18;
    trunkPositions.setXYZ(i, x * radius + y * y * 0.16, y, z * radius);
  }
  cylinder.computeVertexNormals();

  const trunks = makeInstances("Tree trunks", cylinder, barkMaterial, 88);
  const branches = makeInstances(
    "Branches",
    cylinder,
    barkMaterial,
    trunks.count * 12,
  );
  const trees: Array<{
    x: number;
    y: number;
    z: number;
    height: number;
    width: number;
  }> = [];
  const up = new THREE.Vector3(0, 1, 0);
  const direction = new THREE.Vector3();
  const trunkMatrix = new THREE.Matrix4();
  const branchBase = new THREE.Vector3();
  for (let i = 0; i < trunks.count; i++) {
    const angle = i * 2.399963 + random() * 0.5;
    const radius = 17 + Math.pow(random(), 0.7) * 57;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const width = 0.65 + random() * 1.3;
    const height = 38 + random() * 43;
    const y = groundHeight(x, z);
    transform.position.set(x, y, z);
    transform.rotation.set(
      (random() - 0.5) * 0.13,
      random() * 6.28,
      (random() - 0.5) * 0.13,
    );
    transform.scale.set(width, height, width);
    transform.updateMatrix();
    trunks.setMatrixAt(i, transform.matrix);
    trunkMatrix.copy(transform.matrix);
    trees.push({ x, y, z, height, width });

    for (let j = 0; j < 12; j++) {
      const bAngle = random() * Math.PI * 2;
      const t = (3 + j * 2.4 + random() * 2) / height;
      branchBase.set(0.16 * t * t, t, 0).applyMatrix4(trunkMatrix);
      transform.position.copy(branchBase);
      direction
        .set(Math.cos(bAngle), 0.4 + random() * 0.5, Math.sin(bAngle))
        .normalize();
      transform.quaternion.setFromUnitVectors(up, direction);
      const thickness = width * (0.06 + random() * 0.14);
      transform.scale.set(thickness, 5 + random() * 10, thickness);
      transform.updateMatrix();
      branches.setMatrixAt(i * 12 + j, transform.matrix);
    }
  }
  finish(trunks);
  finish(branches);

  const crownMaterial = keepMaterial(
    new THREE.MeshStandardNodeMaterial({ roughness: 1 }),
  );
  const crownNoise = rockNoise(positionWorld.mul(0.22).add(9));
  const crownColor = attribute("forestTint", "vec3").mul(
    crownNoise.mul(0.68).add(0.26),
  );
  crownMaterial.colorNode = crownColor;
  crownMaterial.emissiveNode = crownColor.mul(0.06);

  const crownGeometry = keepGeometry(createCrownGeometry());
  const foliage = makeInstances(
    "Low-poly canopy",
    crownGeometry,
    crownMaterial,
    trunks.count * 6,
  );
  const tint = new THREE.Color();
  for (let i = 0; i < foliage.count; i++) {
    const tree = trees[Math.floor(i / 6)];
    const angle = random() * Math.PI * 2;
    const radius = 3 + random() * 8;
    transform.position.set(
      tree.x + Math.cos(angle) * radius,
      tree.y + 11 + (i % 6) * 5 + random() * 4,
      tree.z + Math.sin(angle) * radius,
    );
    transform.rotation.set(
      (random() - 0.5) * 0.4,
      random() * 6.28,
      (random() - 0.5) * 0.4,
    );
    transform.scale.set(4 + random() * 5, 3 + random() * 4, 4 + random() * 5);
    transform.updateMatrix();
    foliage.setMatrixAt(i, transform.matrix);
    foliage.setColorAt(
      i,
      tint.setRGB(
        0.75 + random() * 0.4,
        0.8 + random() * 0.3,
        0.7 + random() * 0.4,
      ),
    );
  }
  finish(foliage);

  const shrubs = makeInstances(
    "Low-poly understory",
    crownGeometry,
    crownMaterial,
    300,
  );
  for (let i = 0; i < shrubs.count; i++) {
    const distant = i >= 180;
    const angle = i * 2.399963;
    const radius = distant
      ? 62 + random() * 15
      : 22 + Math.pow(random(), 0.65) * 40;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const size = distant ? 4 + random() * 4 : 1.2 + random() * 2.4;
    transform.position.set(x, groundHeight(x, z) + size * 0.75, z);
    transform.rotation.set(0, random() * 6.28, 0);
    transform.scale.set(size, size * 1.5, size);
    transform.updateMatrix();
    shrubs.setMatrixAt(i, transform.matrix);
    shrubs.setColorAt(
      i,
      tint.setRGB(
        0.65 + random() * 0.4,
        0.8 + random() * 0.3,
        0.65 + random() * 0.4,
      ),
    );
  }
  finish(shrubs);

  const foliageMaterial = keepMaterial(
    new THREE.MeshStandardNodeMaterial({ roughness: 0.85 }),
  );
  const leafVein = uv().x.sub(0.5).abs().smoothstep(0.012, 0.04).oneMinus();
  const leafMottle = rockNoise(positionWorld.mul(5)).mul(0.35).add(0.8);
  const foliageColor = mix(
    new THREE.Color("#3c5626"),
    new THREE.Color("#718844"),
    leafVein.mul(0.3),
  ).mul(leafMottle);
  foliageMaterial.colorNode = foliageColor;
  foliageMaterial.emissiveNode = foliageColor.mul(0.12);

  const sprayGeometry = keepGeometry(createSprayGeometry());
  const ferns = makeInstances(
    "Understory fronds",
    sprayGeometry,
    foliageMaterial,
    450,
  );
  for (let i = 0; i < ferns.count; i++) {
    const clump = Math.floor(i / 9);
    const angle = clump * 2.39996;
    const radius = 5 + noise(clump, 0, 0) * 21;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    transform.position.set(x, groundHeight(x, z), z);
    transform.rotation.set(-0.15 - random() * 0.6, i * 2.39996, 0);
    transform.scale.setScalar(0.7 + random() * 0.9);
    transform.updateMatrix();
    ferns.setMatrixAt(i, transform.matrix);
  }
  ferns.receiveShadow = true;
  finish(ferns);

  const twigGeometry = keepGeometry(new THREE.CylinderGeometry(0.005, 0.012, 1, 5));
  const twigs = makeInstances("Fallen twigs", twigGeometry, barkMaterial, 280);
  for (let i = 0; i < twigs.count; i++) {
    const angle = random() * 6.28;
    const radius = 2.2 + random() * 15;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    transform.position.set(x, groundHeight(x, z) + 0.018, z);
    transform.rotation.set(Math.PI / 2, 0, random() * 6.28);
    transform.scale.setScalar(0.3 + random() * 1.3);
    transform.updateMatrix();
    twigs.setMatrixAt(i, transform.matrix);
  }
  twigs.receiveShadow = true;
  finish(twigs);

  return {
    group,
    ground,
    floorMoss,
    focusSurfaces: [...outcrops.focusSurfaces, floorMoss.carpet, ground],
    stats: {
      trees: trunks.count,
      fallenLeaves: litter.count,
      crowns: foliage.count,
      shrubs: shrubs.count,
      fronds: ferns.count,
      pebbles: pebbles.count,
      rocks: outcrops.count,
      smallRocks: outcrops.smallRocks,
      floorMossTufts: floorMoss.tufts,
      outcropMossTufts: outcrops.mossTufts,
      outcropMossRocks: outcrops.mossRocks,
    },
    dispose() {
      outcrops.dispose();
      floorMoss.dispose();
      instances.forEach((mesh) => mesh.dispose());
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
    },
  };
}
