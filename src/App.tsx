import { useState } from "react";
import Home, { type ExampleId } from "./components/Home";
import LodViewer from "./examples/lod/LodViewer";
import SparkViewer from "./examples/spark/SparkViewer";
import { GlbViewer } from "./examples/GLTFAnimationPointerExtension/GlbViewer";
import ModelViewerGoogle from "./examples/model-viewer/ModelViewer";
import EnvironmentScene from "./examples/environment-light/Scene";
import ExplosionScene from "./examples/fire/SceneFire";
import ExplosionFx from "./examples/explosionfx/ExplosionFx";
import SnowScene from "./examples/snow/SnowScene";
import TrainGame from "./examples/train-game/TrainGame";
import NobookSimulation from "./examples/nobook/NobookSimulation";
import MuseumControlsDemo from "./examples/camera-control/MuseumControlsDemo";
import WebGPUExample from "./examples/webgpu/WebGPUExample";
import WebGPUGalaxyExample from "./examples/webgpu/WebGPUGalaxyExample";
import WebGPUDrawCallComparisonExample from "./examples/webgpu/WebGPUDrawCallComparisonExample";

import Compare from "./examples/compare/Compare";
import NavMeshGenerator from "./examples/navmesh-generator/NavMeshGenerator";
import MossExample from "./examples/moss/MossExample";

function App() {
  const [current, setCurrent] = useState<ExampleId | null>(null);

  return (
    <div style={{ display: "flex", width: "100%", height: "100vh" }}>
      <Home current={current} onSelect={setCurrent} />

      <main
        style={{
          flex: 1,
          position: "relative",
          height: "100vh",
          background: "#000",
          overflow: "hidden",
        }}
      >
        {current === null && (
          <div
            style={{
              width: "100%",
              height: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#777799",
              fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
              fontSize: 15,
            }}
          >
            Select an example from the sidebar
          </div>
        )}

        {current === "moss" && <MossExample />}
        {current === "lod" && <LodViewer />}
        {current === "spark" && <SparkViewer />}
        {current === "animation-pointer" && <GlbViewer />}
        {current === "model-viewer" && <ModelViewerGoogle />}
        {current === "environment-light" && <EnvironmentScene />}
        {current === "fireball" && <ExplosionScene />}
        {current === "explosion" && <ExplosionFx />}
        {current === "snows" && <SnowScene />}
        {current === "train" && <TrainGame />}
        {current === "nobook" && <NobookSimulation />}
        {current === "webgpu" && <WebGPUExample />}
        {current === "webgpu-galaxy" && <WebGPUGalaxyExample />}
        {current === "webgpu-draw-calls" && <WebGPUDrawCallComparisonExample />}
        {current === "compare" && <Compare />}
        {current === "navmesh-generator" && <NavMeshGenerator />}
        {current === "camera-controls" && (
          <div
            style={{
              width: "100%",
              height: "100%",
            }}
          >
            <MuseumControlsDemo />
          </div>
        )}
      </main>
      {/* <MuseumControlsDemo /> */}
    </div>
  );
}

export default App;
