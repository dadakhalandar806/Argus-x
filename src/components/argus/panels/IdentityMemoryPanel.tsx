"use client";
/**
 * Panel 2: IDENTITY MEMORY — the tracker's long-horizon memory bank, live.
 *
 * Everything here is derived from the real tracking dataset:
 *  - IN FRAME   : identities visible at the current playhead
 *  - REMEMBERED : identities that vanished but are still inside the
 *                 identity-memory window (max_lost_seconds) — shown with a
 *                 live countdown of their remaining retention
 *  - RESTORED   : identity recoveries that already happened at or before the
 *                 playhead, including clothing-change (head-signature) matches
 */
import { useMemo } from "react";
import { BrainCircuit, RefreshCcw, Shirt, UserRound, TimerReset } from "lucide-react";
import { useDashboard, useVisibleDataset } from "@/store/dashboard";
import { Panel, Chip, EmptyState } from "../common";
import { AnimatedNumber } from "@/hooks/useAnimatedNumber";

interface MemRow {
  id: number;
  cls: string;
  color: string;
  until: number;   // memory expiry time
  remaining: number;
}

export function IdentityMemoryPanel() {
  const dataset = useVisibleDataset();
  const currentTime = useDashboard((s) => s.currentTime);
  const selectTrack = useDashboard((s) => s.selectTrack);
  const selectedTrackId = useDashboard((s) => s.selectedTrackId);
  const requestSeek = useDashboard((s) => s.requestSeek);

  const model = useMemo(() => {
    if (!dataset) return null;
    const maxLost = dataset.settings_snapshot.max_lost_seconds ?? 15;
    const t = currentTime;

    // live identities at the playhead
    const frame = dataset.frames.length
      ? (() => {
          let lo = 0, hi = dataset.frames.length - 1;
          if (t < dataset.frames[0].t) return null;
          while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (dataset.frames[mid].t <= t) lo = mid;
            else hi = mid - 1;
          }
          return dataset.frames[lo];
        })()
      : null;
    const live = frame?.objects ?? [];

    // remembered: vanished recently, still inside the memory window
    const lastRecoveryBefore = new Map<number, number>();
    for (const r of dataset.recoveries) {
      if (r.t <= t) lastRecoveryBefore.set(r.track_id, r.t);
    }
    const remembered: MemRow[] = [];
    for (const tr of dataset.tracks) {
      if (tr.first_t > t) continue;
      const restoredAt = lastRecoveryBefore.get(tr.id);
      const vanishedAt = restoredAt && restoredAt > tr.last_t ? restoredAt : tr.last_t;
      if (vanishedAt < t && t <= vanishedAt + maxLost) {
        remembered.push({
          id: tr.id, cls: tr.class, color: tr.color,
          until: vanishedAt + maxLost, remaining: vanishedAt + maxLost - t,
        });
      }
    }
    remembered.sort((a, b) => a.remaining - b.remaining);

    const restored = dataset.recoveries
      .filter((r) => r.t <= t)
      .slice(-4)
      .reverse();
    const shiftsAhead = dataset.recoveries.filter((r) => r.t > t && r.appearance_shift).length;

    return { live, remembered, restored, maxLost, shiftsAhead };
  }, [dataset, currentTime]);

  if (!dataset || !model) {
    return (
      <Panel title="IDENTITY MEMORY" className="min-h-[170px]">
        <EmptyState
          icon={<BrainCircuit size={20} />}
          title="Memory bank offline"
          hint="The identity memory view activates once the CV engine delivers tracking data."
        />
      </Panel>
    );
  }

  const { live, remembered, restored, maxLost, shiftsAhead } = model;

  return (
    <Panel
      title="IDENTITY MEMORY"
      accent="#B388FF"
      actions={
        <Chip color="#B388FF">
          {live.length} live · {remembered.length} held
        </Chip>
      }
    >
      <div className="flex min-h-0 flex-col gap-2">
        {/* headline counters */}
        <div className="grid grid-cols-3 gap-1.5">
          <div className="rounded-md border border-[#14213A] bg-[#0B1424]/70 px-2 py-1.5">
            <div className="text-[8.5px] font-medium uppercase tracking-[0.14em] text-[#5A6B85]">In frame</div>
            <div className="argus-num mt-0.5 text-[15px] font-bold text-[#39FF88]">
              <AnimatedNumber value={live.length} />
            </div>
          </div>
          <div className="rounded-md border border-[#14213A] bg-[#0B1424]/70 px-2 py-1.5">
            <div className="text-[8.5px] font-medium uppercase tracking-[0.14em] text-[#5A6B85]">Remembered</div>
            <div className="argus-num mt-0.5 text-[15px] font-bold text-[#B388FF]">
              <AnimatedNumber value={remembered.length} />
            </div>
          </div>
          <div className="rounded-md border border-[#14213A] bg-[#0B1424]/70 px-2 py-1.5">
            <div className="text-[8.5px] font-medium uppercase tracking-[0.14em] text-[#5A6B85]">Restored</div>
            <div className="argus-num mt-0.5 text-[15px] font-bold text-[#00D9FF]">
              <AnimatedNumber value={dataset.recoveries.filter((r) => r.t <= currentTime).length} />
            </div>
          </div>
        </div>

        {/* remembered identities with retention countdown */}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#5A6B85]">
              <TimerReset size={10} className="text-[#B388FF]" /> Memory bank ({maxLost}s retention)
            </span>
          </div>
          {remembered.length === 0 ? (
            <div className="rounded-md border border-[#14213A] bg-[#080F1C] px-2 py-2 text-center text-[10px] text-[#3D4E6E]">
              bank empty — every vanished identity has expired or been restored
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {remembered.map((m) => (
                <button
                  key={m.id}
                  onClick={() => requestSeek(Math.max(0, m.until - maxLost))}
                  className="group rounded-md border border-[#14213A] bg-[#0B1424]/70 px-2 py-1 text-left transition-colors hover:border-[#2A4066]"
                  title={`Identity #${m.id} vanished — held in memory for ${m.remaining.toFixed(1)}s more`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-sm" style={{ background: m.color, boxShadow: `0 0 6px ${m.color}70` }} />
                    <span className="argus-chip text-[10px] font-semibold" style={{ color: m.color }}>
                      {m.cls.toUpperCase()} #{String(m.id).padStart(2, "0")}
                    </span>
                    <span className="ml-auto flex items-center gap-1 text-[9px] text-[#8493A8]">
                      remembering
                      <span className="argus-num font-bold text-[#B388FF]">{m.remaining.toFixed(1)}s</span>
                    </span>
                  </div>
                  <div className="mt-1 h-0.5 w-full overflow-hidden rounded-full bg-[#152238]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(2, (m.remaining / maxLost) * 100)}%`,
                        background: m.color,
                        boxShadow: `0 0 6px ${m.color}80`,
                      }}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* restored events */}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#5A6B85]">
              <RefreshCcw size={10} className="text-[#00D9FF]" /> Restored identities
            </span>
            {shiftsAhead > 0 && (
              <span className="flex items-center gap-1 text-[8.5px] text-[#FF9F43]" title="Upcoming clothing-change recoveries later in the clip">
                <Shirt size={9} /> {shiftsAhead} appearance shift{shiftsAhead > 1 ? "s" : ""} ahead
              </span>
            )}
          </div>
          {restored.length === 0 ? (
            <div className="rounded-md border border-[#14213A] bg-[#080F1C] px-2 py-2 text-center text-[10px] text-[#3D4E6E]">
              no identity restorations yet — scrub past an occlusion to watch one
            </div>
          ) : (
            <div className="flex flex-col gap-1">
              {restored.map((r, i) => {
                const tr = dataset.tracks.find((tk) => tk.id === r.track_id);
                const color = tr?.color ?? "#00D9FF";
                const selected = selectedTrackId === r.track_id;
                return (
                  <button
                    key={`${r.track_id}-${r.t}-${i}`}
                    onClick={() => { selectTrack(selected ? null : r.track_id); requestSeek(Math.max(0, r.t - 0.6)); }}
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-left transition-colors ${
                      selected ? "border-[#00D9FF66] bg-[#00D9FF12]" : "border-[#14213A] bg-[#0B1424]/70 hover:border-[#2A4066]"
                    }`}
                  >
                    <UserRound size={11} className="shrink-0" style={{ color }} />
                    <span className="argus-chip text-[10px] font-semibold" style={{ color }}>
                      #{String(r.track_id).padStart(2, "0")}
                    </span>
                    {r.appearance_shift ? (
                      <span className="flex items-center gap-0.5 rounded border border-[#FF9F4355] bg-[#FF9F4316] px-1 py-px text-[8.5px] font-bold uppercase tracking-wider text-[#FF9F43]">
                        <Shirt size={8} /> same face, new clothes
                      </span>
                    ) : (
                      <span className="text-[8.5px] uppercase tracking-wider text-[#5A6B85]">re-locked</span>
                    )}
                    <span className="argus-num ml-auto text-[9px] text-[#8493A8]">
                      {r.gap_s.toFixed(1)}s · {(r.score * 100).toFixed(0)}%
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
