"use client";
/** Main live-video tracking panel with controls and HUD. */
import { useCallback, useEffect, useRef } from "react";
import {
  Play, Pause, Square, ChevronLeft, ChevronRight, Volume2, VolumeX,
  Maximize2, Loader2, VideoOff, ShieldAlert, Radio, User, CarFront, Layers,
  Crosshair,
} from "lucide-react";
import { useDashboard, useVisibleDataset, frameAt, speedAt, type DetectMode } from "@/store/dashboard";
import { api, formatTimecode, formatShortTime } from "@/lib/api";
import { detectorLabelShort } from "@/lib/labels";
import { IconBtn, Chip } from "../common";
import { TrackingOverlay } from "./TrackingOverlay";

const TARGET_BUTTONS: {
  mode: DetectMode; label: string; color: string; hint: string; icon: React.ReactNode;
}[] = [
  { mode: "person", label: "PERSON", color: "#39FF88", icon: <User size={12} />,
    hint: "Detect people only — vehicles and bicycles are ignored" },
  { mode: "object", label: "OBJECT", color: "#FF4655", icon: <CarFront size={12} />,
    hint: "Detect moving objects (vehicles / bicycles) only — people are ignored" },
  { mode: "both", label: "BOTH", color: "#00D9FF", icon: <Layers size={12} />,
    hint: "Detect people AND moving objects together" },
];

export function targetColor(mode: DetectMode): string {
  return TARGET_BUTTONS.find((t) => t.mode === mode)?.color ?? "#00D9FF";
}

export function VideoPanel() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const dataset = useVisibleDataset();
  const datasetLoading = useDashboard((s) => s.datasetLoading);
  const datasetError = useDashboard((s) => s.datasetError);
  const backendOnline = useDashboard((s) => s.backendOnline);
  const activeVideoId = useDashboard((s) => s.activeVideoId);
  const videos = useDashboard((s) => s.videos);
  const playing = useDashboard((s) => s.playing);
  const muted = useDashboard((s) => s.muted);
  const currentTime = useDashboard((s) => s.currentTime);
  const duration = useDashboard((s) => s.duration);
  const selectedTrackId = useDashboard((s) => s.selectedTrackId);
  const seekRequest = useDashboard((s) => s.seekRequest);
  const detectMode = useDashboard((s) => s.detectMode);
  const setDetectMode = useDashboard((s) => s.setDetectMode);
  const setCurrentTime = useDashboard((s) => s.setCurrentTime);
  const setDuration = useDashboard((s) => s.setDuration);
  const setPlaying = useDashboard((s) => s.setPlaying);
  const setMuted = useDashboard((s) => s.setMuted);
  const seek = useDashboard((s) => s.requestSeek);

  /** Switch the detection target: the overlay + every panel re-scope
   *  instantly; the setting is also pushed to the CV engine so future
   *  processing runs detect exactly this target class. */
  const changeTarget = useCallback((mode: DetectMode) => {
    setDetectMode(mode);
    api.saveSettings({ detect_targets: mode }).catch(() => undefined);
  }, [setDetectMode]);

  const activeVideo = videos.find((v) => v.id === activeVideoId);

  // media + rAF time sync
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeVideoId) return;
    video.src = api.mediaUrl(activeVideoId);
    video.load();
    let raf = 0;
    let lastPush = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const now = performance.now();
      if (now - lastPush > 90) {
        lastPush = now;
        setCurrentTime(video.currentTime);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [activeVideoId, setCurrentTime]);

  // seek requests (from other panels)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !seekRequest) return;
    video.currentTime = seekRequest.t;
    setCurrentTime(seekRequest.t);
  }, [seekRequest, setCurrentTime]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play();
    else video.pause();
  }, []);

  const stop = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    video.currentTime = 0;
  }, []);

  const step = useCallback((frames: number) => {
    const video = videoRef.current;
    if (!video || !dataset) return;
    const dt = 1 / (dataset.video.fps || 25);
    video.pause();
    video.currentTime = Math.max(0, Math.min(video.duration - 0.001, video.currentTime + frames * dt));
  }, [dataset]);

  const toggleFullscreen = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen();
  }, []);

  // keyboard shortcuts (when panel hovered / focus inside)
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.code === "Space") { e.preventDefault(); togglePlay(); }
    if (e.code === "ArrowLeft") step(-1);
    if (e.code === "ArrowRight") step(1);
  };

  // HUD data
  const frame = frameAt(dataset, currentTime);
  const sp = speedAt(dataset, currentTime);
  const selObj = selectedTrackId != null
    ? frame?.objects.find((o) => o.id === selectedTrackId)
    : undefined;
  const fastest = frame?.objects.length
    ? frame.objects.reduce((a, b) => (b.speed > a.speed ? b : a))
    : undefined;
  const speedObj = selObj ?? fastest;
  const ppm = dataset?.settings_snapshot.pixels_per_meter ?? 30;
  const speedMps = speedObj ? speedObj.speed / ppm : 0;

  const progress = duration > 0 ? currentTime / duration : 0;

  return (
    <section
      className="argus-panel flex min-h-0 flex-1 flex-col outline-none"
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label="Live video tracking"
    >
      {/* ---------- video viewport ---------- */}
      <div ref={wrapRef} className="relative min-h-0 flex-1 overflow-hidden rounded-t-[10px] bg-black">
        <video
          ref={videoRef}
          className="absolute inset-0 h-full w-full object-contain"
          playsInline
          muted={muted}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            setDuration(e.currentTarget.duration);
            // paint the first frame instead of a black viewport
            try { e.currentTarget.currentTime = 0.04; } catch { /* ignore */ }
          }}
          onEnded={() => setPlaying(false)}
        />

        {/* overlay canvas */}
        {dataset && <TrackingOverlay videoElRef={videoRef} />}
        <div className="argus-scanline" aria-hidden />

        {/* top-left HUD */}
        <div className="pointer-events-none absolute left-3 top-3 flex max-w-[58%] flex-wrap items-center gap-2">
          {activeVideo?.mode === "demo" ? (
            <Chip color="#FF9F43">DEMO — SIMULATED FEED</Chip>
          ) : (
            <Chip color="#00D9FF">PROCESSED UPLOAD</Chip>
          )}
          <Chip color="#8493A8" className="hidden sm:inline-flex">
            <Radio size={10} className="mr-0.5" />
            {dataset ? `${detectorLabelShort(dataset.video.detector)} · ${dataset.video.width}×${dataset.video.height}` : "NO FEED"}
          </Chip>
          <Chip color={targetColor(detectMode)} className="hidden md:inline-flex">
            <Crosshair size={10} className="mr-0.5" />
            TARGET: {detectMode.toUpperCase()}
          </Chip>
        </div>

        {/* top-right HUD */}
        <div className="pointer-events-none absolute right-3 top-3 flex max-w-[38%] flex-wrap items-center justify-end gap-2">
          <Chip color="#FF4655">
            <span className="argus-pulse-dot mr-1 inline-block h-1.5 w-1.5 rounded-full bg-[#FF4655]" />
            REC
          </Chip>
          <Chip color="#EAF2FF">{formatTimecode(currentTime, dataset?.video.fps ?? 25)}</Chip>
          {frame && <Chip color="#39FF88">{frame.objects.length} OBJ</Chip>}
        </div>

        {/* speed card (reference-image style) */}
        {speedObj && (
          <div className="pointer-events-none absolute bottom-3 left-3 max-w-[58%] rounded-md border border-[#14213A] bg-[#05080FD9] px-3 py-2 backdrop-blur">
            <div className="truncate text-[8.5px] font-medium uppercase tracking-[0.18em] text-[#5A6B85]">
              {selectedTrackId != null ? `Track #${String(selectedTrackId).padStart(2, "0")} Speed` : "Fastest Track Speed"}
            </div>
            <div className="mt-1 flex items-baseline gap-2 sm:gap-3">
              <span className="argus-num text-lg font-bold text-[#00D9FF]">{speedMps.toFixed(1)}</span>
              <span className="text-[10px] text-[#8493A8]">m/s</span>
              <span className="argus-num text-lg font-bold text-[#39FF88]">{(speedMps * 3.6).toFixed(0)}</span>
              <span className="text-[10px] text-[#8493A8]">km/h</span>
            </div>
          </div>
        )}

        {/* selected track mini-card */}
        {selObj && (
          <div className="pointer-events-none absolute bottom-3 right-3 hidden max-w-[36%] rounded-md border border-[#14213A] bg-[#05080FD9] px-3 py-2 text-right backdrop-blur sm:block">
            <div className="text-[8.5px] font-medium uppercase tracking-[0.18em] text-[#5A6B85]">Selected Track</div>
            <div className="mt-0.5 truncate text-[12px] font-semibold text-[#EAF2FF]">
              {selObj.cls.toUpperCase()} ID: {String(selObj.id).padStart(2, "0")}
              {selObj.shift != null && selObj.shift && <span className="ml-1 text-[9px] text-[#FF9F43]">· clothing-shift history</span>}
            </div>
            <div className="argus-num text-[10px] text-[#8493A8]">
              conf {(selObj.conf * 100).toFixed(0)}% · click empty area to deselect
            </div>
          </div>
        )}

        {/* states */}
        {!backendOnline && (
          <StateOverlay
            icon={<ShieldAlert size={30} />}
            title="CV BACKEND OFFLINE"
            hint="Start the argus-cv Python service (port 3030) to enable detection, tracking and analytics."
          />
        )}
        {backendOnline && datasetLoading && (
          <StateOverlay
            icon={<Loader2 size={30} className="argus-spin" />}
            title="LOADING TRACKING DATA"
            hint="Fetching processed multi-object tracking dataset..."
          />
        )}
        {backendOnline && !datasetLoading && !dataset && (
          <StateOverlay
            icon={<VideoOff size={30} />}
            title={datasetError ?? "NO ANALYSED FEED"}
            hint="Upload a video from the UPLOAD console, or wait for the demo dataset to finish processing."
          />
        )}
      </div>

      {/* ---------- detection target bar ---------- */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-t border-[#14213A] bg-[#070D18]/90 px-2.5">
        <span className="text-[8.5px] font-semibold uppercase tracking-[0.18em] text-[#5A6B85]">
          Detection Target
        </span>
        <div
          className="flex items-center gap-1 rounded-md border border-[#1B2942] bg-[#0B1424]/80 p-0.5"
          role="group"
          aria-label="Detection target — choose what the detector reports"
        >
          {TARGET_BUTTONS.map((t) => {
            const active = detectMode === t.mode;
            return (
              <button
                key={t.mode}
                onClick={() => changeTarget(t.mode)}
                aria-pressed={active}
                title={`${t.hint}${active ? " (active)" : ""}`}
                className="flex items-center gap-1.5 rounded px-2 py-1 text-[9.5px] font-bold tracking-[0.1em] transition-all"
                style={active ? {
                  color: t.color,
                  background: `${t.color}1C`,
                  border: `1px solid ${t.color}99`,
                  boxShadow: `0 0 10px ${t.color}45`,
                } : {
                  color: "#6B7C97",
                  background: "transparent",
                  border: "1px solid transparent",
                }}
              >
                {t.icon}
                {t.label}
                {active && <span className="argus-pulse-dot h-1 w-1 rounded-full" style={{ background: t.color }} />}
              </button>
            );
          })}
        </div>
        <span className="ml-auto hidden truncate text-[9px] text-[#5A6B85] lg:inline">
          {detectMode === "person"
            ? "people-only tracking — other movers suppressed"
            : detectMode === "object"
              ? "object-only tracking — people suppressed"
              : "all targets tracked"}
        </span>
      </div>

      {/* ---------- video controls ---------- */}
      <div className="flex h-11 shrink-0 items-center gap-1.5 border-t border-[#14213A] bg-[#070D18]/90 px-2.5">
        <IconBtn onClick={togglePlay} aria-label={playing ? "Pause" : "Play"} active={playing}>
          {playing ? <Pause size={15} /> : <Play size={15} />}
        </IconBtn>
        <IconBtn onClick={stop} aria-label="Stop">
          <Square size={13} />
        </IconBtn>
        <IconBtn onClick={() => step(-1)} aria-label="Frame backward">
          <ChevronLeft size={16} />
        </IconBtn>
        <IconBtn onClick={() => step(1)} aria-label="Frame forward">
          <ChevronRight size={16} />
        </IconBtn>

        <span className="argus-num ml-1 text-[11px] tabular-nums text-[#EAF2FF]">
          {formatShortTime(currentTime)}
          <span className="text-[#5A6B85]"> / {formatShortTime(duration)}</span>
        </span>

        {/* timeline */}
        <div className="relative mx-2 h-4 min-w-0 flex-1">
          <input
            type="range"
            min={0}
            max={duration || 0.001}
            step={0.01}
            value={currentTime}
            onChange={(e) => seek(parseFloat(e.target.value))}
            className="argus-range absolute inset-0 w-full"
            style={{
              background: `linear-gradient(90deg, #00D9FF ${progress * 100}%, #16223A ${progress * 100}%)`,
            }}
            aria-label="Playback timeline"
          />
        </div>

        <IconBtn
          onClick={() => {
            const v = videoRef.current;
            if (v) { v.muted = !muted; setMuted(!muted); }
          }}
          aria-label={muted ? "Unmute" : "Mute"}
        >
          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </IconBtn>
        <IconBtn onClick={toggleFullscreen} aria-label="Fullscreen video">
          <Maximize2 size={14} />
        </IconBtn>
      </div>
    </section>
  );
}

function StateOverlay({ icon, title, hint }: { icon: React.ReactNode; title: string; hint: string }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#05080FE6]">
      <div className="text-[#00D9FF]">{icon}</div>
      <p className="font-[family-name:var(--font-display)] text-[13px] font-semibold tracking-[0.2em] text-[#EAF2FF]">{title}</p>
      <p className="max-w-sm text-center text-[11px] leading-relaxed text-[#5A6B85]">{hint}</p>
    </div>
  );
}
