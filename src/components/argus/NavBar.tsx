"use client";
/** Primary navigation pills + active feed selector. */
import { Radio, UploadCloud, Fingerprint, FileText, Settings2 } from "lucide-react";
import { useDashboard, type ViewId } from "@/store/dashboard";
import { formatShortTime } from "@/lib/api";

const NAV: { id: ViewId; label: string; icon: React.ReactNode }[] = [
  { id: "live", label: "Live Monitoring", icon: <Radio size={13} /> },
  { id: "upload", label: "Video Upload", icon: <UploadCloud size={13} /> },
  { id: "recovery", label: "Identity Recovery", icon: <Fingerprint size={13} /> },
  { id: "reports", label: "Reports", icon: <FileText size={13} /> },
  { id: "settings", label: "Settings", icon: <Settings2 size={13} /> },
];

export function NavBar() {
  const view = useDashboard((s) => s.view);
  const setView = useDashboard((s) => s.setView);
  const videos = useDashboard((s) => s.videos);
  const activeVideoId = useDashboard((s) => s.activeVideoId);
  const setActiveVideo = useDashboard((s) => s.setActiveVideo);
  const dataset = useDashboard((s) => s.dataset);
  const currentTime = useDashboard((s) => s.currentTime);

  const readyVideos = videos.filter((v) => v.status === "ready");

  return (
    <nav className="relative z-10 flex h-11 shrink-0 items-center gap-1.5 border-b border-[#14213A] bg-[#070C16]/80 px-3 backdrop-blur">
      {NAV.map((item) => {
        const active = view === item.id;
        return (
          <button
            key={item.id}
            onClick={() => setView(item.id)}
            className={`argus-chip flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[10px] font-semibold tracking-[0.1em] transition-all ${
              active
                ? "border border-[#00D9FF55] bg-[#00D9FF14] text-[#00D9FF] shadow-[0_0_12px_rgba(0,217,255,0.15)]"
                : "border border-transparent text-[#6B7C97] hover:bg-[#101A2A] hover:text-[#B9C6DB]"
            }`}
            aria-current={active ? "page" : undefined}
          >
            {item.icon}
            <span className="hidden md:inline">{item.label}</span>
          </button>
        );
      })}

      <div className="ml-auto flex items-center gap-2">
        {dataset && (
          <span className="argus-num hidden text-[10px] text-[#5A6B85] xl:inline">
            {formatShortTime(currentTime)} / {formatShortTime(dataset.video.duration)}
          </span>
        )}
        <span className="hidden text-[9px] uppercase tracking-[0.16em] text-[#5A6B85] sm:inline">feed</span>
        <select
          value={activeVideoId ?? ""}
          onChange={(e) => setActiveVideo(e.target.value || null)}
          className="max-w-[190px] rounded-md border border-[#1B2942] bg-[#0B1424] px-2 py-1 text-[10px] text-[#B9C6DB] outline-none focus:border-[#00D9FF55]"
          aria-label="Select processed feed"
        >
          {readyVideos.length === 0 && <option value="">no processed feeds</option>}
          {readyVideos.map((v) => (
            <option key={v.id} value={v.id}>
              {v.mode === "demo" ? "[DEMO] " : ""}{v.name}
            </option>
          ))}
        </select>
      </div>
    </nav>
  );
}
