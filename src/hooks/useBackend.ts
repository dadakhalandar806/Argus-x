"use client";
/** Wires the socket.io channel + REST health polling into the global store. */
import { useEffect } from "react";
import { useDashboard } from "@/store/dashboard";
import { api } from "@/lib/api";
import { getSocket } from "@/lib/socket";
import type { BackendHealth, JobUpdate, SystemStats, VideoListItem } from "@/lib/types";

export function useBackend() {
  const setHealth = useDashboard((s) => s.setHealth);
  const setSocketConnected = useDashboard((s) => s.setSocketConnected);
  const setSystemStats = useDashboard((s) => s.setSystemStats);
  const setJob = useDashboard((s) => s.setJob);
  const setVideos = useDashboard((s) => s.setVideos);

  useEffect(() => {
    let alive = true;

    const pollHealth = async () => {
      try {
        let h: BackendHealth;
        try {
          h = await api.health();
        } catch {
          // engine unreachable — ask the host server to (re)spawn it, then retry
          await fetch("/api/ensure-engine", { cache: "no-store" }).catch(() => undefined);
          h = await api.health();
        }
        if (alive) setHealth(h);
      } catch {
        if (alive) setHealth(null);
      }
    };
    pollHealth();
    const healthTimer = setInterval(pollHealth, 10000);

    const refreshVideos = async () => {
      try {
        const list = await api.listVideos();
        if (alive) setVideos(list);
      } catch { /* backend offline */ }
    };
    refreshVideos();
    const videoTimer = setInterval(refreshVideos, 15000);

    // keep the DETECTION TARGET buttons in sync with the persisted engine
    // setting (survives reloads; uploads inherit the active target)
    api.settings()
      .then((s) => {
        const t = s.detect_targets;
        if (t === "person" || t === "object" || t === "both") {
          useDashboard.getState().setDetectMode(t);
        }
      })
      .catch(() => undefined);

    const socket = getSocket();
    const onConnect = () => setSocketConnected(true);
    const onDisconnect = () => setSocketConnected(false);
    const onStatus = (data: BackendHealth) => setHealth(data);
    const onStats = (data: SystemStats) => setSystemStats(data);
    const onJob = (data: JobUpdate) => setJob(data);
    const onVideoReady = () => { refreshVideos(); pollHealth(); };
    const onDemoReady = () => { refreshVideos(); pollHealth(); };
    const onVideoDeleted = () => refreshVideos();

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("status", onStatus);
    socket.on("system:stats", onStats);
    socket.on("job:update", onJob);
    socket.on("video:ready", onVideoReady);
    socket.on("demo:ready", onDemoReady);
    socket.on("video:deleted", onVideoDeleted);
    socket.on("video:zones-updated", onVideoReady);

    return () => {
      alive = false;
      clearInterval(healthTimer);
      clearInterval(videoTimer);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("status", onStatus);
      socket.off("system:stats", onStats);
      socket.off("job:update", onJob);
      socket.off("video:ready", onVideoReady);
      socket.off("demo:ready", onDemoReady);
      socket.off("video:deleted", onVideoDeleted);
      socket.off("video:zones-updated", onVideoReady);
    };
  }, [setHealth, setSocketConnected, setSystemStats, setJob, setVideos]);
}
