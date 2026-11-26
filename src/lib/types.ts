/** ARGUS-X shared types (mirrors the Python backend dataset schema). */

export interface VideoMeta {
  id: string;
  name: string;
  mode: "demo" | "upload";
  detector: string;
  width: number;
  height: number;
  fps: number;
  num_frames: number;
  duration: number;
  stride: number;
  analyzed_frames: number;
  demo: boolean;
  processing_seconds: number;
}

export interface TrackSummary {
  id: number;
  class: string;
  status: string;
  first_frame: number;
  first_t: number;
  last_frame: number;
  last_t: number;
  appearances: number;
  recovery_attempts: number;
  appearance_shifts: number;
  was_lost: boolean;
  lost_events: number;
  identity_confidence: number;
  avg_speed_mps: number;
  max_speed_mps: number;
  last_speed_mps: number;
  trajectory: [number, number, number][];
  color: string;
  label: string;
}

export interface FrameObject {
  id: number;
  cls: string;
  conf: number;
  box: [number, number, number, number];
  speed: number;
  drift?: number;
  vel?: [number, number];
  recovered?: boolean;
  rec_t?: number | null;
  shift?: boolean;
  /** history was rewritten post-merge: identity lock was still in progress */
  pending?: boolean;
}

export interface FrameRecord {
  f: number;
  t: number;
  objects: FrameObject[];
  /** synthesised by per-frame motion interpolation (not a detector frame) */
  interp?: boolean;
}

export type EventSeverity = "info" | "warn" | "alert";

export interface TrackEvent {
  type: string;
  track_id: number;
  zone: string | null;
  severity: EventSeverity;
  t: number;
  frame: number | null;
  message: string;
  gap_s?: number;
  score?: number;
  parts?: RecoveryParts;
  appearance_shift?: boolean;
}

export interface Zone {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

export interface ZoneStat {
  name: string;
  occupancy: number;
  entered: number;
  exited: number;
  peak: number;
  color: string;
}

export interface Totals {
  total_objects: number;
  active_tracks: number;
  alerts_triggered: number;
  crossing_events: number;
  lost_tracks: number;
  recovered_identities: number;
  appearance_shift_recoveries: number;
  people: number;
  vehicles: number;
  bicycles: number;
  other: number;
  loitering_events: number;
}

export interface RecoveryParts {
  head: number;
  body: number;
  shape: number;
  motion: number;
}

export interface RecoveryRecord {
  track_id: number;
  t: number;
  frame: number;
  gap_s: number;
  score: number;
  parts?: RecoveryParts;
  appearance_shift?: boolean;
  deferred?: boolean;
}

export interface Dataset {
  video: VideoMeta;
  settings_snapshot: Record<string, number>;
  zones: Zone[];
  tracks: TrackSummary[];
  frames: FrameRecord[];
  events: TrackEvent[];
  speeds: { t: number; avg: number; max: number; count: number; person?: number; vehicle?: number; bicycle?: number }[];
  occupancy: Record<string, number | number[]>[];
  zone_stats: Record<string, ZoneStat>;
  insights: {
    loitering_top: { track: string; seconds: number }[];
    movement_activity: { cls: string; avg_speed: number }[];
    motion_buckets: number[];
    alert_buckets: number[];
    bucket_labels: string[];
    loiter_total_events: number;
    alert_total_events: number;
  };
  totals: Totals;
  recoveries: RecoveryRecord[];
}

export interface VideoListItem {
  id: string;
  name: string;
  mode: "demo" | "upload";
  status: "queued" | "processing" | "ready" | "failed";
  detector: string | null;
  duration: number | null;
  fps: number | null;
  width: number | null;
  height: number | null;
  num_frames: number | null;
  created_at: number;
  error: string | null;
  totals: Totals | null;
  has_media: boolean;
}

export interface BackendHealth {
  status: string;
  service: string;
  version: string;
  yolo: boolean;
  detector: string;
  demo_ready: boolean;
  demo_status: string;
  jobs_active: number;
  uptime_s: number;
}

export interface JobUpdate {
  job_id: string;
  video_id: string;
  stage: string;
  progress: number;
  message: string;
  analyzed_fps?: number;
}

export interface SystemStats {
  cpu: number;
  mem: number;
  detector: string;
  uptime_s: number;
  jobs_active: number;
  t: number;
}

export interface ArgusSettings {
  det_confidence: number;
  yolo_imgsz: number;
  yolo_model: string;
  detect_targets: string;
  analysis_stride: number;
  active_max_missed_frames: number;
  w_iou: number;
  w_appearance: number;
  w_motion: number;
  motion_gate_px: number;
  min_hit_confidence: number;
  reid_similarity_threshold: number;
  reid_head_threshold: number;
  reid_merge_head_threshold: number;
  max_lost_seconds: number;
  reid_max_motion_error_px: number;
  min_hits_to_confirm: number;
  pixels_per_meter: number;
  loiter_speed_mps: number;
  loiter_min_seconds: number;
  speed_alert_mps: number;
  trail_length_frames: number;
}
