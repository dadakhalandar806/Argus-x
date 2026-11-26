"""ARGUS-X backend configuration."""
import os
from pathlib import Path

SERVICE_DIR = Path(__file__).resolve().parent.parent
# Production deployments run from a read-only package dir — the writable data
# dir (media, datasets, sqlite db) is redirected via ARGUS_DATA_DIR.
DATA_DIR = Path(os.environ.get("ARGUS_DATA_DIR", str(SERVICE_DIR / "data")))
MEDIA_DIR = DATA_DIR / "media"
UPLOADS_DIR = DATA_DIR / "uploads"
DATASETS_DIR = DATA_DIR / "datasets"
DB_PATH = DATA_DIR / "argus.db"
MODELS_DIR = DATA_DIR / "models"

for d in (DATA_DIR, MEDIA_DIR, UPLOADS_DIR, DATASETS_DIR, MODELS_DIR):
    d.mkdir(parents=True, exist_ok=True)

PORT = 3030

# ---- Tracking engine defaults (tunable via /api/settings) ----
DEFAULT_SETTINGS = {
    # detection — MAXIMUM-STRENGTH defaults: yolo11s @ 960px catches small /
    # far / fast objects that the old nano @ 480 config dropped entirely
    # (dropped frames were the root cause of broken / fragmented tracking)
    "det_confidence": 0.25,          # YOLO detection confidence threshold
    "yolo_imgsz": 960,               # inference image size
    "yolo_model": "yolo11s",         # preferred weights: yolo11s | yolo11n
    "analysis_stride": 2,            # analyze every Nth frame for uploads (demo uses 1)
    # detection target: "person" -> persons only, "object" -> vehicles /
    # bicycles only, "both" -> everything.  Applied at detection time (YOLO
    # class filter / bg-sub classification filter) AND mirrored live in the
    # UI so the overlay only ever shows the requested target class.
    "detect_targets": "both",
    # association
    "w_iou": 0.50,                   # weight: box overlap
    "w_appearance": 0.30,            # weight: appearance similarity
    "w_motion": 0.20,                # weight: kalman gate distance
    "motion_gate_px": 60.0,          # max predicted-center distance for a valid match
    "min_hit_confidence": 0.45,      # min combined match score to accept association
    "active_max_missed_frames": 3,   # missed analysis frames an ACTIVE track survives
                                     # before being demoted to LOST (bridges detector
                                     # flicker so one dropped detection cannot break
                                     # a person's identity)
    # identity memory / re-id (multi-cue: head anchor + torso + shape + motion)
    "reid_similarity_threshold": 0.46,  # min combined multi-cue score for identity recovery
    "reid_head_threshold": 0.30,     # min HEAD-signature similarity (hard gate: a
                                     # different person can never pass, but a
                                     # clothing change leaves the head untouched)
    "reid_merge_head_threshold": 0.80,  # conclusive cross-gallery head similarity
                                        # for deferred identity resolution
    "max_lost_seconds": 30.0,        # keep LOST track in identity memory this long
    "reid_max_motion_error_px": 280.0,  # re-id motion gate (object may re-enter elsewhere)
    # track management
    "min_hits_to_confirm": 4,        # frames before a tentative track is confirmed
    # physical scale
    "pixels_per_meter": 30.0,        # camera scale used for m/s + km/h estimates
    # behaviour analytics
    "loiter_speed_mps": 0.30,        # below this speed the object is considered idle
    "loiter_min_seconds": 2.0,       # idle for at least this long -> loitering
    "speed_alert_mps": 4.4,          # above this speed -> speeding alert
    # overlay
    "trail_length_frames": 45,       # trailing path length drawn per track
}

VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".webm"}
MAX_UPLOAD_MB = 300

CLASS_COLORS = {
    "person": "#39FF88",
    "vehicle": "#FF4655",
    "bicycle": "#00D9FF",
    "bus": "#FF9F43",
    "truck": "#FF9F43",
    "motorcycle": "#FF9F43",
    "object": "#8FA3FF",
}

# neon palette for individual identities (ref-2 style multi-color IDs)
TRACK_PALETTE = [
    "#39FF88", "#00D9FF", "#FF9F43", "#FF4655", "#B388FF", "#FF6EC7",
    "#FFE74C", "#6EFFC9", "#7FD4FF", "#FF8A5C", "#C7A6FF", "#5CE1E6",
]


def track_color(track_id: int) -> str:
    return TRACK_PALETTE[(track_id * 7) % len(TRACK_PALETTE)]
