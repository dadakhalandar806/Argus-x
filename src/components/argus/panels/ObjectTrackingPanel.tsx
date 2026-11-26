"use client";
/**
 * Panel 1: OBJECT TRACKING — who the tracker sees right now, who it still
 * HOLDS in identity memory while occluded, and which identities are mid-lock
 * (pending RE-ID confirmation).  Counts come from the real per-frame dataset;
 * the backend rewrites temp ids into their final identity, so every id shown
 * here exists in the track list.
 */
import { useMemo } from "react";
import { Users, Car, Bike, Boxes, Crosshair, Lock, TimerReset, SignalHigh } from "lucide-react";
import { useDashboard, useVisibleDataset, activeObjectsAt } from "@/store/dashboard";
import { Panel, Chip, EmptyState, ConfidenceBar } from "../common";
import { AnimatedNumber } from "@/hooks/useAnimatedNumber";
import { detectorLabelShort } from "@/lib/labels";
import type { TrackSummary } from "@/lib/types";

const CLASS_META = [
  { cls: "person", label: "People", icon: <Users size={13} />, color: "#39FF88" },
  { cls: "vehicle", label: "Vehicles", icon: <Car size={13} />, color: "#FF4655" },
  { cls: "bicycle", label: "Bicycles", icon: <Bike size={13} />, color: "#00D9FF" },
] as const;

function ClassRow({ icon, label, count, held, color }: {
  icon: React.ReactNode; label: string; count: number; held: number; color: string;
}) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-[#14213A] bg-[#0B1424]/70 px-2 py-1.5">
      <span className="flex h-6 w-6 items-center justify-center rounded" style={{ background: `${color}14`, color }}>
        {icon}
      </span>
      <span className="flex-1 text-[11px] font-medium text-[#B9C6DB]">{label}</span>
      {held > 0 && (
        <span
          className="argus-num rounded px-1 py-px text-[9px] font-semibold"
          style={{ color: "#B388FF", background: "#B388FF16", border: "1px solid #B388FF45" }}
          title={`${held} ${label.toLowerCase()} occluded — identity held in memory`}
        >
          +{held} held
        </span>
      )}
      <span className="argus-num w-6 text-right text-[14px] font-bold" style={{ color }}>
        <AnimatedNumber value={count} />
      </span>
    </div>
  );
}

export function ObjectTrackingPanel() {
  const dataset = useVisibleDataset();
  const currentTime = useDashboard((s) => s.currentTime);
  const selectTrack = useDashboard((s) => s.selectTrack);
  const selectedTrackId = useDashboard((s) => s.selectedTrackId);
  const requestSeek = useDashboard((s) => s.requestSeek);

  const live = activeObjectsAt(dataset, currentTime);

  const model = useMemo(() => {
    if (!dataset) return null;
    const t = currentTime;
    const visibleIds = new Set(live.map((o) => o.id));

    // identities inside their scene window but not visible right now:
    // occluded — the memory bank still holds them (same id on return)
    const held: TrackSummary[] = dataset.tracks.filter(
      (tr) => tr.first_t <= t && t <= tr.last_t && !visibleIds.has(tr.id),
    );
    const heldByCls: Record<string, number> = { person: 0, vehicle: 0, bicycle: 0 };
    for (const tr of held) {
      if (tr.class in heldByCls) heldByCls[tr.class]++;
    }

    // next re-lock event per held identity (for the "jump to re-lock" seek)
    const nextRelock = new Map<number, number>();
    for (const r of dataset.recoveries) {
      if (r.t > t && !nextRelock.has(r.track_id)) nextRelock.set(r.track_id, r.t);
    }

    const counts: Record<string, number> = { person: 0, vehicle: 0, bicycle: 0 };
    for (const o of live) {
      if (o.cls in counts) counts[o.cls]++;
    }
    const chips = [...live].sort((a, b) => a.id - b.id).slice(0, 12);
    const tmap = new Map<number, TrackSummary>();
    for (const tr of dataset.tracks) tmap.set(tr.id, tr);
    return { held, heldByCls, nextRelock, counts, chips, tmap };
  }, [dataset, currentTime, live]);

  if (!dataset || !model) {
    return (
      <Panel title="OBJECT TRACKING" className="min-h-[150px]">
        <EmptyState icon={<Boxes size={20} />} title="Awaiting tracking data"
          hint="Counts appear once the CV backend delivers a processed feed." />
      </Panel>
    );
  }

  const { held, heldByCls, nextRelock, counts, chips, tmap } = model;
  const pendingCount = chips.filter((o) => o.pending).length;
  const avgConf = chips.length
    ? chips.reduce((a, o) => a + o.conf, 0) / chips.length
    : 0;
  const ppm = dataset.settings_snapshot.pixels_per_meter ?? 30;

  const jumpToRelock = (tr: TrackSummary) => {
    const at = nextRelock.get(tr.id);
    requestSeek(Math.max(0, (at ?? tr.last_t) - 0.4));
  };

  return (
    <Panel
      title="OBJECT TRACKING"
      accent="#39FF88"
      actions={<Chip color="#39FF88"><Crosshair size={9} className="mr-0.5" /> LIVE</Chip>}
    >
      <div className="flex flex-col gap-1.5">
        {CLASS_META.map((m) => (
          <ClassRow key={m.cls} icon={m.icon} label={m.label} color={m.color}
            count={counts[m.cls]} held={heldByCls[m.cls]} />
        ))}

        <div className="mt-0.5 flex items-center justify-between rounded-md border border-[#14213A] bg-[#0B1424]/70 px-2 py-1.5">
          <span className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B85]">
            Unique identities (full clip)
          </span>
          <span className="argus-num text-[13px] font-bold text-[#EAF2FF]">{dataset.totals.total_objects}</span>
        </div>

        {/* active identities */}
        <div className="mt-1">
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[#5A6B85]">
              Active identities
            </span>
            {pendingCount > 0 && (
              <span className="flex items-center gap-0.5 text-[8.5px] font-semibold uppercase tracking-wider text-[#00D9FF]">
                <Lock size={8} /> {pendingCount} locking
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {chips.map((o) => {
              const track = tmap.get(o.id);
              const color = track?.color ?? "#39FF88";
              const selected = selectedTrackId === o.id;
              const pending = !!o.pending;
              return (
                <button
                  key={o.id}
                  onClick={() => selectTrack(selected ? null : o.id)}
                  className={`argus-chip rounded px-1.5 py-0.5 text-[9.5px] font-semibold transition-all ${selected ? "ring-1" : ""} ${pending ? "argus-lock-chip" : ""}`}
                  style={{
                    color: pending ? "#7BE9FF" : color,
                    background: pending ? "#00D9FF1C" : `${color}16`,
                    border: `1px ${pending ? "dashed" : "solid"} ${pending ? "#00D9FFAA" : `${color}45`}`,
                    ...(selected ? { boxShadow: `0 0 8px ${color}80` } : {}),
                  }}
                  title={pending
                    ? `Identity lock in progress — matching against the memory bank (${o.cls})`
                    : `${o.cls} #${o.id} — conf ${(o.conf * 100).toFixed(0)}%`}
                >
                  #{String(o.id).padStart(2, "0")}
                  {pending && <Lock size={7} className="ml-0.5 inline" />}
                </button>
              );
            })}
            {chips.length === 0 && (
              <span className="text-[10px] text-[#3D4E6E]">no objects in frame</span>
            )}
          </div>

          {/* live per-object rows: exactly what the tracker holds right now */}
          {chips.length > 0 && (
            <div className="mt-1.5 flex flex-col gap-1">
              {chips.slice(0, 6).map((o) => {
                const track = tmap.get(o.id);
                const color = track?.color ?? "#39FF88";
                const selected = selectedTrackId === o.id;
                const pending = !!o.pending;
                return (
                  <button
                    key={`row-${o.id}`}
                    onClick={() => selectTrack(selected ? null : o.id)}
                    className={`flex items-center gap-2 rounded-md border px-2 py-1 text-left transition-all ${
                      selected ? "border-[#00D9FF66] bg-[#00D9FF0F]" : "border-[#14213A] bg-[#0B1424]/70 hover:border-[#2A4066]"}`}
                    title={`${o.cls} #${o.id} — tracked at ${(o.speed / ppm).toFixed(1)} m/s`}
                  >
                    <span
                      className="argus-num rounded px-1 py-px text-[9.5px] font-bold"
                      style={{ color, background: `${color}14`, border: `1px solid ${color}40` }}
                    >
                      #{String(o.id).padStart(2, "0")}
                    </span>
                    <span className="w-[52px] shrink-0 text-[9px] font-semibold uppercase tracking-wider text-[#8493A8]">
                      {o.cls}
                    </span>
                    <span className="flex-1">
                      <ConfidenceBar value={o.conf} color={pending ? "#00D9FF" : color} />
                    </span>
                    <span className="argus-num w-11 shrink-0 text-right text-[9.5px] font-semibold text-[#B9C6DB]">
                      {(o.speed / ppm).toFixed(1)}<span className="text-[#5A6B85]"> m/s</span>
                    </span>
                    {track && track.recovery_attempts > 0 && (
                      <span
                        className="rounded px-1 py-px text-[8px] font-bold"
                        style={{ color: "#00D9FF", background: "#00D9FF14", border: "1px solid #00D9FF44" }}
                        title="identity was recovered by the memory bank at least once"
                      >
                        RE-ID
                      </span>
                    )}
                  </button>
                );
              })}
              {chips.length > 6 && (
                <p className="text-center text-[8.5px] text-[#3D4E6E]">+{chips.length - 6} more in frame</p>
              )}
            </div>
          )}
        </div>

        {/* identities held in memory while occluded */}
        {held.length > 0 && (
          <div className="mt-1">
            <div className="mb-1 flex items-center gap-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#8A7BD8]">
              <TimerReset size={10} /> Held in memory ({held.length})
            </div>
            <div className="flex flex-wrap gap-1">
              {held.slice(0, 8).map((tr) => (
                <button
                  key={tr.id}
                  onClick={() => jumpToRelock(tr)}
                  className="argus-chip rounded px-1.5 py-0.5 text-[9.5px] font-semibold opacity-70 transition-all hover:opacity-100"
                  style={{ color: tr.color, background: `${tr.color}0D`, border: `1px dashed ${tr.color}55` }}
                  title={`Occluded — identity ${tr.class} #${tr.id} is held in the memory bank. Click to jump to its re-lock moment.`}
                >
                  #{String(tr.id).padStart(2, "0")}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-1 flex items-center justify-between text-[9px] text-[#5A6B85]">
          <span className="flex items-center gap-1.5">
            <SignalHigh size={10} style={{ color: avgConf > 0.6 ? "#39FF88" : avgConf > 0.4 ? "#FF9F43" : "#FF4655" }} />
            Detector: <span className="text-[#8493A8]">{detectorLabelShort(dataset.video.detector)}</span>
            <span
              className="argus-num font-semibold"
              style={{ color: avgConf > 0.6 ? "#39FF88" : avgConf > 0.4 ? "#FF9F43" : "#FF4655" }}
              title="average detection confidence of the objects currently in frame"
            >
              {(avgConf * 100).toFixed(0)}% conf
            </span>
          </span>
          <button
            className="text-[#00D9FF] underline-offset-2 hover:underline"
            onClick={() => requestSeek(0)}
          >
            restart feed
          </button>
        </div>
      </div>
    </Panel>
  );
}
