"use client";
/** Global dashboard state (Zustand). */
import { create } from "zustand";
import type {
  BackendHealth, Dataset, FrameObject, FrameRecord, JobUpdate, SystemStats, VideoListItem, Zone,
} from "@/lib/types";

export type ViewId = "live" | "upload" | "recovery" | "reports" | "settings";

/** Detection target: what the detector is allowed to report.
 *  "person" -> persons only, "object" -> vehicles / bicycles / other movers,
 *  "both" -> everything. */
export type DetectMode = "person" | "object" | "both";

export function classInScope(cls: string, mode: DetectMode): boolean {
  if (mode === "both") return true;
  return mode === "person" ? cls === "person" : cls !== "person";
}

export interface OverlayOptions {
  trails: boolean;
  labels: boolean;
  centers: boolean;
  zones: boolean;
  speeds: boolean;
}

interface DashboardState {
  // backend
  health: BackendHealth | null;
  backendOnline: boolean;
  systemStats: SystemStats | null;
  socketConnected: boolean;
  // data
  videos: VideoListItem[];
  activeVideoId: string | null;
  dataset: Dataset | null;
  datasetLoading: boolean;
  datasetError: string | null;
  job: (JobUpdate & { ts: number }) | null;
  // playback
  currentTime: number;
  duration: number;
  playing: boolean;
  muted: boolean;
  // ui
  view: ViewId;
  detectMode: DetectMode;
  selectedTrackId: number | null;
  hoveredTrackId: number | null;
  overlay: OverlayOptions;
  seekRequest: { t: number; nonce: number } | null;

  setHealth: (h: BackendHealth | null) => void;
  setBackendOnline: (v: boolean) => void;
  setSystemStats: (s: SystemStats | null) => void;
  setSocketConnected: (v: boolean) => void;
  setVideos: (v: VideoListItem[]) => void;
  setActiveVideo: (id: string | null) => void;
  setDataset: (d: Dataset | null) => void;
  setDatasetLoading: (v: boolean) => void;
  setDatasetError: (e: string | null) => void;
  setJob: (j: JobUpdate | null) => void;
  setCurrentTime: (t: number) => void;
  setDuration: (d: number) => void;
  setPlaying: (p: boolean) => void;
  setMuted: (m: boolean) => void;
  setView: (v: ViewId) => void;
  setDetectMode: (m: DetectMode) => void;
  selectTrack: (id: number | null) => void;
  hoverTrack: (id: number | null) => void;
  setOverlay: (patch: Partial<OverlayOptions>) => void;
  requestSeek: (t: number) => void;
}

export const useDashboard = create<DashboardState>((set) => ({
  health: null,
  backendOnline: false,
  systemStats: null,
  socketConnected: false,
  videos: [],
  activeVideoId: null,
  dataset: null,
  datasetLoading: false,
  datasetError: null,
  job: null,
  currentTime: 0,
  duration: 0,
  playing: false,
  muted: true,
  view: "live",
  detectMode: "both",
  selectedTrackId: null,
  hoveredTrackId: null,
  overlay: { trails: true, labels: true, centers: true, zones: false, speeds: true },
  seekRequest: null,

  setHealth: (h) => set({ health: h, backendOnline: !!h }),
  setBackendOnline: (v) => set({ backendOnline: v }),
  setSystemStats: (s) => set({ systemStats: s }),
  setSocketConnected: (v) => set({ socketConnected: v }),
  setVideos: (videos) => set({ videos }),
  setActiveVideo: (id) => set({ activeVideoId: id, selectedTrackId: null }),
  setDataset: (d) => set({ dataset: d, datasetError: null, selectedTrackId: null }),
  setDatasetLoading: (v) => set({ datasetLoading: v }),
  setDatasetError: (e) => set({ datasetError: e }),
  setJob: (j) => set({ job: j ? { ...j, ts: Date.now() } : null }),
  setCurrentTime: (t) => set({ currentTime: t }),
  setDuration: (d) => set({ duration: d }),
  setPlaying: (p) => set({ playing: p }),
  setMuted: (m) => set({ muted: m }),
  setView: (v) => set({ view: v }),
  setDetectMode: (m) => set({ detectMode: m }),
  selectTrack: (id) => set({ selectedTrackId: id }),
  hoverTrack: (id) => set({ hoveredTrackId: id }),
  setOverlay: (patch) => set((st) => ({ overlay: { ...st.overlay, ...patch } })),
  requestSeek: (t) => set({ seekRequest: { t, nonce: Date.now() } }),
}));

/** Binary-search the frame record at or before time t. */
export function frameAt(dataset: Dataset | null, t: number): FrameRecord | null {
  if (!dataset || dataset.frames.length === 0) return null;
  const frames = dataset.frames;
  let lo = 0, hi = frames.length - 1;
  if (t < frames[0].t) return null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return frames[lo];
}

export function zonesAt(dataset: Dataset | null, t: number): Record<string, number> {
  if (!dataset || dataset.occupancy.length === 0) return {};
  const occ = dataset.occupancy;
  let lo = 0, hi = occ.length - 1;
  const tt = occ[0].t as number;
  if (t < tt) return {};
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((occ[mid].t as number) <= t) lo = mid;
    else hi = mid - 1;
  }
  const row = occ[lo];
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(row)) {
    if (k !== "t" && typeof v === "number") out[k] = v;
  }
  return out;
}

export function speedAt(dataset: Dataset | null, t: number): { avg: number; max: number } | null {
  if (!dataset || dataset.speeds.length === 0) return null;
  const speeds = dataset.speeds;
  let lo = 0, hi = speeds.length - 1;
  if (t < speeds[0].t) return null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (speeds[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return { avg: speeds[lo].avg, max: speeds[lo].max };
}

/** Tracks seen at time t (from summaries) — for history tables etc. */
export function activeObjectsAt(dataset: Dataset | null, t: number): FrameObject[] {
  return frameAt(dataset, t)?.objects ?? [];
}

// ---------------------------------------------------------------------------
// Detection-target scoping: PERSON / OBJECT / BOTH.
//
// The raw dataset always keeps every tracked identity.  Scoping produces the
// dataset slice the current target allows and re-derives every aggregate
// (totals, speed series, behaviour insights) from REAL tracking data —
// nothing is invented; out-of-scope identities are simply excluded, exactly
// as if the detector had only reported that target class (which it also
// honours at processing time via the `detect_targets` setting).
// ---------------------------------------------------------------------------

let _scopeKey: { ds: Dataset | null; mode: DetectMode } | null = null;
let _scopeVal: Dataset | null = null;

function scopedSpeeds(frames: FrameRecord[], ppm: number) {
  // mirrors the backend `speed_series` (per-frame avg/max + per-class avg)
  const series: Dataset["speeds"] = [];
  for (const rec of frames) {
    const vals: number[] = [];
    const perCls: Record<string, number[]> = {};
    for (const o of rec.objects) {
      const v = o.speed / ppm;
      vals.push(v);
      (perCls[o.cls] ??= []).push(v);
    }
    const entry: Dataset["speeds"][number] = {
      t: rec.t,
      avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0,
      max: vals.length ? Math.max(...vals) : 0,
      count: vals.length,
    };
    for (const [cls, vs] of Object.entries(perCls)) {
      entry[cls as "person"] = vs.reduce((a, b) => a + b, 0) / vs.length;
    }
    series.push(entry);
  }
  return series;
}

function buildScopedDataset(ds: Dataset, mode: DetectMode): Dataset {
  if (mode === "both") return ds;

  const frames: FrameRecord[] = ds.frames.map((rec) => {
    const objects = rec.objects.filter((o) => classInScope(o.cls, mode));
    return objects.length === rec.objects.length ? rec : { ...rec, objects };
  });
  const tracks = ds.tracks.filter((tr) => classInScope(tr.class, mode));
  const keepIds = new Set(tracks.map((tr) => tr.id));
  const events = ds.events.filter((e) => keepIds.has(e.track_id));
  const recoveries = ds.recoveries.filter((r) => keepIds.has(r.track_id));

  // totals re-derived from the in-scope slice
  const counts = { person: 0, vehicle: 0, bicycle: 0, other: 0 };
  for (const tr of tracks) {
    const key = tr.class === "person" || tr.class === "vehicle" || tr.class === "bicycle"
      ? tr.class : "other";
    counts[key] += 1;
  }
  const totals = {
    total_objects: tracks.length,
    active_tracks: tracks.filter((t) => t.status === "active").length,
    alerts_triggered: events.filter((e) => e.severity === "warn" || e.severity === "alert").length,
    crossing_events: events.filter((e) => e.type === "crossing").length,
    lost_tracks: tracks.reduce((a, t) => a + (t.lost_events ?? 0), 0),
    recovered_identities: recoveries.length,
    appearance_shift_recoveries: recoveries.filter((r) => r.appearance_shift).length,
    people: counts.person,
    vehicles: counts.vehicle,
    bicycles: counts.bicycle,
    other: counts.other,
    loitering_events: events.filter((e) => e.type === "loitering").length,
  };

  const ppm = ds.settings_snapshot.pixels_per_meter ?? 30;
  const speeds = scopedSpeeds(frames, ppm);

  // behaviour insights re-derived from the in-scope slice (mirrors the
  // backend `behaviour_insights` bucketing)
  const loitering_top = ds.insights.loitering_top.filter((l) => {
    const id = Number.parseInt(l.track.replace("#", ""), 10);
    return Number.isFinite(id) && keepIds.has(id);
  });
  const movement_activity = ds.insights.movement_activity.filter((m) =>
    classInScope(m.cls, mode));
  const duration = ds.video.duration ?? 0;
  const bucketN = Math.max(1, Math.floor(duration / 5) + 1);
  const motion_buckets = new Array<number>(bucketN).fill(0);
  const alert_buckets = new Array<number>(bucketN).fill(0);
  for (const ev of events) {
    const b = Math.min(bucketN - 1, Math.floor(ev.t / 5));
    if (ev.type === "motion" || ev.type === "zone_enter" || ev.type === "crossing") {
      motion_buckets[b] += 1;
    }
    if (ev.severity === "warn" || ev.severity === "alert") alert_buckets[b] += 1;
  }

  return {
    ...ds,
    frames,
    tracks,
    events,
    recoveries,
    totals,
    speeds,
    insights: {
      ...ds.insights,
      loitering_top,
      movement_activity,
      motion_buckets,
      alert_buckets,
      bucket_labels: ds.insights.bucket_labels.map((l, i) =>
        i < bucketN ? l : `${i * 5}s`).slice(0, bucketN),
      loiter_total_events: totals.loitering_events,
      alert_total_events: totals.alerts_triggered,
    },
  };
}

/** Dataset slice visible under the active detection target (memoized). */
export function scopedDataset(ds: Dataset | null, mode: DetectMode): Dataset | null {
  if (!ds) return null;
  if (_scopeKey && _scopeKey.ds === ds && _scopeKey.mode === mode) return _scopeVal;
  _scopeVal = buildScopedDataset(ds, mode);
  _scopeKey = { ds, mode };
  return _scopeVal;
}

/** Hook: the dataset the UI should render (scoped to the detection target). */
export function useVisibleDataset(): Dataset | null {
  return useDashboard((s) => scopedDataset(s.dataset, s.detectMode));
}

export function zoneRect(z: Zone, w: number, h: number) {
  return { x: z.x * w, y: z.y * h, w: z.w * w, h: z.h * h };
}
