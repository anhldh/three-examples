import { MeshletDrawingPipeline } from "three/addons/pipelines/MeshletDrawingPipeline.js";

interface MeshletClusters {
  hasAttribute: (name: string) => boolean;
}

interface MeshletEntry {
  clusters: MeshletClusters;
  maxChunks: number;
  queueBudget: number;
  queueMeasured: boolean;
}

interface MeshletBatch {
  lodCount: number;
  added: boolean;
  index: number;
}

interface MeshletCulling {
  shadow: boolean;
  tableArray: Float32Array;
}

type MeshletPipelineBase = MeshletDrawingPipeline & {
  createBatch(
    entry: MeshletEntry,
    capacity: number,
    view: unknown,
    culling: MeshletCulling,
  ): MeshletBatch;
  _getBatchKey(clusters: MeshletClusters): unknown;
  _getCullingCapacity(
    entries: MeshletEntry[],
    capacities: number[],
    occlusion: boolean,
    shadow: boolean,
    clusterBudget?: number,
  ): unknown;
};

// Keeps full draw-queue capacity for each botanical variant and caps visible
// botanical LODs at 3 levels so macro zooms never drop meshlets or prune
// moss leaves into isolated flecks.
export class MossDrawingPipeline extends MeshletDrawingPipeline {
  createBatch(
    entry: MeshletEntry,
    capacity: number,
    view: unknown,
    culling: MeshletCulling,
  ): MeshletBatch {
    const batch = (
      MeshletDrawingPipeline.prototype as unknown as MeshletPipelineBase
    ).createBatch.call(this, entry, capacity, view, culling);
    if (!culling.shadow && entry.clusters.hasAttribute("plant")) {
      batch.lodCount = 3;
      if (batch.added) {
        culling.tableArray[batch.index * 12 + 10] = batch.lodCount;
      }
    }
    return batch;
  }

  _getBatchKey(clusters: MeshletClusters): unknown {
    return clusters.hasAttribute("plant")
      ? clusters
      : (
          MeshletDrawingPipeline.prototype as unknown as MeshletPipelineBase
        )._getBatchKey.call(this, clusters);
  }

  _getCullingCapacity(
    entries: MeshletEntry[],
    capacities: number[],
    occlusion: boolean,
    shadow: boolean,
    clusterBudget = 0,
  ): unknown {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry.clusters.hasAttribute("plant")) continue;
      if (capacities[i] * entry.maxChunks > 2 ** 20) {
        throw new Error(
          "A moss batch exceeds the safe meshlet queue size. Split its instances.",
        );
      }
      entry.queueBudget = Infinity;
      entry.queueMeasured = true;
    }
    return (
      MeshletDrawingPipeline.prototype as unknown as MeshletPipelineBase
    )._getCullingCapacity.call(
      this,
      entries,
      capacities,
      occlusion,
      shadow,
      clusterBudget,
    );
  }
}
