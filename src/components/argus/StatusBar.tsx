"use client";
/** Slim global status strip. */
import { Cpu, HardDrive, Workflow, ShieldCheck } from "lucide-react";
import { useDashboard } from "@/store/dashboard";
import { detectorLabelShort } from "@/lib/labels";

export function StatusBar() {
  const backendOnline = useDashboard((s) => s.backendOnline);
  const socketConnected = useDashboard((s) => s.socketConnected);
  const health = useDashboard((s) => s.health);
  const systemStats = useDashboard((s) => s.systemStats);
  const dataset = useDashboard((s) => s.dataset);

  return (
    <footer className="flex h-8 shrink-0 items-center gap-4 border-t border-[#14213A] bg-[#070C16]/90 px-4 text-[9.5px] text-[#5A6B85]">
      <span className="argus-chip font-semibold tracking-[0.14em] text-[#3D4E6E]">
        ARGUS-X <span className="text-[#00D9FF]">v1.0</span> · CV LAB CONSOLE
      </span>
      <span className="flex items-center gap-1.5">
        <ShieldCheck size={11} className={backendOnline ? "text-[#39FF88]" : "text-[#FF4655]"} />
        {backendOnline ? `CV engine ${health?.version ?? ""} online` : "CV engine offline"}
      </span>
      {systemStats && (
        <>
          <span className="hidden items-center gap-1.5 md:flex">
            <Cpu size={11} /> cpu <span className="argus-num text-[#8493A8]">{systemStats.cpu.toFixed(0)}%</span>
          </span>
          <span className="hidden items-center gap-1.5 md:flex">
            <HardDrive size={11} /> mem <span className="argus-num text-[#8493A8]">{systemStats.mem.toFixed(0)}%</span>
          </span>
          <span className="hidden items-center gap-1.5 lg:flex">
            <Workflow size={11} /> jobs <span className="argus-num text-[#8493A8]">{systemStats.jobs_active}</span>
          </span>
        </>
      )}
      <span className="ml-auto hidden xl:inline">
        {dataset
          ? `${detectorLabelShort(dataset.video.detector)} · ${dataset.video.analyzed_frames} analysed frames · stride ${dataset.video.stride}`
          : "no dataset loaded"}
      </span>
      <span className={socketConnected ? "text-[#00D9FF]" : "text-[#FF9F43]"}>
        {socketConnected ? "SOCKET LINK ACTIVE" : "socket link down"}
      </span>
    </footer>
  );
}
