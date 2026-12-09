import { Box3, Matrix4, Vector3 } from "three/webgpu";
import type * as THREE from "three/webgpu";

export interface FocusRange {
  near: number;
  far: number;
}

export interface FocusVolume {
  bounds: Box3;
  corners: Vector3[];
  range: FocusRange;
  update: (camera: THREE.PerspectiveCamera) => FocusRange;
}

export function createFocusVolume(subject: THREE.Object3D): FocusVolume {
  subject.updateWorldMatrix(true, true);
  const roots = (subject as THREE.Mesh).isMesh ? [subject] : subject.children;
  const entries: Array<{
    root: THREE.Object3D;
    point: Vector3;
    world: Vector3;
  }> = [];
  const corners: Vector3[] = [];
  const bounds = new Box3();
  const matrix = new Matrix4();
  const box = new Box3();

  for (const root of roots) {
    const inverse = root.matrixWorld.clone().invert();
    const local = new Box3();
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const instanced = object as THREE.InstancedMesh;
      if (instanced.isInstancedMesh) {
        if (!instanced.boundingBox) instanced.computeBoundingBox();
        if (instanced.boundingBox) box.copy(instanced.boundingBox);
      } else {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) box.copy(mesh.geometry.boundingBox);
      }
      matrix.multiplyMatrices(inverse, object.matrixWorld);
      local.union(box.applyMatrix4(matrix));
    });
    if (local.isEmpty()) continue;
    local.expandByScalar(0.025);
    for (let i = 0; i < 8; i++) {
      const point = new Vector3(
        i & 1 ? local.max.x : local.min.x,
        i & 2 ? local.max.y : local.min.y,
        i & 4 ? local.max.z : local.min.z,
      );
      const world = new Vector3();
      entries.push({ root, point, world });
      corners.push(world);
    }
  }

  const view = new Vector3();
  const range: FocusRange = { near: 0, far: 0 };

  return {
    bounds,
    corners,
    range,
    update(camera) {
      camera.updateMatrixWorld();
      subject.updateWorldMatrix(true, true);
      bounds.makeEmpty();
      let near = Infinity;
      let far = -Infinity;
      for (const { root, point, world } of entries) {
        world.copy(point).applyMatrix4(root.matrixWorld);
        bounds.expandByPoint(world);
        view.copy(world).applyMatrix4(camera.matrixWorldInverse);
        near = Math.min(near, -view.z);
        far = Math.max(far, -view.z);
      }
      range.near = Math.max(camera.near, near);
      range.far = Math.max(range.near, far);
      return range;
    },
  };
}
