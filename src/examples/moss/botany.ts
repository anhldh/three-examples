import * as THREE from "three/webgpu";
import { randomSeed, smoothstep } from "./random";

export interface TuftGeometryUserData {
  shoots: number;
  leaves: number;
  triangles: number;
}

// Solid, keeled lanceolate leaves. Both faces and the edge are geometry so
// FrontSide rendering can stay on the meshlet path, with no alpha cards.
export function createTuftGeometry(
  seed: number,
  shootCount = 7,
): THREE.BufferGeometry {
  const random = randomSeed(seed);
  const positions: number[] = [];
  const colors: number[] = [];
  const plant: number[] = [];
  const indices: number[] = [];
  let leaves = 0;

  const olive = new THREE.Color("#4e690b");
  const green = new THREE.Color("#688e12");
  const fresh = new THREE.Color("#a8bb32");
  const brown = new THREE.Color("#45371b");

  function vertex(
    x: number,
    y: number,
    z: number,
    color: THREE.Color,
    age: number,
    tissue: number,
    ao: number,
  ): number {
    const index = positions.length / 3;
    positions.push(x, y, z);
    colors.push(color.r, color.g, color.b);
    plant.push(age, tissue, ao);
    return index;
  }

  for (let shoot = 0; shoot < shootCount; shoot++) {
    const angle = shoot * 2.399963 + random() * 0.5;
    const radius =
      shoot === 0 ? 0 : 0.028 * Math.sqrt(shoot / (shootCount - 1));
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const height = 0.044 + random() * 0.027;
    const bendX = (random() - 0.5) * 0.022;
    const bendZ = (random() - 0.5) * 0.022;
    const pigment = olive.clone().lerp(green, random());
    const stem = (t: number) =>
      new THREE.Vector3(
        x + bendX * t * t,
        height * t,
        z + bendZ * t * t,
      );

    // Tapered brown rhizoid/stem, turning green at its growing tip.
    const offset = positions.length / 3;
    const sides = 5;
    const rings = 4;
    for (let j = 0; j <= rings; j++) {
      const t = j / rings;
      const p = stem(t);
      const r = 0.00115 * (1 - t * 0.77);
      const color = brown.clone().lerp(pigment, t);
      for (let k = 0; k < sides; k++) {
        const a = (k * Math.PI * 2) / sides;
        vertex(
          p.x + Math.cos(a) * r,
          p.y,
          p.z + Math.sin(a) * r,
          color,
          t,
          0,
          0.3 + t * 0.65,
        );
      }
    }
    for (let j = 0; j < rings; j++) {
      for (let k = 0; k < sides; k++) {
        const a = offset + j * sides + k;
        const b = offset + j * sides + ((k + 1) % sides);
        indices.push(a, a + sides, b, b, a + sides, b + sides);
      }
    }
    const bottom = vertex(x, 0, z, brown, 0, 0, 0.3);
    const tip = stem(1);
    const top = vertex(tip.x, tip.y, tip.z, pigment, 1, 0, 0.95);
    for (let k = 0; k < sides; k++) {
      const next = (k + 1) % sides;
      indices.push(bottom, offset + k, offset + next);
      indices.push(
        top,
        offset + rings * sides + next,
        offset + rings * sides + k,
      );
    }

    // Spiral phyllotaxis, with a tight star of erect leaves at the tip.
    const count = 15 + Math.floor(random() * 5);
    for (let leaf = 0; leaf < count; leaf++) {
      const t = 0.13 + (0.86 * leaf) / (count - 1);
      const azimuth = leaf * 2.399963 + angle + random() * 0.28;
      const length =
        (0.022 + random() * 0.012) * (0.65 + Math.sin(t * Math.PI) * 0.35);
      const width = length * (0.115 + random() * 0.045);
      const rising = 0.17 + t * 0.64;
      const p = stem(t);
      const outward = new THREE.Vector3(Math.cos(azimuth), 0, Math.sin(azimuth));
      const across = new THREE.Vector3(-Math.sin(azimuth), 0, Math.cos(azimuth));
      const color = pigment
        .clone()
        .lerp(fresh, smoothstep(0.45, 1, t) * (0.32 + random() * 0.24));
      if (t < 0.3) color.lerp(brown, (1 - t / 0.3) * 0.55);

      const start = positions.length / 3;
      const segments = 3;
      const bladePoint = (u: number, v: number, side: number) => {
        const profile = Math.pow(Math.sin(Math.PI * Math.pow(u, 0.66)), 1.35);
        const extension = length * u * Math.sqrt(1 - rising * rising);
        const lift =
          length * (u * rising + 0.2 * Math.sin(Math.PI * u) - 0.14 * u * u);
        const keel = (1 - Math.abs(v)) * width * profile * 0.32;
        const thickness = side * 0.00014 * profile;
        const point = p
          .clone()
          .addScaledVector(outward, extension)
          .addScaledVector(across, v * width * profile);
        point.y += lift + keel + thickness;
        const leafColor = color.clone().multiplyScalar(v === 0 ? 1.06 : 0.94);
        return vertex(
          point.x,
          point.y,
          point.z,
          leafColor,
          t,
          1,
          0.32 + smoothstep(0, 0.85, t) * 0.68,
        );
      };

      const base = bladePoint(0, 0, 0);
      for (let j = 1; j < segments; j++) {
        const u = j / segments;
        bladePoint(u, -1, 0);
        bladePoint(u, 0, 1);
        bladePoint(u, 1, 0);
        bladePoint(u, 0, -1);
      }
      const leafTip = bladePoint(1, 0, 0);
      const first = start + 1;
      const last = first + (segments - 2) * 4;
      for (let k = 0; k < 4; k++) {
        const next = (k + 1) % 4;
        indices.push(
          base,
          first + next,
          first + k,
          leafTip,
          last + k,
          last + next,
        );
        for (let j = 0; j < segments - 2; j++) {
          const a = first + j * 4 + k;
          const b = first + j * 4 + next;
          const c = a + 4;
          const d = b + 4;
          indices.push(a, b, c, b, d, c);
        }
      }
      leaves++;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute("pigment", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("plant", new THREE.Float32BufferAttribute(plant, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  // Conservatively include the maximum shader wind displacement.
  if (geometry.boundingSphere) geometry.boundingSphere.radius += 0.012;
  geometry.userData = {
    shoots: shootCount,
    leaves,
    triangles: indices.length / 3,
  } satisfies TuftGeometryUserData;
  return geometry;
}
