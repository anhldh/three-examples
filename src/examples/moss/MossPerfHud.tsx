import { usePerfData } from "r3f-monitor";

interface MossPerfHudProps {
  id?: string;
}

const formatCount = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
};

export const MossPerfHud = ({ id = "moss" }: MossPerfHudProps) => {
  const { fps, cpu, gpu, gpuCompute, vram, gl, infos } = usePerfData({ id });

  const roundedFps = Math.round(fps);
  const fpsTone =
    roundedFps === 0
      ? "moss-perf-val"
      : roundedFps >= 50
        ? "moss-perf-val moss-perf-good"
        : roundedFps >= 30
          ? "moss-perf-val moss-perf-warn"
          : "moss-perf-val moss-perf-low";

  return (
    <aside className="moss-perf" aria-label="Performance metrics">
      <div className="moss-perf-head">
        <span>Perf</span>
        <span className="moss-perf-api">{infos.api.toUpperCase()}</span>
      </div>

      <div className="moss-perf-grid">
        <div className="moss-perf-cell">
          <span className="moss-perf-key">FPS</span>
          <span className={fpsTone}>{roundedFps > 0 ? roundedFps : "--"}</span>
        </div>
        <div className="moss-perf-cell">
          <span className="moss-perf-key">CPU</span>
          <span className="moss-perf-val">{cpu.toFixed(1)} ms</span>
        </div>
        <div className="moss-perf-cell">
          <span className="moss-perf-key">GPU</span>
          <span className="moss-perf-val">
            {gpu > 0 ? `${gpu.toFixed(1)} ms` : "N/A"}
          </span>
        </div>
        <div className="moss-perf-cell">
          <span className="moss-perf-key">Compute</span>
          <span className="moss-perf-val">
            {gpuCompute > 0
              ? `${gpuCompute.toFixed(2)} ms`
              : `${gl.computeCalls}`}
          </span>
        </div>
        <div className="moss-perf-cell">
          <span className="moss-perf-key">Calls</span>
          <span className="moss-perf-val">{gl.calls}</span>
        </div>
        <div className="moss-perf-cell">
          <span className="moss-perf-key">Tris</span>
          <span className="moss-perf-val">{formatCount(gl.triangles)}</span>
        </div>
        <div className="moss-perf-cell">
          <span className="moss-perf-key">VRAM</span>
          <span className="moss-perf-val">{vram.toFixed(0)} MB</span>
        </div>
        <div className="moss-perf-cell">
          <span className="moss-perf-key">Geo / Tex</span>
          <span className="moss-perf-val">
            {gl.geometries} / {gl.textures}
          </span>
        </div>
      </div>
    </aside>
  );
};
