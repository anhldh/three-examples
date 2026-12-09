import {
  Color,
  Group,
  InstancedMesh,
  Matrix3,
  MeshStandardNodeMaterial,
  Object3D,
  Quaternion,
  Vector3,
} from "three/webgpu";
import type * as THREE from "three/webgpu";
import { attribute } from "three/tsl";
import { createFloorTuftGeometry, type GroundHeightFn } from "./floorMoss";
import { randomSeed, smoothstep } from "./random";

export interface OutcropSurface {
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
}

export interface OutcropMossSystem {
  group: Group;
  tufts: number;
  coveredRocks: number;
  dispose: () => void;
}

export function createOutcropMoss(
  surfaces: readonly OutcropSurface[],
  groundHeight: GroundHeightFn,
): OutcropMossSystem {
  const group = new Group();
  group.name = "Ground rock moss shoots";

  const random = randomSeed(505117);
  const buckets: Array<Array<{ matrix: THREE.Matrix4; shade: number }>> = [
    [],
    [],
    [],
  ];
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const ab = new Vector3();
  const ac = new Vector3();
  const point = new Vector3();
  const normal = new Vector3();
  const na = new Vector3();
  const nb = new Vector3();
  const nc = new Vector3();
  const up = new Vector3(0, 1, 0);
  const normalMatrix = new Matrix3();
  const transform = new Object3D();
  const spin = new Quaternion();

  let coveredRocks = 0;
  for (const { geometry, matrix } of surfaces) {
    const p = geometry.attributes.position;
    const n = geometry.attributes.normal;
    const coverage = geometry.attributes.coverage;
    if (!geometry.index) continue;
    const indices = geometry.index.array;
    normalMatrix.getNormalMatrix(matrix);
    let count = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const ia = indices[i];
      const ib = indices[i + 1];
      const ic = indices[i + 2];
      a.fromBufferAttribute(p, ia).applyMatrix4(matrix);
      b.fromBufferAttribute(p, ib).applyMatrix4(matrix);
      c.fromBufferAttribute(p, ic).applyMatrix4(matrix);
      const area = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() * 0.5;
      const expected = area * 180;
      const samples =
        Math.floor(expected) + (random() < expected % 1 ? 1 : 0);
      if (!samples) continue;
      na.fromBufferAttribute(n, ia).applyNormalMatrix(normalMatrix);
      nb.fromBufferAttribute(n, ib).applyNormalMatrix(normalMatrix);
      nc.fromBufferAttribute(n, ic).applyNormalMatrix(normalMatrix);
      for (let j = 0; j < samples; j++) {
        const r = Math.sqrt(random());
        const u = 1 - r;
        const v = r * random();
        const w = r - v;
        const cover =
          coverage.getX(ia) * u +
          coverage.getX(ib) * v +
          coverage.getX(ic) * w;
        normal
          .copy(na)
          .multiplyScalar(u)
          .addScaledVector(nb, v)
          .addScaledVector(nc, w)
          .normalize();
        if (
          random() >
          smoothstep(0.17, 0.65, cover) * smoothstep(0.05, 0.45, normal.y)
        ) {
          continue;
        }
        point
          .copy(a)
          .multiplyScalar(u)
          .addScaledVector(b, v)
          .addScaledVector(c, w);
        if (point.y < groundHeight(point.x, point.z) + 0.008) continue;
        transform.position.copy(point).addScaledVector(normal, -0.004);
        transform.quaternion.setFromUnitVectors(up, normal);
        spin.setFromAxisAngle(up, random() * Math.PI * 2);
        transform.quaternion.multiply(spin);
        transform.scale.setScalar(0.78 + random() * 0.36);
        transform.updateMatrix();
        buckets[Math.floor(random() * buckets.length)].push({
          matrix: transform.matrix.clone(),
          shade: 0.78 + random() * 0.22,
        });
        count++;
      }
    }
    if (count) coveredRocks++;
  }

  const material = new MeshStandardNodeMaterial({ roughness: 0.94 });
  material.colorNode = attribute("pigment", "vec3");
  material.aoNode = attribute("plant", "vec3").z;

  const tint = new Color();
  const meshes: InstancedMesh[] = [];
  for (let i = 0; i < buckets.length; i++) {
    const geometry = createFloorTuftGeometry(7181 + i * 79);
    const items = buckets[i];
    const mesh = new InstancedMesh(geometry, material, items.length);
    mesh.name = `Ground rock moss shoots ${i + 1}`;
    items.forEach((item, j) => {
      mesh.setMatrixAt(j, item.matrix);
      mesh.setColorAt(
        j,
        tint.setRGB(item.shade * 0.95, item.shade, item.shade * 0.85),
      );
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
    meshes.push(mesh);
  }

  return {
    group,
    tufts: buckets.reduce((sum, items) => sum + items.length, 0),
    coveredRocks,
    dispose() {
      for (const mesh of meshes) {
        mesh.dispose();
        mesh.geometry.dispose();
      }
      material.dispose();
    },
  };
}
