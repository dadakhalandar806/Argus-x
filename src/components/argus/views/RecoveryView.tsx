"use client";
/** Identity Recovery console: lost/recovered events + re-id configuration. */
import { useEffect, useState } from "react";
import { RefreshCcw, MemoryStick, ShieldCheck, Fingerprint } from "lucide-react";
import { useDashboard, useVisibleDataset } from "@/store/dashboard";
import { api, formatShortTime } from "@/lib/api";
import { Panel, Chip, ConfidenceBar, EmptyState } from "../common";
import { toast } from "@/hooks/use-toast";
import type { ArgusSettings } from "@/lib/types";

export function RecoveryView() {
  const dataset = useVisibleDataset();
  const requestSeek = useDashboard((s) => s.requestSeek);
  const setView = useDashboard((s) => s.setView);
  const [settings, setSettings] = useState<ArgusSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.settings().then(setSettings).catch(() => undefined);
  }, []);

  const save = async (patch: Partial<ArgusSettings>) => {
    setSaving(true);
    try {
      const next = await api.saveSettings(patch);
      setSettings(next);
      toast({ title: "Re-id parameters saved", description: "Applies to future processing runs." });
    } catch (e) {
      toast({ title: "Save failed", description: e instanceof Error ? e.message : "", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const recoveries = dataset?.recoveries ?? [];
  const tracksById = new Map((dataset?.tracks ?? []).map((t) => [t.id, t]));
  const shiftCount = recoveries.filter((r) => r.appearance_shift).length;

  return (
    <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 lg:grid-cols-[1fr_320px]">
      <Panel
        title="IDENTITY RECOVERY EVENTS"
        accent="#B388FF"
        actions={
          <div className="flex items-center gap-1.5">
            {shiftCount > 0 && <Chip color="#FF9F43">{shiftCount} × clothing change</Chip>}
            <Chip color="#B388FF">{recoveries.length} recoveries</Chip>
          </div>
        }
        bodyClassName="flex flex-col min-h-0"
      >
        {!dataset || recoveries.length === 0 ? (
          <EmptyState
            icon={<Fingerprint size={22} />}
            title="No identity recoveries recorded"
            hint="Recoveries appear when a lost object is re-matched by appearance after a disappearance."
          />
        ) : (
          <div className="argus-scroll -mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 pr-1.5">
            {recoveries.map((r, i) => {
              const track = tracksById.get(r.track_id);
              const color = track?.color ?? "#B388FF";
              return (
                <button
                  key={`${r.track_id}-${r.t}-${i}`}
                  onClick={() => { requestSeek(Math.max(0, r.t - 1)); setView("live"); }}
                  className="flex items-center gap-3 rounded-md border border-[#14213A] bg-[#0B1424]/70 px-3 py-2.5 text-left transition-colors hover:border-[#2A4066]"
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
                    style={{ background: `${color}14`, color, boxShadow: `inset 0 0 0 1px ${color}35` }}
                  >
                    <RefreshCcw size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11.5px] font-semibold" style={{ color }}>
                        {track ? `${track.class.toUpperCase()} ID: ${String(r.track_id).padStart(2, "0")}` : `Track #${r.track_id}`}
                      </span>
                      <Chip color="#00D9FF">RE-IDENTIFIED</Chip>
                      {r.appearance_shift && (
                        <span className="rounded border border-[#FF9F4355] bg-[#FF9F4316] px-1.5 py-px text-[8.5px] font-bold uppercase tracking-wider text-[#FF9F43]">
                          same face · new clothes
                        </span>
                      )}
                      {r.deferred && (
                        <span className="rounded border border-[#B388FF55] bg-[#B388FF16] px-1.5 py-px text-[8.5px] font-bold uppercase tracking-wider text-[#B388FF]">
                          deferred head match
                        </span>
                      )}
                      <span className="argus-num text-[10px] text-[#8493A8]">t = {formatShortTime(r.t)}</span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <div className="flex h-1.5 w-40 overflow-hidden rounded-full bg-[#152238]">
                        <div className="h-full bg-[#5A6B85]" style={{ width: "38%" }} />
                        <div className="h-full flex-1 bg-[#00D9FF33]" />
                      </div>
                      <span className="argus-num text-[9.5px] text-[#8493A8]">
                        lost {r.gap_s.toFixed(1)}s
                      </span>
                    </div>
                    {r.parts && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                        {([
                          ["head", r.parts.head, "#00D9FF"],
                          ["torso", r.parts.body, "#39FF88"],
                          ["shape", r.parts.shape, "#B388FF"],
                          ["motion", r.parts.motion, "#FF9F43"],
                        ] as const).map(([k, v, c]) => (
                          <span key={k} className="flex items-center gap-1 text-[8.5px] uppercase tracking-wider text-[#5A6B85]">
                            {k}
                            <span className="h-1 w-10 overflow-hidden rounded-full bg-[#152238]">
                              <span className="block h-full rounded-full" style={{ width: `${Math.round(v * 100)}%`, background: c }} />
                            </span>
                            <span className="argus-num" style={{ color: c }}>{Math.round(v * 100)}%</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-[8.5px] uppercase tracking-[0.14em] text-[#5A6B85]">match score</div>
                    <ConfidenceBar value={r.score} color="#00D9FF" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Panel>

      <div className="flex flex-col gap-3">
        <Panel title="RE-ID ENGINE" accent="#39FF88">
          <div className="flex flex-col gap-2 text-[10.5px] leading-relaxed text-[#8493A8]">
            <p className="flex items-start gap-2">
              <MemoryStick size={14} className="mt-0.5 shrink-0 text-[#B388FF]" />
              <span className="min-w-0 flex-1">
                Tracks that vanish stay in an <span className="text-[#EAF2FF]">identity-memory bank</span> for
                <span className="argus-num text-[#00D9FF]"> {settings?.max_lost_seconds ?? 15}s</span>. Kalman prediction keeps rolling their expected position,
                and identities that leave the frame are retired so they can never steal a new arrival's ID.
              </span>
            </p>
            <p className="flex items-start gap-2">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-[#39FF88]" />
              <span className="min-w-0 flex-1">
                Reappearances are matched with a <span className="text-[#EAF2FF]">multi-cue signature</span> — a
                <span className="text-[#00D9FF]"> head-region descriptor</span> (clothing-proof identity anchor) + torso descriptor + body structure +
                motion plausibility. <span className="text-[#FF9F43]">Clothing changes keep the head signature intact</span>, so the same person is re-locked
                to the same ID. Matches below the confidence threshold are <span className="text-[#FF9F43]">never forced</span> — a new ID is issued instead.
              </span>
            </p>
            <p className="flex items-start gap-2">
              <RefreshCcw size={14} className="mt-0.5 shrink-0 text-[#00D9FF]" />
              <span className="min-w-0 flex-1">
                When someone re-enters <span className="text-[#EAF2FF]">legs-first</span> from behind an occluder, re-id waits until the head is visible
                (<span className="text-[#B388FF]">deferred identity resolution</span>) and then folds the temporary ID back into the remembered one.
              </span>
            </p>
            <p className="rounded-md border border-[#14213A] bg-[#0B1424]/70 p-2 text-[10px] text-[#5A6B85]">
              Note: this prototype uses histogram-based re-id (DeepSORT-style). It is not claimed to match
              learned-embedding (ReID-network) accuracy; thresholds are intentionally conservative.
            </p>
          </div>
        </Panel>

        <Panel title="RE-ID PARAMETERS" accent="#00D9FF">
          {settings && (
            <div className="flex flex-col gap-3">
              <SliderField
                label="Appearance threshold" value={settings.reid_similarity_threshold}
                min={0.1} max={0.9} step={0.02}
                onChange={(v) => setSettings({ ...settings, reid_similarity_threshold: v })}
                onSave={() => save({ reid_similarity_threshold: settings.reid_similarity_threshold })}
                hint="min cosine similarity to accept identity recovery"
              />
              <SliderField
                label="Head-signature gate" value={settings.reid_head_threshold}
                min={0.1} max={0.8} step={0.02}
                onChange={(v) => setSettings({ ...settings, reid_head_threshold: v })}
                onSave={() => save({ reid_head_threshold: settings.reid_head_threshold })}
                hint="min head-region similarity for identity recovery (hard gate)"
              />
              <SliderField
                label="Identity memory (s)" value={settings.max_lost_seconds}
                min={1} max={30} step={1}
                onChange={(v) => setSettings({ ...settings, max_lost_seconds: v })}
                onSave={() => save({ max_lost_seconds: settings.max_lost_seconds })}
                hint="how long a lost track stays recoverable"
              />
              <SliderField
                label="Motion gate (px)" value={settings.reid_max_motion_error_px}
                min={60} max={600} step={10}
                onChange={(v) => setSettings({ ...settings, reid_max_motion_error_px: v })}
                onSave={() => save({ reid_max_motion_error_px: settings.reid_max_motion_error_px })}
                hint="max position jump for a plausible re-entry"
              />
            </div>
          )}
          {saving && <p className="mt-2 text-[10px] text-[#00D9FF]">saving…</p>}
        </Panel>
      </div>
    </div>
  );
}

function SliderField({ label, value, min, max, step, onChange, onSave, hint }: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void; onSave: () => void; hint: string;
}) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <label className="text-[10px] font-medium text-[#B9C6DB]">{label}</label>
        <span className="argus-num text-[11px] font-bold text-[#00D9FF]">{value}</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          onPointerUp={onSave}
          onKeyUp={(e) => e.key === "Enter" && onSave()}
          className="argus-range w-full"
          style={{ background: `linear-gradient(90deg,#00D9FF ${((value - min) / (max - min)) * 100}%, #16223A ${((value - min) / (max - min)) * 100}%)` }}
        />
      </div>
      <p className="mt-0.5 text-[9px] text-[#5A6B85]">{hint}</p>
    </div>
  );
}
