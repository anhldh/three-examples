import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, type GLProps } from "@react-three/fiber";
import { PerfHeadless } from "r3f-monitor";
import * as THREE from "three/webgpu";
import { WebGPUUnsupported } from "../webgpu/WebGPUCanvas";
import { isWebGPUAvailable } from "../webgpu/webgpuSupport";
import { MossDrawingPipeline } from "./mossPipeline";
import { DEFAULT_MOSS_SETTINGS, type MossSettings } from "./settings";
import MossScene, { type MossSceneActions } from "./MossScene";
import { MossSettingsPanel } from "./MossSettingsPanel";
import { MossPerfHud } from "./MossPerfHud";
import "./moss.css";

type RendererWithInternals = THREE.WebGPURenderer & {
  backend: { isWebGPUBackend?: boolean };
  drawingPipeline?: MossDrawingPipeline;
};

const createMossRendererFactory = (
  onDeviceLost: (message: string) => void,
): Extract<GLProps, (...args: never[]) => unknown> =>
  async (props) => {
    const renderer = new THREE.WebGPURenderer({
      canvas: props.canvas as HTMLCanvasElement,
      antialias: false,
      forceWebGL: false,
    }) as RendererWithInternals;

    renderer.onDeviceLost = (info) => {
      onDeviceLost(`Graphics device lost: ${info.message}`);
    };

    await renderer.init();

    if (!renderer.backend.isWebGPUBackend) {
      await renderer.dispose();
      throw new Error(
        "A WebGPU adapter is required for the meshlet moss experiment.",
      );
    }

    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = DEFAULT_MOSS_SETTINGS.exposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.drawingPipeline = new MossDrawingPipeline({
      lodThreshold: DEFAULT_MOSS_SETTINGS.lod,
      shadowLodThreshold: 3,
      occlusionCulling: true,
    });

    return renderer;
  };

const MossExample = () => {
  const [settings, setSettings] = useState<MossSettings>(DEFAULT_MOSS_SETTINGS);
  const [status, setStatus] = useState<string | null>("Growing moss…");
  const [error, setError] = useState<string | null>(null);
  const [focusMark, setFocusMark] = useState<{ x: number; y: number } | null>(
    null,
  );
  const actionsRef = useRef<MossSceneActions | null>(null);

  const handleError = useCallback((message: string) => {
    setError(message);
    setStatus(null);
  }, []);

  const mossRenderer = useMemo(
    () => createMossRendererFactory(handleError),
    [handleError],
  );

  const updateSetting = useCallback(
    <K extends keyof MossSettings>(key: K, value: MossSettings[K]) => {
      setSettings((prev) =>
        prev[key] === value ? prev : { ...prev, [key]: value },
      );
    },
    [],
  );

  const handleResetView = useCallback(() => {
    actionsRef.current?.resetView();
  }, []);

  const handleRefreshEnvironment = useCallback(() => {
    actionsRef.current?.refreshEnvironment();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = document.activeElement?.tagName ?? "";
      if (/INPUT|TEXTAREA|SELECT|BUTTON/.test(tag)) return;
      if (event.code === "Space") {
        event.preventDefault();
        setSettings((prev) => ({ ...prev, pause: !prev.pause }));
      }
      if (event.code === "KeyR") {
        actionsRef.current?.resetView();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!isWebGPUAvailable()) {
    return <WebGPUUnsupported />;
  }

  return (
    <section
      className="moss-page"
      aria-label="A large floating moss-covered stone and three smaller companions"
    >
      <header className="moss-header">
        <div className="moss-header-title">WEBGPU / TSL / MOSS</div>
        <p className="moss-header-sub">
          Tap a rock to nudge · Double tap to explore · Space pause · R reset
        </p>
      </header>

      {(error || status) && (
        <div className="moss-status" role="status">
          {error ? `Stopped: ${error}` : status}
        </div>
      )}

      {focusMark && (
        <div
          className="moss-focus-mark"
          aria-hidden="true"
          style={{ left: focusMark.x, top: focusMark.y }}
        />
      )}

      <MossSettingsPanel
        settings={settings}
        onChange={updateSetting}
        onResetView={handleResetView}
        onRefreshEnvironment={handleRefreshEnvironment}
      />

      <MossPerfHud id="moss" />

      <Canvas
        gl={mossRenderer}
        dpr={settings.quality}
        camera={{ fov: 38, near: 0.015, far: 120, position: [1.2, 3.45, 5] }}
        fallback={<WebGPUUnsupported />}
      >
        <PerfHeadless id="moss" logsPerSecond={4} deepAnalyze={false} />
        <MossScene
          settings={settings}
          onStatus={setStatus}
          onError={handleError}
          onFocusMark={setFocusMark}
          actionsRef={actionsRef}
        />
      </Canvas>
    </section>
  );
};

export default MossExample;
