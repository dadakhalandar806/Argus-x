"use client";
/**
 * ARGUS-X — Intelligent Multi-Object Tracking & Identity Recovery System.
 * Surveillance command center: reference-image layout, real CV backend data.
 */
import { useEffect } from "react";
import { useBackend } from "@/hooks/useBackend";
import { useDashboard } from "@/store/dashboard";
import { api } from "@/lib/api";
import { getSocket } from "@/lib/socket";

import { Header } from "@/components/argus/Header";
import { NavBar } from "@/components/argus/NavBar";
import { StatusBar } from "@/components/argus/StatusBar";
import { VideoPanel } from "@/components/argus/video/VideoPanel";
import { ObjectTrackingPanel } from "@/components/argus/panels/ObjectTrackingPanel";
import { IdentityMemoryPanel } from "@/components/argus/panels/IdentityMemoryPanel";
import { SpeedPanel } from "@/components/argus/panels/SpeedPanel";
import { ObjectTypesPanel } from "@/components/argus/panels/ObjectTypesPanel";
import { UploadView } from "@/components/argus/views/UploadView";
import { RecoveryView } from "@/components/argus/views/RecoveryView";
import { ReportsView } from "@/components/argus/views/ReportsView";
import { SettingsView } from "@/components/argus/views/SettingsView";

export default function ArgusXDashboard() {
  useBackend();
  const view = useDashboard((s) => s.view);
  const videos = useDashboard((s) => s.videos);
  const activeVideoId = useDashboard((s) => s.activeVideoId);
  const setActiveVideo = useDashboard((s) => s.setActiveVideo);
  const setDataset = useDashboard((s) => s.setDataset);
  const setDatasetLoading = useDashboard((s) => s.setDatasetLoading);
  const setDatasetError = useDashboard((s) => s.setDatasetError);

  // auto-select the demo feed (or first ready clip) once available
  useEffect(() => {
    if (activeVideoId) return;
    const ready = videos.filter((v) => v.status === "ready" && v.has_media);
    if (ready.length === 0) return;
    const demo = ready.find((v) => v.mode === "demo");
    setActiveVideo((demo ?? ready[0]).id);
  }, [videos, activeVideoId, setActiveVideo]);

  // load the tracking dataset whenever the active clip changes
  useEffect(() => {
    if (!activeVideoId) return;
    let cancelled = false;
    setDatasetLoading(true);
    setDatasetError(null);
    api.dataset(activeVideoId)
      .then((ds) => { if (!cancelled) setDataset(ds); })
      .catch((e) => {
        if (!cancelled) {
          setDataset(null);
          setDatasetError(`DATASET NOT READY — ${e instanceof Error ? e.message : "unknown error"}`);
        }
      })
      .finally(() => { if (!cancelled) setDatasetLoading(false); });
    return () => { cancelled = true; };
  }, [activeVideoId, setDataset, setDatasetLoading, setDatasetError]);

  // reload dataset when the active clip finishes (re-)processing
  useEffect(() => {
    const socket = getSocket();
    const reload = (data: { video_id?: string }) => {
      const current = useDashboard.getState();
      if (data.video_id && data.video_id === current.activeVideoId) {
        api.dataset(data.video_id)
          .then((ds) => current.setDataset(ds))
          .catch(() => undefined);
      } else if (!data.video_id) {
        // demo:ready without id context — refresh if demo selected
        const demoActive = current.activeVideoId === "demo-sim-01";
        if (demoActive) {
          api.dataset("demo-sim-01").then((ds) => current.setDataset(ds)).catch(() => undefined);
        }
      }
    };
    socket.on("video:ready", reload);
    socket.on("demo:ready", reload);
    return () => {
      socket.off("video:ready", reload);
      socket.off("demo:ready", reload);
    };
  }, []);

  return (
    <div className="argus-root flex h-screen min-h-0 flex-col overflow-hidden">
      <Header />
      <NavBar />

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {view === "live" && <LiveLayout />}
        {view === "upload" && <UploadView />}
        {view === "recovery" && <RecoveryView />}
        {view === "reports" && <ReportsView />}
        {view === "settings" && <SettingsView />}
      </main>

      <StatusBar />
    </div>
  );
}

/** Reference-image composition: dominant video left, analytics column right. */
function LiveLayout() {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 lg:flex-row lg:overflow-hidden">
      {/* left: video */}
      <div className="flex min-h-0 min-w-0 flex-col lg:flex-[1_1_66%]">
        <VideoPanel />
      </div>

      {/* right: four analytics panels */}
      <aside
        className="argus-scroll flex shrink-0 flex-col gap-3 lg:w-[330px] lg:overflow-y-auto xl:w-[356px] 2xl:w-[380px]"
        aria-label="Analytics panels"
      >
        <ObjectTrackingPanel />
        <IdentityMemoryPanel />
        <SpeedPanel />
        <ObjectTypesPanel />
      </aside>
    </div>
  );
}
