import { PointLight } from "three/webgpu";
import { groundHeight } from "./woodland";

export interface BackgroundLightSystem {
  light: PointLight;
  update: (time: number, enabled?: boolean, brightness?: number) => void;
  dispose: () => void;
}

export function createBackgroundLight(): BackgroundLightSystem {
  const light = new PointLight("#b7d4ff", 14, 6.5, 2);
  light.name = "Drifting woodland light";

  function update(time: number, enabled = true, brightness = 1) {
    const x = Math.sin(time * 0.085 + 0.4) * 4.7;
    const z = -6.5 + Math.cos(time * 0.063) * 1.6;
    light.position.set(
      x,
      groundHeight(x, z) + 1.8 + Math.sin(time * 0.11) * 0.3,
      z,
    );
    light.visible = enabled;
    light.intensity = enabled ? 14 * brightness : 0;
  }

  update(0);

  return {
    light,
    update,
    dispose() {
      light.dispose();
    },
  };
}
