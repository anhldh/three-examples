import { useState, type ReactNode } from "react";
import type { MossSettings } from "./settings";

interface MossSettingsPanelProps {
  settings: MossSettings;
  onChange: <K extends keyof MossSettings>(
    key: K,
    value: MossSettings[K],
  ) => void;
  onResetView: () => void;
  onRefreshEnvironment: () => void;
}

interface FolderProps {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

const Folder = ({ title, defaultOpen = false, children }: FolderProps) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="moss-folder">
      <button
        type="button"
        className="moss-folder-header"
        onClick={() => setOpen((v) => !v)}
      >
        <span>{open ? "▾" : "▸"}</span>
        <span>{title}</span>
      </button>
      {open && <div className="moss-folder-body">{children}</div>}
    </div>
  );
};

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  onCommit?: () => void;
}

const SliderRow = ({
  label,
  value,
  min,
  max,
  step,
  onChange,
  onCommit,
}: SliderRowProps) => {
  const decimals = step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return (
    <label className="moss-row-slider">
      <span className="moss-row-slider-head">
        <span className="moss-label">{label}</span>
        <span className="moss-value">{value.toFixed(decimals)}</span>
      </span>
      <input
        type="range"
        className="moss-range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
      />
    </label>
  );
};

interface ToggleRowProps {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}

const ToggleRow = ({ label, checked, onChange }: ToggleRowProps) => (
  <label className="moss-row">
    <span className="moss-label">{label}</span>
    <input
      type="checkbox"
      className="moss-checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  </label>
);

const DENSITY_OPTIONS = [
  { label: "Bare stone", value: 0 },
  { label: "Sparse", value: 0.35 },
  { label: "Dense", value: 0.65 },
  { label: "Full", value: 1 },
] as const;

const QUALITY_OPTIONS = [
  { label: "50%", value: 0.5 },
  { label: "75%", value: 0.75 },
  { label: "100%", value: 1 },
  { label: "125%", value: 1.25 },
  { label: "150%", value: 1.5 },
] as const;

export const MossSettingsPanel = ({
  settings,
  onChange,
  onResetView,
  onRefreshEnvironment,
}: MossSettingsPanelProps) => {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="moss-panel"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="moss-panel-toggle"
        onClick={() => setOpen((v) => !v)}
      >
        <span>Settings</span>
        <span>{open ? "▾" : "▸"}</span>
      </button>

      {open && (
        <div className="moss-panel-body">
          <Folder title="Moss" defaultOpen>
            <SliderRow
              label="Moisture"
              value={settings.wetness}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => onChange("wetness", v)}
            />
            <SliderRow
              label="Leaf translucency"
              value={settings.translucency}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => onChange("translucency", v)}
            />
            <SliderRow
              label="Breeze"
              value={settings.breeze}
              min={0}
              max={1.5}
              step={0.01}
              onChange={(v) => onChange("breeze", v)}
            />
            <ToggleRow
              label="Spore capsules"
              checked={settings.sporophytes}
              onChange={(v) => onChange("sporophytes", v)}
            />
            <label className="moss-row">
              <span className="moss-label">Density</span>
              <select
                className="moss-select"
                value={settings.density}
                onChange={(e) => onChange("density", Number(e.target.value))}
              >
                {DENSITY_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </Folder>

          <Folder title="Camera">
            <ToggleRow
              label="Auto orbit"
              checked={settings.autoOrbit}
              onChange={(v) => onChange("autoOrbit", v)}
            />
            <ToggleRow
              label="Depth of field"
              checked={settings.depthOfField}
              onChange={(v) => onChange("depthOfField", v)}
            />
            <SliderRow
              label="Blur transition"
              value={settings.depthRange}
              min={0.5}
              max={16}
              step={0.1}
              onChange={(v) => onChange("depthRange", v)}
            />
            <SliderRow
              label="Background blur"
              value={settings.aperture}
              min={0}
              max={40}
              step={0.5}
              onChange={(v) => onChange("aperture", v)}
            />
            <button
              type="button"
              className="moss-button"
              onClick={onResetView}
            >
              Reset view
            </button>
          </Folder>

          <Folder title="Light">
            <SliderRow
              label="Sky azimuth"
              value={settings.sunAzimuth}
              min={-180}
              max={180}
              step={1}
              onChange={(v) => onChange("sunAzimuth", v)}
              onCommit={onRefreshEnvironment}
            />
            <SliderRow
              label="Sun elevation"
              value={settings.sunHeight}
              min={-8}
              max={85}
              step={0.1}
              onChange={(v) => onChange("sunHeight", v)}
              onCommit={onRefreshEnvironment}
            />
            <SliderRow
              label="Shadow softness"
              value={settings.shadowRadius}
              min={1}
              max={40}
              step={1}
              onChange={(v) => onChange("shadowRadius", v)}
            />
            <SliderRow
              label="Exposure"
              value={settings.exposure}
              min={0.4}
              max={2}
              step={0.01}
              onChange={(v) => onChange("exposure", v)}
            />
            <ToggleRow
              label="Drifting light"
              checked={settings.backgroundLight}
              onChange={(v) => onChange("backgroundLight", v)}
            />
            <SliderRow
              label="Drifting strength"
              value={settings.backgroundLightBrightness}
              min={0}
              max={2}
              step={0.05}
              onChange={(v) => onChange("backgroundLightBrightness", v)}
            />
          </Folder>

          <Folder title="Color grade">
            <SliderRow
              label="Strength"
              value={settings.gradeStrength}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => onChange("gradeStrength", v)}
            />
            <SliderRow
              label="Saturation"
              value={settings.saturation}
              min={0.5}
              max={1.5}
              step={0.01}
              onChange={(v) => onChange("saturation", v)}
            />
            <SliderRow
              label="Contrast"
              value={settings.gradeContrast}
              min={0.85}
              max={1.2}
              step={0.01}
              onChange={(v) => onChange("gradeContrast", v)}
            />
            <SliderRow
              label="Cool shadows"
              value={settings.gradeShadows}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => onChange("gradeShadows", v)}
            />
            <SliderRow
              label="Warm highlights"
              value={settings.gradeHighlights}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => onChange("gradeHighlights", v)}
            />
          </Folder>

          <Folder title="Fireflies">
            <ToggleRow
              label="Visible"
              checked={settings.fireflies}
              onChange={(v) => onChange("fireflies", v)}
            />
            <SliderRow
              label="Glow"
              value={settings.fireflyBrightness}
              min={0}
              max={3}
              step={0.05}
              onChange={(v) => onChange("fireflyBrightness", v)}
            />
            <ToggleRow
              label="Illuminate rocks"
              checked={settings.fireflyLighting}
              onChange={(v) => onChange("fireflyLighting", v)}
            />
          </Folder>

          <Folder title="Rendering">
            <label className="moss-row">
              <span className="moss-label">Antialiasing</span>
              <select
                className="moss-select"
                value={settings.msaa ? "msaa" : "fxaa"}
                onChange={(e) => onChange("msaa", e.target.value === "msaa")}
              >
                <option value="msaa">4× MSAA</option>
                <option value="fxaa">FXAA only</option>
              </select>
            </label>
            <ToggleRow
              label="Ambient occlusion"
              checked={settings.ambientOcclusion}
              onChange={(v) => onChange("ambientOcclusion", v)}
            />
            <label className="moss-row">
              <span className="moss-label">Resolution</span>
              <select
                className="moss-select"
                value={settings.quality}
                onChange={(e) => onChange("quality", Number(e.target.value))}
              >
                {QUALITY_OPTIONS.map((opt) => (
                  <option key={opt.label} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <SliderRow
              label="Max LOD error (px)"
              value={settings.lod}
              min={0.1}
              max={3}
              step={0.1}
              onChange={(v) => onChange("lod", v)}
            />
            <ToggleRow
              label="Show meshlets"
              checked={settings.meshlets}
              onChange={(v) => onChange("meshlets", v)}
            />
            <ToggleRow
              label="Pause"
              checked={settings.pause}
              onChange={(v) => onChange("pause", v)}
            />
          </Folder>
        </div>
      )}
    </div>
  );
};
