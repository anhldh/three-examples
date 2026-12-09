import type * as THREE from "three/webgpu";
import { Fn, mix, vec3 } from "three/tsl";

export interface ColorGradeUniforms {
  strength: THREE.UniformNode<"float">;
  saturation: THREE.UniformNode<"float">;
  contrast: THREE.UniformNode<"float">;
  shadows: THREE.UniformNode<"float">;
  highlights: THREE.UniformNode<"float">;
}

// Grade after tone mapping, in a perceptual working curve. Return linear RGB
// for the final display conversion. The mix makes strength=0 a true bypass.
export function colorGrade(
  colorNode: THREE.Node<"vec3">,
  { strength, saturation, contrast, shadows, highlights }: ColorGradeUniforms,
): THREE.Node<"vec3"> {
  return Fn(() => {
    const base = colorNode.clamp(0, 1).toVar();
    const perceptual = base.pow(1 / 2.2).toVar();
    const luma = perceptual.dot(vec3(0.2126, 0.7152, 0.0722));
    const shadowWeight = luma.smoothstep(0.06, 0.55).oneMinus().mul(shadows);
    const highlightWeight = luma.smoothstep(0.45, 0.95).mul(highlights);
    // Indigo in the shade, restrained honey in the lantern-lit highlights.
    const tint = vec3(1)
      .add(vec3(-0.08, 0.015, 0.16).mul(shadowWeight))
      .add(vec3(0.065, 0.012, -0.09).mul(highlightWeight));
    const tinted = perceptual.mul(tint).toVar();
    const tintedLuma = tinted.dot(vec3(0.2126, 0.7152, 0.0722));
    // Keep the split tone from becoming an exposure adjustment.
    tinted.mulAssign(luma.div(tintedLuma.max(0.00001)));
    const chroma = mix(vec3(luma), tinted, saturation);
    // Mild contrast with a soft toe; retain detail in the blue-hour shadows.
    const shaped = chroma
      .sub(0.35)
      .mul(contrast)
      .add(0.35)
      .add(vec3(0.008, 0.01, 0.015).mul(shadowWeight));
    return mix(base, shaped.clamp(0, 1).pow(2.2), strength);
  })();
}
