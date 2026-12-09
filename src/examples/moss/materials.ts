import {
  Color,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  PhysicalLightingModel,
} from "three/webgpu";
import type * as THREE from "three/webgpu";
import {
  attribute,
  cameraViewMatrix,
  float,
  instanceIndex,
  mix,
  normalView,
  normalWorldGeometry,
  positionLocal,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { createRockMaterial, mossGrain } from "./geology";
import type { MossSettings } from "./settings";

export { mossGrain };

type PhysicalNodeMaterialFlags = MossMaterial & {
  useClearcoat: boolean;
  useDiffuseRoughness: boolean;
};

class LeafLightingModel extends PhysicalLightingModel {
  constructor(material: MossMaterial) {
    const flags = material as PhysicalNodeMaterialFlags;
    super(
      flags.useClearcoat,
      false,
      false,
      false,
      false,
      false,
      false,
      flags.useDiffuseRoughness,
    );
  }

  direct(
    input: THREE.LightingModelDirectInput,
    builder: THREE.NodeBuilder,
  ): void {
    const lightDirection = input.lightDirection as THREE.Node<"vec3">;
    const lightColor = input.lightColor as THREE.Node<"vec3">;
    const directDiffuse = input.reflectedLight
      .directDiffuse as THREE.Node<"vec3">;
    const material = builder.material as MossMaterial;
    // A thin-sheet diffuse transmission lobe. Incoming light is already
    // shadowed, and the reflected fraction is reduced by the same budget.
    const tissue = attribute("plant", "vec3").y;
    const fraction = material.translucencyNode.mul(tissue).mul(0.38);
    super.direct(
      { ...input, lightColor: lightColor.mul(fraction.oneMinus()) },
      builder,
    );
    const cosTheta = normalView.dot(lightDirection).negate().max(0);
    const pigment = attribute("pigment", "vec3");
    const transmitted = pigment.max(0.012).pow(0.65);
    directDiffuse.addAssign(
      lightColor
        .mul(transmitted)
        .mul(cosTheta)
        .mul(fraction)
        .mul(1 / Math.PI),
    );
  }
}

export class MossMaterial extends MeshPhysicalNodeMaterial {
  translucencyNode: THREE.UniformNode<"float">;

  static get type(): string {
    return "MossMaterial";
  }

  constructor() {
    super();
    this.translucencyNode = uniform(0.75);
  }

  setupLightingModel(): PhysicalLightingModel {
    return new LeafLightingModel(this);
  }
}

export interface MossMaterials {
  moss: MossMaterial;
  stone: MeshStandardNodeMaterial;
  floatingStone: MeshStandardNodeMaterial;
  substrate: MeshStandardNodeMaterial;
  sporophyte: MeshStandardNodeMaterial;
  wetness: THREE.UniformNode<"float">;
  time: THREE.UniformNode<"float">;
  wind: THREE.UniformNode<"float">;
  dispose: () => void;
}

export function createMaterials(settings: MossSettings): MossMaterials {
  const wetness = uniform(settings.wetness);
  const time = uniform(0);
  const wind = uniform(settings.breeze);

  const moss = new MossMaterial();
  moss.roughness = 0.68;
  moss.ior = 1.43;
  moss.specularIntensity = 0.45;
  moss.clearcoat = 0.2;
  moss.clearcoatRoughness = 0.24;
  const tissue = attribute("plant", "vec3");
  moss.colorNode = attribute("pigment", "vec3").mul(mix(1, 0.67, wetness));
  moss.roughnessNode = mix(0.76, 0.38, wetness);
  moss.clearcoatNode = wetness.mul(0.35).mul(tissue.y);
  moss.aoNode = tissue.z;
  moss.translucencyNode.value = settings.translucency;

  // positionLocal has already been instanced. The source position attribute
  // keeps each root fixed and is also understood by meshlet bounds fitting.
  const flex = attribute("position", "vec3")
    .y.div(0.13)
    .clamp()
    .pow(2)
    .mul(wind)
    .mul(0.006);
  const phase = instanceIndex.toFloat().mul(1.618);
  moss.positionNode = positionLocal.add(
    vec3(
      time.mul(1.3).add(phase).sin().mul(flex),
      float(0),
      time.mul(0.89).add(phase.mul(0.73)).sin().mul(flex).mul(0.7),
    ),
  );

  const stone = createRockMaterial(wetness);
  const floatingStone = createRockMaterial(wetness, true);

  const substrate = new MeshStandardNodeMaterial({
    color: "#243009",
    roughness: 1,
  });
  const soilGrain = mossGrain(positionLocal.mul(140));
  substrate.colorNode = mix(
    new Color("#121a06"),
    new Color("#3e4b0d"),
    soilGrain.w,
  );
  substrate.aoNode = float(0.45);
  substrate.normalNode = cameraViewMatrix
    .mul(vec4(normalWorldGeometry.add(soilGrain.xyz.mul(0.5)).normalize(), 0))
    .xyz.normalize();

  const sporophyte = new MeshStandardNodeMaterial({ roughness: 0.63 });
  sporophyte.colorNode = attribute("pigment", "vec3");

  return {
    moss,
    stone,
    floatingStone,
    substrate,
    sporophyte,
    wetness,
    time,
    wind,
    dispose() {
      for (const m of [moss, stone, floatingStone, substrate, sporophyte]) {
        m.dispose();
      }
    },
  };
}
