"use client";
/** ARGUS-X top command bar. */
import { Eye, Settings2, Maximize, Activity, Crosshair, BellRing, Cpu } from "lucide-react";
import { useDashboard, useVisibleDataset } from "@/store/dashboard";
import { AnimatedNumber } from "@/hooks/useAnimatedNumber";
import { IconBtn, StatusDot } from "./common";
import { activeObjectsAt } from "@/store/dashboard";
import { detectorLabelShort } from "@/lib/labels";

function HeaderStat({ icon, label, value, color }: {
  icon: React.ReactNode; label: string; value: React.ReactNode; color: string;
}) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-[#14213A] bg-[#0B1424]/80 px-2.5 py-1">
      <span style={{ color }}>{icon}</span>
      <div className="leading-none">
        <div className="text-[8.5px] font-medium uppercase tracking-[0.14em] text-[#5A6B85]">{label}</div>
        <div className="argus-num mt-0.5 text-[12px] font-semibold" style={{ color }}>{value}</div>
      </div>
    </div>
  );
}

export function Header() {
  const health = useDashboard((s) => s.health);
  const backendOnline = useDashboard((s) => s.backendOnline);
  const socketConnected = useDashboard((s) => s.socketConnected);
  const dataset = useVisibleDataset();
  const currentTime = useDashboard((s) => s.currentTime);
  const systemStats = useDashboard((s) => s.systemStats);
  const setView = useDashboard((s) => s.setView);
  const job = useDashboard((s) => s.job);

  const liveObjects = activeObjectsAt(dataset, currentTime);
  const activeAlerts = dataset
    ? dataset.events.filter((e) => e.severity !== "info" && e.t <= currentTime).length
    : 0;
  const analyzedFps = job?.analyzed_fps ?? systemStats?.cpu != null ? undefined : undefined;

  const processing = job && job.stage !== "done" && job.stage !== "failed" && Date.now() - job.ts < 12000;

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  };

  return (
    <header className="relative z-20 flex h-14 shrink-0 items-center gap-3 border-b border-[#14213A] bg-[#070C16]/90 px-4 backdrop-blur">
      {/* logo */}
      <div className="flex items-center gap-2.5">
        <div className="argus-glow-cyan flex h-8 w-8 items-center justify-center rounded-lg border border-[#00D9FF55] bg-[#062028]">
          <Eye className="h-4.5 w-4.5 text-[#00D9FF]" size={18} strokeWidth={1.8} />
        </div>
        <div className="leading-tight">
          <div className="argus-text-glow font-[family-name:var(--font-display)] text-[16px] font-bold tracking-[0.18em] text-[#EAF2FF]">
            ARGUS<span className="text-[#00D9FF]">-X</span>
          </div>
          <div className="argus-chip text-[8px] font-medium tracking-[0.24em] text-[#5A6B85]">
            INTELLIGENT VIDEO ANALYTICS
          </div>
        </div>
      </div>

      <div className="mx-1 h-7 w-px bg-[#14213A]" />

      {/* system status */}
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1.5 rounded-md border border-[#39FF8835] bg-[#39FF880D] px-2 py-1">
          <StatusDot color={backendOnline ? "#39FF88" : "#FF4655"} />
          <span className="argus-chip text-[10px] font-semibold tracking-[0.12em]" style={{ color: backendOnline ? "#39FF88" : "#FF4655" }}>
            {backendOnline ? "OPERATIONAL" : "BACKEND OFFLINE"}
          </span>
        </div>
        <div className="hidden items-center gap-1.5 rounded-md border border-[#14213A] bg-[#0B1424]/80 px-2 py-1 lg:flex">
          <StatusDot color={socketConnected ? "#00D9FF" : "#FF9F43"} pulse={socketConnected} />
          <span className="argus-chip text-[10px] font-medium tracking-[0.1em] text-[#8493A8]">
            {socketConnected ? "LIVE LINK" : "LINK DOWN"}
          </span>
        </div>
      </div>

      <div className="ml-auto" />

      {/* counters */}
      <div className="hidden items-center gap-2 md:flex">
        <HeaderStat icon={<Crosshair size={13} />} label="Tracked Targets" value={<AnimatedNumber value={liveObjects.length} />} color="#39FF88" />
        <HeaderStat icon={<BellRing size={13} />} label="Active Alerts" value={<AnimatedNumber value={activeAlerts} />} color="#FF9F43" />
        <HeaderStat
          icon={<Activity size={13} />}
          label="Frame Analysis"
          value={processing ? `${job?.analyzed_fps?.toFixed(0) ?? "--"} fps` : `${(dataset?.video.fps ?? 25).toFixed(0)} fps`}
          color="#00D9FF"
        />
        <HeaderStat
          icon={<Cpu size={13} />}
          label="Processing"
          value={processing ? `${Math.round((job?.progress ?? 0) * 100)}%` : detectorLabelShort(health?.detector)}
          color="#B388FF"
        />
      </div>

      <div className="mx-1 h-7 w-px bg-[#14213A]" />

      <IconBtn aria-label="Settings" onClick={() => setView("settings")}>
        <Settings2 size={15} />
      </IconBtn>
      <IconBtn aria-label="Toggle fullscreen" onClick={toggleFullscreen}>
        <Maximize size={15} />
      </IconBtn>
    </header>
  );
}
