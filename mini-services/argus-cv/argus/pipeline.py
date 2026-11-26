"""Video processing pipeline: detect -> track -> re-id -> analytics -> dataset."""
from __future__ import annotations

import json
import re
import subprocess
import time
from pathlib import Path

import cv2

from .analytics import (DEFAULT_ZONES, EventEngine, ZoneEngine, behaviour_insights,
                        speed_series)
from .config import DATASETS_DIR, track_color
from .detector import BgSubDetector, YoloDetector, yolo_available
from .tracker import MultiObjectTracker, Track


def _ffmpeg_transcode(src: Path, dst: Path) -> bool:
    """Transcode to H.264 MP4 so every browser can play/seek the file."""
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
             "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
             "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", str(dst)],
            check=True, timeout=600, stdin=subprocess.DEVNULL)
        return True
    except Exception:
        return False


class ProgressReporter:
    def __init__(self, cb=None):
        self.cb = cb
        self.t0 = time.time()

    def report(self, stage: str, progress: float, message: str = "", **extra):
        if self.cb:
            self.cb({"stage": stage, "progress": round(min(progress, 1.0), 4),
                     "message": message, "elapsed": round(time.time() - self.t0, 1), **extra})


def _interpolate_frames(records: list[dict], num_frames: int) -> list[dict]:
    """Fill the gaps between analysed frames with linearly interpolated
    per-identity boxes (id-matched), so the UI tracks at video frame rate.
    Records synthesised here are marked `interp: True` for data lineage."""
    if len(records) < 2:
        return records
    out: list[dict] = [records[0]]
    for a, b in zip(records[:-1], records[1:]):
        fa, fb = a["f"], b["f"]
        if fb - fa <= 1:
            out.append(b)
            continue
        pa = {o["id"]: o for o in a["objects"]}
        pb = {o["id"]: o for o in b["objects"]}
        shared = sorted(set(pa) & set(pb))
        for fm in range(fa + 1, fb):
            if fm >= num_frames:
                break
            alpha = (fm - fa) / (fb - fa)
            objects = []
            for oid in shared:
                oa, ob = pa[oid], pb[oid]
                box = [oa["box"][k] + (ob["box"][k] - oa["box"][k]) * alpha
                       for k in range(4)]
                objects.append({
                    "id": oid, "cls": oa["cls"],
                    "conf": round(oa["conf"] + (ob["conf"] - oa["conf"]) * alpha, 3),
                    "box": [round(v, 1) for v in box],
                    "speed": round(oa["speed"] + (ob["speed"] - oa["speed"]) * alpha, 1),
                    "vel": oa.get("vel"),
                    "recovered": oa.get("recovered", False),
                    "rec_t": oa.get("rec_t"),
                    "shift": oa.get("shift", False),
                    "pending": oa.get("pending", False) or ob.get("pending", False),
                })
            out.append({"f": fm, "t": round(a["t"] + (b["t"] - a["t"]) * alpha, 3),
                        "objects": objects, "interp": True})
        out.append(b)
    return out


def process_video(video_id: str, src_path: Path, mode: str, detector_name: str,
                  settings: dict, zones: list[dict] | None = None,
                  progress_cb=None) -> dict:
    """Run the full CV pipeline over a video file.

    Returns the dataset dict persisted as data/datasets/<video_id>.json.
    Raises on failure; caller is responsible for job state / DB updates.
    """
    rep = ProgressReporter(progress_cb)
    cap = cv2.VideoCapture(str(src_path))
    if not cap.isOpened():
        raise RuntimeError("Cannot open video file")

    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    num_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = num_frames / fps if fps else 0.0

    stride = 1 if mode == "demo" else max(1, int(settings.get("analysis_stride", 2)))
    # demo feed uses the bg-sub detector by design (synthetic blobs are not
    # real-world COCO objects); uploads prefer YOLO when available
    if detector_name == "auto":
        detector_name = "bgsub-shape" if mode == "demo" else ("yolo11n" if yolo_available() else "bgsub-shape")
    detector = None
    try:
        if detector_name == "yolo11n":
            detector = YoloDetector(settings)
        else:
            detector = BgSubDetector(settings)
    except Exception:
        detector = BgSubDetector(settings)
        detector_name = detector.name

    tracker = MultiObjectTracker(settings, fps / stride, width, height)
    zones = zones or DEFAULT_ZONES
    zone_engine = ZoneEngine(zones, width, height)
    event_engine = EventEngine(settings)

    frame_records: list[dict] = []
    seen_recoveries = 0
    detector_name = detector.name        # honest: weights actually loaded
    rep.report("probe", 0.02, f"Video probed: {width}x{height} @ {fps:.1f} fps", **{
        "width": width, "height": height, "fps": fps, "num_frames": num_frames,
        "detector": detector_name})

    f_idx = 0
    analyzed = 0
    t_start = time.time()
    warmup = 8 if isinstance(detector, BgSubDetector) else 0   # let MOG2 settle

    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if f_idx % stride == 0:
            t = f_idx / fps
            if warmup > 0 and f_idx < warmup:
                if isinstance(detector, BgSubDetector):
                    detector.bg.apply(frame)      # prime the background model
                f_idx += 1
                continue
            detections = detector.detect(frame)
            tracker.step(detections, f_idx, t)
            snapshot = tracker.frame_snapshot()
            frame_records.append({"f": f_idx, "t": round(t, 3), "objects": snapshot})
            zone_engine.update(f_idx, t, snapshot)
            event_engine.update(f_idx, t, snapshot, tracker.tracks_summary_live(),
                                settings["pixels_per_meter"], fps / stride)
            for rec in tracker.recoveries[seen_recoveries:]:
                event_engine.events.append(event_engine.recovery_event(
                    rec["track_id"], rec["t"], rec["gap_s"], rec["score"],
                    rec.get("parts"), rec.get("appearance_shift", False)))
                seen_recoveries += 1
            tracker.record_trajectory(f_idx)
            analyzed += 1
            if analyzed % 20 == 0:
                progress = 0.05 + 0.85 * (f_idx / max(num_frames, 1))
                rate = analyzed / max(time.time() - t_start, 1e-6)
                rep.report("analyze", progress,
                           f"Frame {f_idx}/{num_frames} - {len(snapshot)} objects",
                           analyzed_fps=round(rate, 1))
        f_idx += 1
    cap.release()

    rep.report("analytics", 0.93, "Aggregating analytics...")
    # ---------------- finalise track summaries ----------------
    ppm = settings["pixels_per_meter"]
    tracks_out = []
    for tr in tracker.tracks:
        if tr.merged_into is not None:
            continue              # temp id folded into a remembered identity
        lifetime = tr.last_t - tr.first_t
        # drop transient flicker fragments (never confirmed OR ultra-short life)
        if tr.status == Track.TENTATIVE:
            continue
        if lifetime < 0.8 and tr.hits < 15:
            continue
        summary = tr.to_summary(ppm)
        if summary["status"] in (Track.ACTIVE, Track.LOST, Track.TENTATIVE):
            summary["status"] = "completed"            # video ended
        summary["color"] = track_color(tr.id)
        summary["label"] = f"{summary['class'].upper()} ID: {tr.id:02d}"
        tracks_out.append(summary)

    events = zone_engine.events + event_engine.events

    # ---------------- identity-consistent history rewrite ----------------
    # Deferred identity resolution folds a temporary id back into a
    # remembered identity AFTER both existed.  The per-frame history and the
    # event log must then be rewritten so the re-entering object carries its
    # FINAL identity from the first re-entry frame — otherwise the UI shows a
    # temp id that later vanishes from the track list (reads as "tracking is
    # broken / the same person got a new id").
    id_map = {tr.id: tr.merged_into for tr in tracker.tracks
              if tr.merged_into is not None}
    if id_map:
        for rec in frame_records:
            for o in rec["objects"]:
                final = id_map.get(o["id"])
                if final is not None:
                    o["id"] = final
                    # identity lock was still in progress on this frame
                    o["pending"] = True
        for e in events:
            m = id_map.get(e.get("track_id"))
            if m is not None:
                e["track_id"] = m
                e["message"] = re.sub(r"#\d+", f"#{m}", e["message"])
        # a folded temp id can duplicate the final identity's "confirmed"
        # announcement — keep only the first one per identity
        seen_motion: set[int] = set()
        deduped = []
        for e in events:
            if e["type"] == "motion":
                if e["track_id"] in seen_motion:
                    continue
                seen_motion.add(e["track_id"])
            deduped.append(e)
        events = deduped

    # drop objects whose ids never became confirmed identities (detector
    # flicker ghosts): every id visible in the dataset must exist in the
    # track list, so counts, chips and boxes always agree
    valid_ids = {tr["id"] for tr in tracks_out}
    for rec in frame_records:
        rec["objects"] = [o for o in rec["objects"] if o["id"] in valid_ids]

    # ---------------- sequential display IDs (appearance order) ----------------
    # Internal track ids skip numbers (tentative ghosts and folded temp ids
    # consume them), so the overlay showed PERSON ID: 02, 05, 10...  Renumber
    # the SURVIVING identities 1..N in order of first appearance in the video
    # and rewrite every reference (frames, events, recoveries, labels, colours)
    # so the UI always shows ID 01, 02, 03... exactly as the objects enter the
    # scene.  Identity recovery keeps the ORIGINAL first_frame, so a person who
    # reappears also keeps their original sequential number.
    order = sorted(tracks_out, key=lambda tr: (tr["first_frame"], tr["first_t"], tr["id"]))
    renumber = {tr["id"]: i + 1 for i, tr in enumerate(order)}
    if renumber:
        for tr in tracks_out:
            new = renumber[tr["id"]]
            tr["id"] = new
            tr["label"] = f"{tr['class'].upper()} ID: {new:02d}"
            tr["color"] = track_color(new)
        for rec in frame_records:
            for o in rec["objects"]:
                o["id"] = renumber[o["id"]]
        kept_events = []
        for e in events:
            tid = e.get("track_id")
            if tid is None:
                kept_events.append(e)          # zone-level event, no identity
                continue
            new = renumber.get(tid)
            if new is None:
                continue                        # event of a dropped ghost id
            e["track_id"] = new
            e["message"] = re.sub(r"#\d+", f"#{new}", e["message"])
            kept_events.append(e)
        events = kept_events
        kept_rec = []
        for r in tracker.recoveries:
            new = renumber.get(r.get("track_id"))
            if new is None:
                continue
            r["track_id"] = new
            kept_rec.append(r)
        tracker.recoveries = kept_rec
        events.sort(key=lambda e: (e["t"], e["type"]))

    # ---------------- per-frame motion interpolation ----------------
    # Detection runs every `stride` frames, but the video plays at full fps.
    # Without interpolation each tracked box FREEZES for `stride` video
    # frames, then jumps — on screen the boxes visibly lag / stutter behind
    # the people.  Linear motion interpolation between the analysed frames
    # before / after (matched by identity) makes the overlay follow the
    # video frame-by-frame.  Pure geometry: no detections are invented, only
    # the tracker's own estimates are advanced along their measured velocity.
    if stride > 1 and len(frame_records) > 1:
        frame_records = _interpolate_frames(frame_records, num_frames)

    speeds = speed_series(frame_records, ppm)
    loiter_map = {k: v for k, v in event_engine.loiter_seconds.items()}
    insights = behaviour_insights(tracks_out, events, duration, loiter_map)

    counts = {"person": 0, "vehicle": 0, "bicycle": 0, "other": 0}
    for tr in tracks_out:
        key = tr["class"] if tr["class"] in counts else "other"
        counts[key] += 1

    alerts = [e for e in events if e["severity"] in ("warn", "alert")]
    lost_total = sum(t["lost_events"] for t in tracks_out)
    totals = {
        "total_objects": len(tracks_out),
        "active_tracks": sum(1 for t in tracks_out if t["status"] == "active"),
        "alerts_triggered": len(alerts),
        "crossing_events": sum(1 for e in events if e["type"] == "crossing"),
        "lost_tracks": lost_total,
        "recovered_identities": len(tracker.recoveries),
        "appearance_shift_recoveries": sum(1 for r in tracker.recoveries if r.get("appearance_shift")),
        "people": counts["person"],
        "vehicles": counts["vehicle"],
        "bicycles": counts["bicycle"],
        "other": counts["other"],
        "loitering_events": sum(1 for e in events if e["type"] == "loitering"),
    }

    dataset = {
        "video": {
            "id": video_id, "mode": mode, "detector": detector_name,
            "width": width, "height": height, "fps": round(fps, 2),
            "num_frames": num_frames, "duration": round(duration, 2),
            "stride": stride, "analyzed_frames": analyzed, "demo": mode == "demo",
            "processing_seconds": round(time.time() - t_start, 1),
        },
        "settings_snapshot": {
            "pixels_per_meter": ppm,
            "reid_similarity_threshold": settings["reid_similarity_threshold"],
            "reid_head_threshold": settings["reid_head_threshold"],
            "max_lost_seconds": settings["max_lost_seconds"],
            "speed_alert_mps": settings["speed_alert_mps"],
            "loiter_min_seconds": settings["loiter_min_seconds"],
        },
        "zones": zones,
        "tracks": tracks_out,
        "frames": frame_records,
        "events": sorted(events, key=lambda e: (e["t"], e["type"])),
        "speeds": speeds,
        "occupancy": zone_engine.occupancy_history,
        "zone_stats": zone_engine.stats,
        "insights": insights,
        "totals": totals,
        "recoveries": tracker.recoveries,
    }

    out_path = DATASETS_DIR / f"{video_id}.json"
    with open(out_path, "w") as f:
        json.dump(dataset, f, separators=(",", ":"))
    rep.report("done", 1.0, "Processing complete", totals=totals)
    return dataset
