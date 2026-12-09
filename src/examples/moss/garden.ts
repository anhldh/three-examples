import * as THREE from "three/webgpu";
import { createTuftGeometry, type TuftGeometryUserData } from "./botany";
import {
  colonyAt,
  createStoneGeometry,
  STONE_CENTER,
  STONE_SCALE,
  surfaceNormal,
  surfacePoint,
} from "./stone";
import { noise, randomSeed } from "./random";
import { createSporophyteGeometry } from "./sporophytes";
import {
  distanceToRockSurface,
  groundedRockHeight,
  keepOutsideRocks,
  ROCK_LAYOUT,
  updateRockPose,
  type RockLayout,
} from "./floatingRocks";
import { createRockReaction, type RockReaction } from "./rockReaction";
import { groundHeight } from "./woodland";
import { floorColonyAt } from "./floorMoss";
import type { MossMaterials } from "./materials";

const UP = new THREE.Vector3(0, 1, 0);

export interface FloatingRock {
  pivot: THREE.Group;
  bundle: THREE.BundleGroup;
  layout: RockLayout;
  stone: THREE.Mesh;
  bed: THREE.Mesh;
  reaction: RockReaction;
}

export interface GardenStats {
  rocks: number;
  shoots: number;
  leaves: number;
  triangles: number;
  tufts: number;
  sporophytes: number;
}

export interface GardenSystem {
  group: THREE.Group;
  rocks: FloatingRock[];
  stones: THREE.Mesh[];
  beds: THREE.Mesh[];
  tufts: THREE.InstancedMesh[];
  capsules: THREE.InstancedMesh[];
  stats: GardenStats;
  focusSurfaces: THREE.Object3D[];
  update: (time: number) => void;
  nudge: (
    surface: THREE.Object3D,
    point: THREE.Vector3,
    direction: THREE.Vector3,
    time: number,
  ) => boolean;
  keepCameraOutside: (position: THREE.Vector3) => boolean;
  distanceToSurface: (position: THREE.Vector3) => number;
  setSporophytes: (value: boolean) => void;
  setDensity: (value: number) => void;
  dispose: () => void;
}

export async function createGarden(
  materials: MossMaterials,
  progress: (message: string) => void,
  isCancelled?: () => boolean,
): Promise<GardenSystem | null> {
  const group = new THREE.Group();
  group.name = "A floating moss garden and three companion stones";
  const stoneGeometry = createStoneGeometry();
  const bedGeometry = createStoneGeometry(true);
  const variants = 7;
  const tuftGeometries: THREE.BufferGeometry[] = [];
  const capsuleGeometries: THREE.BufferGeometry[] = [];

  for (let i = 0; i < variants; i++) {
    if (isCancelled?.()) {
      stoneGeometry.dispose();
      bedGeometry.dispose();
      tuftGeometries.forEach((g) => g.dispose());
      return null;
    }
    progress(`Growing leaf geometry ${i + 1} / ${variants}…`);
    await new Promise((resolve) => setTimeout(resolve, 0));
    tuftGeometries.push(createTuftGeometry(600 + i * 73));
  }
  if (isCancelled?.()) {
    stoneGeometry.dispose();
    bedGeometry.dispose();
    tuftGeometries.forEach((g) => g.dispose());
    return null;
  }

  for (let i = 0; i < 3; i++) {
    capsuleGeometries.push(createSporophyteGeometry(100 + i * 37));
  }

  const geometries: THREE.BufferGeometry[] = [
    stoneGeometry,
    bedGeometry,
    ...tuftGeometries,
    ...capsuleGeometries,
  ];
  const rocks: FloatingRock[] = [];
  const tufts: THREE.InstancedMesh[] = [];
  const capsules: THREE.InstancedMesh[] = [];
  const beds: THREE.Mesh[] = [];
  const stones: THREE.Mesh[] = [];
  const stats: GardenStats = {
    rocks: ROCK_LAYOUT.length,
    shoots: 0,
    leaves: 0,
    triangles: 0,
    tufts: 0,
    sporophytes: 0,
  };

  const direction = new THREE.Vector3();
  const object = new THREE.Object3D();
  const orientation = new THREE.Quaternion();
  const spin = new THREE.Quaternion();
  const tint = new THREE.Color();

  for (const [rockIndex, placement] of ROCK_LAYOUT.entries()) {
    const layout: RockLayout = {
      ...placement,
      center: [...placement.center],
      rotation: [...placement.rotation],
    };
    const pivot = new THREE.Group();
    pivot.name = `Floating rock ${rockIndex + 1}`;
    const bundle = new THREE.BundleGroup();
    bundle.scale.setScalar(layout.scale);
    bundle.position.copy(STONE_CENTER).multiplyScalar(-layout.scale);
    pivot.add(bundle);
    group.add(pivot);

    const width = layout.width ?? 1;
    const rockGeometry =
      width !== 1 ? createStoneGeometry(false, 288, 192, width) : stoneGeometry;
    const cushionGeometry =
      width !== 1 ? createStoneGeometry(true, 288, 192, width) : bedGeometry;
    layout.groundY = groundedRockHeight(
      rockGeometry,
      layout,
      (x, z) => groundHeight(x, z) + floorColonyAt(x, z).height - 0.004,
    );
    if (width !== 1) geometries.push(rockGeometry, cushionGeometry);

    const stone = new THREE.Mesh(rockGeometry, materials.floatingStone);
    stone.name = "Weathered floating stone";
    const bed = new THREE.Mesh(cushionGeometry, materials.substrate);
    bed.name = "Moss cushion substrate";
    bed.userData.isMossBed = true;
    stone.castShadow =
      stone.receiveShadow =
      bed.castShadow =
      bed.receiveShadow =
        true;
    bundle.add(stone, bed);
    stones.push(stone);
    beds.push(bed);

    const rock: FloatingRock = {
      pivot,
      bundle,
      layout,
      stone,
      bed,
      reaction: createRockReaction(layout.scale),
    };
    rocks.push(rock);
    updateRockPose(pivot, layout, 0);

    const random = randomSeed(20261105 + rockIndex * 971);
    const buckets: Array<
      Array<{ matrix: THREE.Matrix4; shade: number; hue: number }>
    > = Array.from({ length: variants }, () => []);
    const candidateCount = Math.round(42000 * layout.scale ** 2 * width);
    for (let i = 0; i < candidateCount; i++) {
      const y = 1 - (2 * (i + 0.5)) / candidateCount;
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.399963229728653 + (random() - 0.5) * 0.008;
      direction.set(Math.cos(a) * r, y, Math.sin(a) * r);
      if (y < -0.12) continue;
      const colony = colonyAt(direction);
      if (colony.coverage < 0.1 || random() > colony.coverage) continue;
      const jacobian =
        Math.sqrt(
          (direction.x / (STONE_SCALE.x * width)) ** 2 +
            (y / STONE_SCALE.y) ** 2 +
            (direction.z / STONE_SCALE.z) ** 2,
        ) * STONE_SCALE.y;
      if (random() > jacobian) continue;

      const point = surfacePoint(direction, true, undefined, width);
      const normal = surfaceNormal(direction, true, width);
      normal.lerp(UP, 0.23).normalize();
      orientation.setFromUnitVectors(UP, normal);
      spin.setFromAxisAngle(UP, random() * Math.PI * 2);
      object.quaternion.copy(orientation).multiply(spin);
      object.scale.setScalar((0.72 + random() * 0.6) / layout.scale);
      object.position
        .copy(point)
        .addScaledVector(normal, -0.009 / layout.scale);
      object.updateMatrix();
      const shade =
        0.78 + noise(point.x * 4 + 4, point.y * 4, point.z * 4) * 0.42;
      const hue = noise(point.x * 2.3, point.y * 2.3 + 8, point.z * 2.3);
      buckets[Math.floor(random() * variants)].push({
        matrix: object.matrix.clone(),
        shade,
        hue,
      });
    }

    for (let i = 0; i < variants; i++) {
      const geometry = tuftGeometries[i];
      const items = buckets[i];
      for (let j = items.length - 1; j > 0; j--) {
        const k = Math.floor(random() * (j + 1));
        [items[j], items[k]] = [items[k], items[j]];
      }
      const mesh = new THREE.InstancedMesh(
        geometry,
        materials.moss,
        items.length,
      );
      items.forEach((item, j) => {
        mesh.setMatrixAt(j, item.matrix);
        const { shade, hue } = item;
        mesh.setColorAt(
          j,
          tint.setRGB(
            shade * (0.78 + hue * 0.45),
            shade,
            shade * (0.8 + hue * 0.3),
          ),
        );
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = `Rock ${rockIndex + 1} moss ${i + 1}`;
      mesh.userData.capacity = items.length;
      mesh.computeBoundingSphere();
      tufts.push(mesh);
      bundle.add(mesh);
      const data = geometry.userData as TuftGeometryUserData;
      stats.tufts += items.length;
      stats.shoots += items.length * data.shoots;
      stats.leaves += items.length * data.leaves;
      stats.triangles += items.length * data.triangles;
    }

    for (let i = 0; i < 3; i++) {
      const items = buckets[i].filter((_, index) => index % 49 === 0);
      const mesh = new THREE.InstancedMesh(
        capsuleGeometries[i],
        materials.sporophyte,
        items.length,
      );
      items.forEach((item, j) => mesh.setMatrixAt(j, item.matrix));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = "Spore capsules";
      bundle.add(mesh);
      capsules.push(mesh);
      stats.sporophytes += items.length;
    }
  }

  let density = 1;
  let showSporophytes = false;
  let poseTime = 0;
  const invalidate = () => {
    for (const rock of rocks) rock.bundle.needsUpdate = true;
  };
  group.updateMatrixWorld(true);

  return {
    group,
    rocks,
    stones,
    beds,
    tufts,
    capsules,
    stats,
    focusSurfaces: [...beds, ...stones],
    update(time) {
      if (time === poseTime) return;
      for (const rock of rocks) {
        updateRockPose(rock.pivot, rock.layout, time);
        rock.reaction.apply(rock.pivot, time);
      }
      invalidate();
      group.updateMatrixWorld(true);
      poseTime = time;
    },
    nudge(surface, point, direction, time) {
      const rock = rocks.find((r) => r.stone === surface || r.bed === surface);
      if (!rock) return false;
      rock.reaction.kick(point, direction, rock.pivot.position, time);
      poseTime = NaN;
      return true;
    },
    keepCameraOutside(position) {
      return keepOutsideRocks(position, rocks);
    },
    distanceToSurface(position) {
      return distanceToRockSurface(position, rocks);
    },
    setSporophytes(value) {
      showSporophytes = value;
      for (const mesh of capsules) mesh.visible = value && density > 0;
      invalidate();
    },
    setDensity(value) {
      density = value;
      for (const mesh of tufts) {
        mesh.count = Math.round((mesh.userData.capacity as number) * value);
      }
      for (const bed of beds) bed.visible = value > 0;
      for (const mesh of capsules) mesh.visible = showSporophytes && value > 0;
      invalidate();
    },
    dispose() {
      for (const mesh of [...tufts, ...capsules]) mesh.dispose();
      for (const geometry of geometries) geometry.dispose();
    },
  };
}
