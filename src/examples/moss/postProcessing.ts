import {
  ACESFilmicToneMapping,
  LinearSRGBColorSpace,
  NoToneMapping,
  RenderPipeline,
  UnsignedByteType,
  Vector2,
} from "three/webgpu";
import type * as THREE from "three/webgpu";
import {
  Fn,
  Loop,
  float,
  mix,
  pass,
  perspectiveDepthToViewZ,
  renderOutput,
  rtt,
  screenUV,
  toneMapping,
  toneMappingExposure,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { gaussianBlur } from "three/addons/tsl/display/GaussianBlurNode.js";
import { createFocusVolume, type FocusVolume } from "./focusVolume";
import { defocusAmount } from "./lens";
import { colorGrade, type ColorGradeUniforms } from "./colorGrading";
import type { FirefliesSystem } from "./fireflies";
import type { MossSettings } from "./settings";

type DisposableNode = { dispose?: () => void };

export interface MossPostProcessingSystem {
  pipeline: RenderPipeline;
  scenePass: ReturnType<typeof pass>;
  occlusion: ReturnType<typeof ao> | null;
  focusNear: THREE.UniformNode<"float">;
  focusFar: THREE.UniformNode<"float">;
  focusVolume: FocusVolume;
  depthRange: THREE.UniformNode<"float">;
  aperture: THREE.UniformNode<"float">;
  enabled: THREE.UniformNode<"float">;
  saturation: THREE.UniformNode<"float">;
  grading: ColorGradeUniforms;
  compile: () => Promise<void>;
  render: () => void;
  dispose: () => void;
}

export function createPostProcessing(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  settings: MossSettings,
  subject: THREE.Object3D,
  fireflies: FirefliesSystem,
): MossPostProcessingSystem {
  const scenePass = pass(scene, camera, { samples: settings.msaa ? 4 : 0 });
  const beauty = scenePass.getTextureNode("output");

  let occlusion: ReturnType<typeof ao> | null = null;
  let shaded: typeof beauty | ReturnType<typeof rtt> = beauty;
  if (settings.ambientOcclusion) {
    occlusion = ao(
      scenePass.getTextureNode("depth"),
      null as unknown as THREE.Node,
      camera,
    );
    occlusion.resolutionScale = 0.5;
    occlusion.radius.value = 0.12;
    occlusion.thickness.value = 0.1;
    occlusion.scale.value = 1.1;
    occlusion.samples.value = 16;
    shaded = rtt(vec4(beauty.rgb.mul(occlusion.mul(0.65).add(0.35)), 1));
  }

  const depthRange = uniform(settings.depthRange);
  const aperture = uniform(settings.aperture);
  const focusVolume = createFocusVolume(subject);
  const focusNear = uniform(1);
  const focusFar = uniform(6);
  const depth = scenePass.getViewZNode().negate();
  const outside = depth
    .sub(focusFar)
    .max(0)
    .sub(focusNear.sub(depth).max(0));
  const inverseSize = uniform(new Vector2());
  const depthTexture = scenePass.getTextureNode("depth");
  const depthAt = (at: THREE.Node<"vec2">) =>
    perspectiveDepthToViewZ(
      depthTexture.sample(at),
      float(camera.near),
      float(camera.far),
    ).negate();

  const gather = Fn(() => {
    const at = uv();
    const centerDepth = depthAt(at);
    const foreground = centerDepth.lessThan(focusNear);
    const distance = centerDepth
      .sub(focusFar)
      .max(0)
      .add(focusNear.sub(centerDepth).max(0));
    const sharp = centerDepth
      .greaterThanEqual(focusNear)
      .and(centerDepth.lessThanEqual(focusFar));
    const coc = sharp.select(float(1), defocusAmount(distance, depthRange));
    const sum = vec3(0).toVar();
    const weight = float(0).toVar();
    Loop(64, ({ i }) => {
      const angle = float(i).mul(2.39996323);
      const radius = float(i).add(0.5).div(64).sqrt();
      const tapUV = at.add(
        vec2(angle.cos(), angle.sin())
          .mul(radius)
          .mul(aperture)
          .mul(coc)
          .mul(inverseSize),
      );
      const tapDepth = depthAt(tapUV);
      const accepted = foreground
        .select(focusNear.sub(tapDepth), tapDepth.sub(focusFar))
        .smoothstep(0, 0.08);
      sum.addAssign(shaded.sample(tapUV).rgb.mul(accepted));
      weight.addAssign(accepted);
    });
    return vec4(
      weight
        .greaterThan(0.001)
        .select(sum.div(weight.max(0.001)), shaded.sample(at).rgb),
      1,
    );
  });

  const depthOfField = rtt(gather(), null, null, {
    resolutionScale: 0.5,
    depthBuffer: false,
  });
  const smoothField = gaussianBlur(depthOfField, 1, 2);

  const saturation = uniform(settings.saturation);
  const grading: ColorGradeUniforms = {
    strength: uniform(settings.gradeStrength),
    saturation,
    contrast: uniform(settings.gradeContrast),
    shadows: uniform(settings.gradeShadows),
    highlights: uniform(settings.gradeHighlights),
  };
  const enabled = uniform(settings.depthOfField ? 1 : 0);

  const spriteSceneDepth = perspectiveDepthToViewZ(
    scenePass.getTextureNode("depth").sample(screenUV),
    float(camera.near),
    float(camera.far),
  ).negate();
  fireflies.setLens({
    sceneDepth: spriteSceneDepth,
    focusNear,
    focusFar,
    depthRange,
    aperture,
    enabled,
  });

  const fireflyPass = pass(fireflies.glowScene, camera, {
    samples: 0,
    depthBuffer: false,
  });

  const blurWeight = defocusAmount(outside.abs(), depthRange)
    .mul(aperture)
    .smoothstep(0, 3)
    .mul(enabled);
  const color = mix(shaded, smoothField, blurWeight).rgb.add(
    fireflyPass.getTextureNode("output").rgb,
  );
  const vignette = screenUV
    .sub(0.5)
    .length()
    .smoothstep(0.3, 0.8)
    .mul(0.16)
    .oneMinus();
  const mapped = toneMapping(
    ACESFilmicToneMapping,
    toneMappingExposure,
    vec4(color.mul(vignette), 1),
  );
  const graded = colorGrade(mapped.rgb, grading);
  const target = rtt(renderOutput(vec4(graded, 1), NoToneMapping), null, null, {
    type: UnsignedByteType,
    depthBuffer: false,
  });

  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  pipeline.outputNode = settings.msaa ? target : fxaa(target);

  return {
    pipeline,
    scenePass,
    occlusion,
    focusNear,
    focusFar,
    focusVolume,
    depthRange,
    aperture,
    enabled,
    saturation,
    grading,
    async compile() {
      const prevToneMapping = renderer.toneMapping;
      const prevOutputColorSpace = renderer.outputColorSpace;
      try {
        renderer.toneMapping = NoToneMapping;
        renderer.outputColorSpace = LinearSRGBColorSpace;
        await (
          scenePass as unknown as {
            compileAsync: (r: THREE.WebGPURenderer) => Promise<void>;
          }
        ).compileAsync(renderer);
      } finally {
        renderer.toneMapping = prevToneMapping;
        renderer.outputColorSpace = prevOutputColorSpace;
      }
    },
    render() {
      renderer.getDrawingBufferSize(inverseSize.value);
      if (inverseSize.value.x > 0 && inverseSize.value.y > 0) {
        inverseSize.value.set(1 / inverseSize.value.x, 1 / inverseSize.value.y);
      }
      const range = focusVolume.update(camera);
      focusNear.value = range.near;
      focusFar.value = range.far;
      pipeline.render();
    },
    dispose() {
      pipeline.dispose();
      scenePass.dispose();
      fireflyPass.dispose();
      (occlusion as DisposableNode | null)?.dispose?.();
      if (shaded !== beauty) (shaded as DisposableNode).dispose?.();
      depthOfField.dispose();
      (smoothField as DisposableNode).dispose?.();
      target.dispose();
    },
  };
}
