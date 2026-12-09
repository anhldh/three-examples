import { Euler, Quaternion, Vector3 } from "three/webgpu";
import type * as THREE from "three/webgpu";
import { STONE_CENTER, STONE_SCALE, surfacePoint } from "./stone";
import { smootherstep } from "./random";

export interface RockLayout {
  center: [number, number, number];
  scale: number;
  rotation: [number, number, number];
  phase: number;
  width?: number;
  groundY?: number;
}

export interface RockBody {
  bundle: THREE.Object3D;
  layout: RockLayout;
}

export const ROCK_LAYOUT: readonly RockLayout[] = [
  {
    center: [0, 2.05, 0],
    scale: 0.7,
    rotation: [0.04, -0.25, -0.06],
    phase: 0,
    width: 0.8,
  },
  {
    center: [-1.9, 3.15, -0.4],
    scale: 0.22,
    rotation: [-0.12, 1.15, 0.12],
    phase: 1.8,
  },
  {
    center: [2.15, 2.45, 0.15],
    scale: 0.25,
    rotation: [0.1, 2.5, -0.12],
    phase: 3.6,
  },
  {
    center: [-1.75, 1.05, 0.4],
    scale: 0.18,
    rotation: [-0.08, -1.3, 0.14],
    phase: 5.2,
  },
];

export function rockLiftProgress(layout: RockLayout, time: number): number {
  return smootherstep(0, 4.8, time - 0.35 - layout.phase * 0.16);
}

export function cameraLiftProgress(time: number): number {
  return smootherstep(0, 6.4, time - 0.45);
}

export function groundedRockHeight(
  geometry: THREE.BufferGeometry,
  layout: RockLayout,
  heightAt: (x: number, z: number) => number,
): number {
  const rotation = new Quaternion().setFromEuler(
    new Euler(...layout.rotation),
  );
  const point = new Vector3();
  const positions = geometry.attributes.position;
  let height = -Infinity;
  for (let i = 0; i < positions.count; i++) {
    point
      .fromBufferAttribute(positions, i)
      .sub(STONE_CENTER)
      .multiplyScalar(layout.scale)
      .applyQuaternion(rotation);
    if (point.y > 0) continue;
    height = Math.max(
      height,
      heightAt(point.x + layout.center[0], point.z + layout.center[2]) -
        point.y,
    );
  }
  return height - 0.012;
}

export function rockPositionAt(
  layout: RockLayout,
  time: number,
  position: Vector3,
): Vector3 {
  const { center, phase } = layout;
  const lift = layout.groundY === undefined ? 1 : rockLiftProgress(layout, time);
  const groundY = layout.groundY ?? center[1];
  return position.set(
    center[0],
    groundY + (center[1] + Math.sin(time * 0.45 + phase) * 0.09 - groundY) * lift,
    center[2],
  );
}

export function updateRockPose(
  pivot: THREE.Object3D,
  layout: RockLayout,
  time: number,
): void {
  const { rotation, phase } = layout;
  const lift = layout.groundY === undefined ? 1 : rockLiftProgress(layout, time);
  rockPositionAt(layout, time, pivot.position);
  pivot.rotation.set(
    rotation[0] + Math.sin(time * 0.27 + phase) * 0.025 * lift,
    rotation[1] + Math.sin(time * 0.19 + phase) * 0.08 * lift,
    rotation[2] + Math.cos(time * 0.31 + phase) * 0.025 * lift,
  );
}

const direction = new Vector3();
const surface = new Vector3();
const localPosition = new Vector3();

export function distanceToRockSurface(
  position: Vector3,
  rocks: readonly RockBody[],
): number {
  let nearest = Infinity;
  for (const rock of rocks) {
    rock.bundle.worldToLocal(localPosition.copy(position));
    direction.copy(localPosition).sub(STONE_CENTER).divide(STONE_SCALE);
    direction.x /= rock.layout.width ?? 1;
    direction.normalize();
    surfacePoint(direction, true, surface, rock.layout.width);
    rock.bundle.localToWorld(surface);
    nearest = Math.min(nearest, Math.max(0, position.distanceTo(surface) - 0.09));
  }
  return nearest;
}

export function keepOutsideRocks(
  position: Vector3,
  rocks: readonly RockBody[],
): boolean {
  let moved = false;
  for (const rock of rocks) {
    rock.bundle.updateWorldMatrix(true, false);
    const local = rock.bundle.worldToLocal(localPosition.copy(position));
    direction.copy(local).sub(STONE_CENTER).divide(STONE_SCALE);
    const width = rock.layout.width ?? 1;
    direction.x /= width;
    const distance = direction.length();
    if (distance > 2) continue;
    if (distance < 1e-6) direction.set(0, 1, 0);
    else direction.divideScalar(distance);
    surfacePoint(direction, true, surface, width)
      .sub(STONE_CENTER)
      .divide(STONE_SCALE);
    surface.x /= width;
    const minimum = surface.length() + 0.16 / rock.layout.scale;
    if (distance < minimum) {
      local
        .copy(direction)
        .multiplyScalar(minimum)
        .multiply(STONE_SCALE);
      local.x *= width;
      local.add(STONE_CENTER);
      position.copy(rock.bundle.localToWorld(local));
      moved = true;
    }
  }
  return moved;
}
