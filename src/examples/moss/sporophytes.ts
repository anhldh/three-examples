import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { randomSeed } from "./random";

// A few mature sporophytes: a reddish seta and an inclined spore capsule.
export function createSporophyteGeometry(seed: number): THREE.BufferGeometry {
  const random = randomSeed(seed);
  const height = 0.19 + random() * 0.11;
  const bend = 0.025 + random() * 0.035;
  const curve = new THREE.CubicBezierCurve3(
    new THREE.Vector3(),
    new THREE.Vector3(0, height * 0.5, 0),
    new THREE.Vector3(bend * 0.15, height, 0),
    new THREE.Vector3(bend, height, 0),
  );
  const stem = new THREE.TubeGeometry(curve, 12, 0.0011, 5, false);
  const capsule = new THREE.SphereGeometry(1, 10, 8);
  capsule.scale(0.0065, 0.015, 0.0065);
  capsule.rotateZ(-0.95);
  capsule.translate(bend + 0.01, height + 0.006, 0);

  const colorize = (geometry: THREE.BufferGeometry, hex: string) => {
    const color = new THREE.Color(hex);
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
    geometry.setAttribute("pigment", new THREE.BufferAttribute(colors, 3));
    geometry.deleteAttribute("uv");
  };

  colorize(stem, "#63351d");
  colorize(capsule, "#98722b");
  const geometry = mergeGeometries([stem, capsule]);
  stem.dispose();
  capsule.dispose();
  geometry.computeBoundingSphere();
  return geometry;
}
