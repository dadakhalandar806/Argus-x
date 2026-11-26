"use client";
/** Reports: clip summary + downloadable exports (JSON dataset / CSV tracks). */
import { Download, FileJson, FileSpreadsheet, Activity } from "lucide-react";
import { useDashboard, useVisibleDataset } from "@/store/dashboard";
import { formatShortTime } from "@/lib/api";
import { detectorLabel } from "@/lib/labels";
import { Panel, Chip, EmptyState } from "../common";

function download(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function ReportsView() {
  const dataset = useVisibleDataset();
  const activeVideoId = useDashboard((s) => s.activeVideoId);

  if (!dataset) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <Panel title="REPORTS" className="w-full max-w-xl">
          <EmptyState icon={<Activity size={22} />} title="No analysed clip selected" />
        </Panel>
      </div>
    );
  }

  const t = dataset.totals;
  const alerts = dataset.events.filter((e) => e.severity !== "info").slice(-12).reverse();

  const exportJson = () => {
    download(`${dataset.video.id}-argus-report.json`, JSON.stringify({
      video: dataset.video, totals: dataset.totals, zones: dataset.zone_stats,
      tracks: dataset.tracks.map(({ trajectory: _tr, ...rest }) => rest),
      events: dataset.events, recoveries: dataset.recoveries,
    }, null, 2), "application/json");
  };

  const exportCsv = () => {
    const header = "track_id,class,status,first_t,last_t,appearances,recovery_attempts,identity_confidence,avg_speed_mps,max_speed_mps";
    const rows = dataset.tracks.map((tr) =>
      [tr.id, tr.class, tr.status, tr.first_t, tr.last_t, tr.appearances,
       tr.recovery_attempts, tr.identity_confidence, tr.avg_speed_mps, tr.max_speed_mps].join(","));
    download(`${dataset.video.id}-tracks.csv`, [header, ...rows].join("\n"), "text/csv");
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-3 overflow-y-auto p-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard label="Clip" value={dataset.video.name} sub={`${dataset.video.duration.toFixed(0)}s · ${dataset.video.fps.toFixed(0)} fps · ${dataset.video.num_frames} frames`} />
        <SummaryCard label="Detector" value={detectorLabel(dataset.video.detector)} sub={`stride ${dataset.video.stride} · ${dataset.video.analyzed_frames} analysed frames · ${dataset.video.processing_seconds.toFixed(0)}s processing`} />
        <SummaryCard label="Unique identities" value={String(t.total_objects)} sub={`${t.people} persons · ${t.vehicles} vehicles · ${t.bicycles} bicycles`} />
        <SummaryCard label="Identity recovery" value={String(t.recovered_identities)} sub={`${t.lost_tracks} lost-track events · ${t.alerts_triggered} alerts`} />
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Panel title="EVENT LOG (latest alerts)" accent="#FF4655">
          {alerts.length === 0 ? (
            <p className="py-4 text-center text-[11px] text-[#3D4E6E]">no alerts recorded</p>
          ) : (
            <div className="argus-scroll flex max-h-[260px] flex-col gap-1.5 overflow-y-auto pr-1">
              {alerts.map((ev, i) => (
                <div key={`${ev.type}-${ev.t}-${i}`} className="flex items-center gap-2 rounded-md border border-[#14213A] bg-[#0B1424]/70 px-2.5 py-1.5">
                  <Chip color={ev.severity === "alert" ? "#FF4655" : "#FF9F43"}>{ev.type}</Chip>
                  <span className="argus-num text-[9.5px] text-[#5A6B85]">{formatShortTime(ev.t)}</span>
                  <span className="min-w-0 flex-1 truncate text-[10.5px] text-[#B9C6DB]">{ev.message}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="EXPORTS" accent="#00D9FF">
          <div className="flex flex-col gap-2">
            <ExportRow
              icon={<FileJson size={15} className="text-[#00D9FF]" />}
              title="Full analytics report (JSON)"
              sub="totals, tracks, events, recoveries, zone stats"
              onClick={exportJson}
            />
            <ExportRow
              icon={<FileSpreadsheet size={15} className="text-[#39FF88]" />}
              title="Track table (CSV)"
              sub="one row per unique identity with re-id stats"
              onClick={exportCsv}
            />
            <div className="mt-1 flex items-center gap-2 rounded-md border border-[#14213A] bg-[#0B1424]/70 px-3 py-2 text-[10px] text-[#5A6B85]">
              <Download size={12} className="text-[#8493A8]" />
              Reports are generated exclusively from processed tracking output — demo clips are labelled as simulated.
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="ZONE SUMMARY" accent="#FF9F43">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
          {Object.entries(dataset.zone_stats).map(([id, z]) => (
            <div key={id} className="rounded-md border border-[#14213A] bg-[#0B1424]/70 px-3 py-2" style={{ borderLeft: `3px solid ${z.color}` }}>
              <div className="argus-chip text-[10px] font-bold tracking-[0.14em]" style={{ color: z.color }}>{z.name}</div>
              <div className="argus-num mt-1 text-[10.5px] text-[#B9C6DB]">
                entered {z.entered} · exited {z.exited} · peak {z.peak}
              </div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}

function SummaryCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="argus-panel px-3.5 py-3">
      <div className="text-[8.5px] font-medium uppercase tracking-[0.18em] text-[#5A6B85]">{label}</div>
      <div className="mt-1.5 truncate font-[family-name:var(--font-display)] text-[14px] font-bold text-[#EAF2FF]">{value}</div>
      <div className="mt-0.5 truncate text-[9.5px] text-[#5A6B85]">{sub}</div>
    </div>
  );
}

function ExportRow({ icon, title, sub, onClick }: {
  icon: React.ReactNode; title: string; sub: string; onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-3 rounded-md border border-[#14213A] bg-[#0B1424]/70 px-3 py-2.5 text-left transition-colors hover:border-[#00D9FF55]"
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-md border border-[#1B2942] bg-[#0B1424]">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[11.5px] font-semibold text-[#EAF2FF]">{title}</p>
        <p className="text-[9.5px] text-[#5A6B85]">{sub}</p>
      </div>
      <Download size={14} className="text-[#00D9FF]" />
    </button>
  );
}
