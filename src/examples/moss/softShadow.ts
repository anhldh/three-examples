import type * as THREE from "three/webgpu";
import {
  Fn,
  float,
  int,
  reference,
  renderGroup,
  texture,
  vogelDiskSample,
} from "three/tsl";

// A fixed 16-sample Vogel disk avoids per-pixel random rotation grain while
// hardware comparison filtering smooths each lookup.
export function createSoftShadowFilter(shadow: THREE.LightShadow) {
  const radius = reference("radius", "float", shadow).setGroup(renderGroup);
  const mapSize = reference("mapSize", "vec2", shadow).setGroup(renderGroup);
  return Fn(
    ({
      depthTexture,
      shadowCoord,
    }: {
      depthTexture: THREE.DepthTexture;
      shadowCoord: THREE.Node<"vec3">;
    }) => {
      const visibility = float(0).toVar();
      for (let i = 0; i < 16; i++) {
        const offset = vogelDiskSample(int(i), int(16), float(0.73)).mul(
          radius.div(mapSize),
        );
        visibility.addAssign(
          texture(depthTexture, shadowCoord.xy.add(offset)).compare(
            shadowCoord.z,
          ),
        );
      }
      return visibility.div(16);
    },
  );
}
