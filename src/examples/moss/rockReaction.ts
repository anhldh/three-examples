import { Quaternion, Vector3 } from "three/webgpu";
import type * as THREE from "three/webgpu";
import { randomSeed, smootherstep } from "./random";

const NUDGE_STRENGTH = 2.25;
const SPIN_STRENGTH = 4.5;
const SPRING_DECAY = 1.15;
const SPRING_FREQUENCY = 2.2;
const PUSH_DECAY = 10;
export const ROCK_REACTION_DURATION = 6;

interface Gesture {
  time: number;
  offset: Vector3;
  tilt: Vector3;
}

export interface RockReaction {
  offset: Vector3;
  tilt: Vector3;
  reset: (time?: number) => void;
  update: (time: number) => void;
  kick: (point: Vector3, direction: Vector3, center: Vector3, time: number) => void;
  apply: (pivot: THREE.Object3D, time: number) => void;
}

function spring(age: number): number {
  const ratio = SPRING_FREQUENCY / (PUSH_DECAY - SPRING_DECAY);
  const oscillation =
    Math.exp(-SPRING_DECAY * age) *
      (Math.sin(SPRING_FREQUENCY * age) - ratio * Math.cos(SPRING_FREQUENCY * age)) +
    ratio * Math.exp(-PUSH_DECAY * age);
  return (
    oscillation *
    2.195 *
    (1 - smootherstep(0, 1, age - ROCK_REACTION_DURATION + 1))
  );
}

export function createRockReaction(scale: number): RockReaction {
  const offset = new Vector3();
  const tilt = new Vector3();
  const gestures: Gesture[] = [];
  const lever = new Vector3();
  const force = new Vector3();
  const torque = new Vector3();
  const rotation = new Quaternion();
  const axis = new Vector3();
  const seed = 5052026 ^ Math.round(scale * 1000000);
  let random = randomSeed(seed);
  let lastTime = 0;
  let lastPress = -Infinity;

  function reset(time = 0) {
    offset.set(0, 0, 0);
    tilt.set(0, 0, 0);
    gestures.length = 0;
    lastTime = time;
    lastPress = -Infinity;
    random = randomSeed(seed);
  }

  const soften = (vector: Vector3, limit: number) => {
    const length = vector.length();
    if (length > 0) {
      vector.multiplyScalar((limit * Math.tanh(length / limit)) / length);
    }
  };

  function update(time: number) {
    if (time < lastTime) {
      reset(time);
      return;
    }
    offset.set(0, 0, 0);
    tilt.set(0, 0, 0);
    for (let i = gestures.length - 1; i >= 0; i--) {
      const gesture = gestures[i];
      const age = time - gesture.time;
      if (age >= ROCK_REACTION_DURATION) {
        gestures.splice(i, 1);
        continue;
      }
      const weight = spring(age);
      offset.addScaledVector(gesture.offset, weight);
      tilt.addScaledVector(gesture.tilt, weight);
    }
    soften(offset, 0.28);
    soften(tilt, 0.26);
    offset.multiplyScalar(NUDGE_STRENGTH);
    tilt.multiplyScalar(SPIN_STRENGTH);
    lastTime = time;
  }

  return {
    offset,
    tilt,
    reset,
    update,
    kick(point, direction, center, time) {
      update(time);
      if (time - lastPress < 0.16) return;
      lastPress = time;
      const response = Math.min(1.45, Math.pow(0.7 / scale, 0.25));
      force.copy(direction).normalize().multiplyScalar(0.16 * response);
      force.y = 0.1 * response;
      lever.subVectors(point, center);
      torque.crossVectors(lever, force).multiplyScalar(0.55 / (scale + 0.3));
      const yaw = torque.y;
      const wobble = 0.016 * response;
      torque.set(
        (random() * 2 - 1) * wobble,
        Math.sign(yaw || 1) * Math.min(0.2, Math.abs(yaw) + 0.08 * response),
        (random() * 2 - 1) * wobble,
      );
      gestures.push({ time, offset: force.clone(), tilt: torque.clone() });
    },
    apply(pivot, time) {
      update(time);
      pivot.position.add(offset);
      const angle = tilt.length();
      if (angle > 1e-8) {
        rotation.setFromAxisAngle(
          axis.copy(tilt).multiplyScalar(1 / angle),
          angle,
        );
        pivot.quaternion.premultiply(rotation);
      }
    },
  };
}
