"use client";
/** Settings: detection/tracking parameters + zone geometry editor. */
import { useEffect, useState } from "react";
import { Save, RotateCcw, Trash2 } from "lucide-react";
import { useDashboard } from "@/store/dashboard";
import { api } from "@/lib/api";
import { Panel, Chip } from "../common";
import { toast } from "@/hooks/use-toast";
import type { ArgusSettings, Zone } from "@/lib/types";

export function SettingsView() {
  const health = useDashboard((s) => s.health);
  const dataset = useDashboard((s) => s.dataset);
  const activeVideoId = useDashboard((s) => s.activeVideoId);
  const [settings, setSettings] = useState<ArgusSettings | null>(null);
  const [zones, setZones] = useState<Zone[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.settings().then(setSettings).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (dataset) setZones(dataset.zones.map((z) => ({ ...z })));
  }, [dataset]);

  const saveSettings = async (patch: Partial<ArgusSettings>) => {
    setSaving(true);
    try {
      const next = await api.saveSettings(patch);
      setSettings(next);
      toast({ title: "Settings saved", description: "Applies to future processing runs." });
    } catch (e) {
      toast({ title: "Save failed", description: e instanceof Error ? e.message : "", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const saveZones = async () => {
    if (!activeVideoId) {
      toast({ title: "No active clip", description: "Zones are stored per processed clip.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await api.saveZones(activeVideoId, zones);
      toast({ title: "Zones updated", description: "Zone analytics recomputed from stored trajectories." });
    } catch (e) {
      toast({ title: "Save failed", description: e instanceof Error ? e.message : "", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const resetZones = () => {
    if (dataset) setZones(dataset.zones.map((z) => ({ ...z })));
  };

  if (!settings) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-[11px] text-[#5A6B85]">
        {useDashboard.getState().backendOnline ? "loading settings…" : "backend offline — settings unavailable"}
      </div>
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 lg:grid-cols-2">
      <Panel
        title="DETECTION & TRACKING"
        accent="#00D9FF"
        actions={<Chip color={health?.yolo ? "#39FF88" : "#FF9F43"}>{health?.detector ?? "—"}</Chip>}
      >
        <div className="flex flex-col gap-3.5">
          <div>
            <div className="flex items-center justify-between">
              <label className="text-[10px] font-medium text-[#B9C6DB]">Detector model</label>
              <Chip color={settings.yolo_model === "yolo11s" ? "#39FF88" : "#FF9F43"}>
                {settings.yolo_model === "yolo11s" ? "MAX POWER" : "FAST"}
              </Chip>
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              {["yolo11s", "yolo11n"].map((m) => (
                <button
                  key={m}
                  onClick={() => saveSettings({ yolo_model: m })}
                  className={`rounded-md border px-2 py-1.5 text-[10px] font-semibold transition-all ${
                    settings.yolo_model === m
                      ? "border-[#00D9FF66] bg-[#00D9FF14] text-[#00D9FF]"
                      : "border-[#1B2942] bg-[#0B1424] text-[#6B7C97] hover:text-[#B9C6DB]"
                  }`}
                >
                  {m === "yolo11s" ? "YOLOv11s — max power" : "YOLOv11n — fastest"}
                </button>
              ))}
            </div>
            <p className="mt-0.5 text-[9px] text-[#5A6B85]">
              s-model: far more accurate on small / fast objects (slower processing)
            </p>
          </div>
          <SliderField
            label="Detection confidence" value={settings.det_confidence}
            min={0.1} max={0.9} step={0.05} format={(v) => v.toFixed(2)}
            onSave={(v) => saveSettings({ det_confidence: v })}
            hint="YOLO confidence floor for accepted detections"
          />
          <SliderField
            label="Inference size (px)" value={settings.yolo_imgsz}
            min={320} max={960} step={32}
            onSave={(v) => saveSettings({ yolo_imgsz: v })}
            hint="lower = faster, higher = more accurate small objects"
          />
          <SliderField
            label="Missed-frame bridge" value={settings.active_max_missed_frames}
            min={1} max={6} step={1}
            onSave={(v) => saveSettings({ active_max_missed_frames: v })}
            hint="dropped detections an active track survives before identity loss"
          />
          <SliderField
            label="Analysis stride" value={settings.analysis_stride}
            min={1} max={6} step={1}
            onSave={(v) => saveSettings({ analysis_stride: v })}
            hint="analyse every Nth frame (boxes are motion-interpolated between)"
          />
          <SliderField
            label="Scene scale (px per meter)" value={settings.pixels_per_meter}
            min={10} max={120} step={1}
            onSave={(v) => saveSettings({ pixels_per_meter: v })}
            hint="camera calibration used for all m/s + km/h figures"
          />
          <SliderField
            label="Speed alert (m/s)" value={settings.speed_alert_mps}
            min={1} max={12} step={0.2} format={(v) => v.toFixed(1)}
            onSave={(v) => saveSettings({ speed_alert_mps: v })}
            hint="raises a speeding event above this speed"
          />
          <SliderField
            label="Loiter idle speed (m/s)" value={settings.loiter_speed_mps}
            min={0.05} max={1.5} step={0.05} format={(v) => v.toFixed(2)}
            onSave={(v) => saveSettings({ loiter_speed_mps: v })}
            hint="net-drift below this counts as loitering"
          />
          <SliderField
            label="Loiter min time (s)" value={settings.loiter_min_seconds}
            min={1} max={12} step={0.5} format={(v) => v.toFixed(1)}
            onSave={(v) => saveSettings({ loiter_min_seconds: v })}
            hint="idle duration before a loitering event fires"
          />
          <SliderField
            label="Trail length (frames)" value={settings.trail_length_frames}
            min={0} max={120} step={5}
            onSave={(v) => saveSettings({ trail_length_frames: v })}
            hint="motion path drawn behind each track"
          />
          <p className="text-[9.5px] leading-relaxed text-[#5A6B85]">
            These parameters drive the <span className="text-[#00D9FF]">next processing run</span>. To re-run the demo
            clip with new parameters use the demo regenerate button below.
          </p>
          <button
            onClick={() => void api.regenerateDemo()}
            className="flex w-fit items-center gap-2 rounded-md border border-[#00D9FF44] bg-[#00D9FF12] px-3 py-1.5 text-[10.5px] font-semibold text-[#00D9FF] transition-colors hover:bg-[#00D9FF22]"
          >
            <RotateCcw size={12} /> Re-process demo clip
          </button>
        </div>
      </Panel>

      <Panel
        title="ZONE GEOMETRY"
        accent="#FF9F43"
        actions={<Chip color="#8493A8">normalised 0-1 coordinates</Chip>}
      >
        <div className="flex flex-col gap-2.5">
          {zones.map((z, i) => (
            <div key={z.id} className="rounded-md border border-[#14213A] bg-[#0B1424]/70 px-3 py-2.5" style={{ borderLeft: `3px solid ${z.color}` }}>
              <div className="flex items-center justify-between">
                <input
                  value={z.name}
                  onChange={(e) => setZones((zs) => zs.map((zz, j) => j === i ? { ...zz, name: e.target.value } : zz))}
                  className="argus-chip w-28 bg-transparent text-[11px] font-bold tracking-[0.12em] outline-none"
                  style={{ color: z.color }}
                  aria-label={`Zone ${z.id} name`}
                />
                <button
                  onClick={() => setZones((zs) => zs.filter((_, j) => j !== i))}
                  className="text-[#5A6B85] transition-colors hover:text-[#FF4655]"
                  aria-label={`Delete zone ${z.id}`}
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2">
                {(["x", "y", "w", "h"] as const).map((k) => (
                  <label key={k} className="text-[9px] uppercase tracking-wider text-[#5A6B85]">
                    {k}
                    <input
                      type="number" min={0} max={1} step={0.01} value={z[k]}
                      onChange={(e) => setZones((zs) => zs.map((zz, j) =>
                        j === i ? { ...zz, [k]: Math.max(0, Math.min(1, parseFloat(e.target.value) || 0)) } : zz))}
                      className="argus-num mt-0.5 w-full rounded border border-[#1B2942] bg-[#080F1C] px-1.5 py-1 text-[10.5px] text-[#EAF2FF] outline-none focus:border-[#00D9FF55]"
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
          <button
            onClick={() => setZones((zs) => [...zs, {
              id: String.fromCharCode(65 + zs.length),
              name: `ZONE ${String.fromCharCode(65 + zs.length)}`,
              x: 0.35, y: 0.35, w: 0.2, h: 0.25, color: "#00D9FF",
            }])}
            className="w-fit rounded-md border border-[#1B2942] bg-[#0B1424] px-3 py-1.5 text-[10.5px] text-[#8493A8] transition-colors hover:border-[#00D9FF55] hover:text-[#00D9FF]"
          >
            + add zone
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={saveZones}
              disabled={saving}
              className="flex items-center gap-2 rounded-md border border-[#39FF8850] bg-[#39FF8815] px-3 py-1.5 text-[10.5px] font-semibold text-[#39FF88] transition-colors hover:bg-[#39FF8825] disabled:opacity-50"
            >
              <Save size={12} /> {saving ? "saving…" : "Save & recompute analytics"}
            </button>
            <button
              onClick={resetZones}
              className="rounded-md border border-[#1B2942] px-3 py-1.5 text-[10.5px] text-[#8493A8] transition-colors hover:text-[#EAF2FF]"
            >
              reset
            </button>
          </div>
          <p className="text-[9.5px] leading-relaxed text-[#5A6B85]">
            Zone stats, crossings and occupancy are recomputed from stored trajectories — no re-detection needed.
          </p>
        </div>
      </Panel>
    </div>
  );
}

function SliderField({ label, value, min, max, step, format, onSave, hint }: {
  label: string; value: number; min: number; max: number; step: number;
  format?: (v: number) => string;
  onSave: (v: number) => void; hint: string;
}) {
  // local override while dragging; falls back to the server value after save
  const [override, setOverride] = useState<number | null>(null);
  const shown = override ?? value;
  const fmt = format ?? ((v: number) => String(v));
  const pct = ((shown - min) / (max - min)) * 100;
  return (
    <div>
      <div className="flex items-center justify-between">
        <label className="text-[10px] font-medium text-[#B9C6DB]">{label}</label>
        <span className="argus-num text-[11px] font-bold text-[#00D9FF]">{fmt(shown)}</span>
      </div>
      <input
        type="range" min={min} max={max} step={step} value={shown}
        onChange={(e) => setOverride(parseFloat(e.target.value))}
        onPointerUp={() => { onSave(shown); setOverride(null); }}
        onKeyUp={(e) => { if (e.key === "Enter") { onSave(shown); setOverride(null); } }}
        className="argus-range mt-1 w-full"
        style={{ background: `linear-gradient(90deg,#00D9FF ${pct}%, #16223A ${pct}%)` }}
        aria-label={label}
      />
      <p className="mt-0.5 text-[9px] text-[#5A6B85]">{hint}</p>
    </div>
  );
}
