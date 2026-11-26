"""ARGUS-X analytics: zones, events, heatmap, speed series, behaviour insights.

Everything here is computed from actual tracker output -- no synthetic or
invented metrics.  Demo-mode videos are flagged `demo: true` upstream so the
UI can label the data source.
"""
from __future__ import annotations

import numpy as np
from scipy.ndimage import gaussian_filter

DEFAULT_ZONES = [
    {"id": "A", "name": "ZONE A", "x": 0.04, "y": 0.06, "w": 0.24, "h": 0.40, "color": "#00D9FF"},
    {"id": "B", "name": "ZONE B", "x": 0.40, "y": 0.38, "w": 0.22, "h": 0.26, "color": "#FF9F43"},
    {"id": "C", "name": "ZONE C", "x": 0.72, "y": 0.10, "w": 0.24, "h": 0.46, "color": "#39FF88"},
]


class ZoneEngine:
    """Zone occupancy / entry / exit / crossing analytics."""

    def __init__(self, zones: list[dict], width: int, height: int):
        self.zones = zones
        self.width, self.height = width, height
        self.stats = {z["id"]: {"name": z["name"], "occupancy": 0, "entered": 0,
                                "exited": 0, "peak": 0, "color": z["color"]} for z in zones}
        self._inside = {}          # track_id -> set of zone ids
        self.occupancy_history = []  # [{t, A, B, C}]
        self.events = []           # accumulated enter/exit events

    def rect(self, z: dict) -> tuple[int, int, int, int]:
        return (int(z["x"] * self.width), int(z["y"] * self.height),
                int(z["w"] * self.width), int(z["h"] * self.height))

    def _zones_of(self, cx: float, cy: float) -> set[str]:
        hit = set()
        for z in self.zones:
            zx, zy, zw, zh = self.rect(z)
            if zx <= cx <= zx + zw and zy <= cy <= zy + zh:
                hit.add(z["id"])
        return hit

    def update(self, frame_idx: int, t: float, visible: list[dict]):
        events = []
        seen = {}
        for o in visible:
            x, y, w, h = o["box"]
            cx, cy = x + w / 2.0, y + h / 2.0
            seen[o["id"]] = self._zones_of(cx, cy)

        for tid, now in seen.items():
            prev = self._inside.get(tid, set())
            for zid in now - prev:      # entered
                st = self.stats[zid]
                st["entered"] += 1
                st["occupancy"] += 1
                st["peak"] = max(st["peak"], st["occupancy"])
                events.append({"type": "zone_enter", "track_id": tid, "zone": zid,
                               "severity": "info", "t": t, "frame": frame_idx,
                               "message": f"Track #{tid} entered {st['name']}"})
            for zid in prev - now:      # exited
                st = self.stats[zid]
                st["exited"] += 1
                st["occupancy"] = max(0, st["occupancy"] - 1)
                events.append({"type": "crossing", "track_id": tid, "zone": zid,
                               "severity": "info", "t": t, "frame": frame_idx,
                               "message": f"Track #{tid} crossed out of {st['name']}"})
            self._inside[tid] = now
        # tracks that vanished: decrement their zones
        for tid in list(self._inside.keys()):
            if tid not in seen:
                for zid in self._inside.pop(tid):
                    st = self.stats[zid]
                    st["occupancy"] = max(0, st["occupancy"] - 1)

        for zid, st in self.stats.items():
            st["occupancy"] = 0
        for tid, zs in self._inside.items():
            for zid in zs:
                if zid in self.stats:
                    self.stats[zid]["occupancy"] += 1

        self.occupancy_history.append({
            "t": round(t, 2),
            **{z["id"]: self.stats[z["id"]]["occupancy"] for z in self.zones},
        })
        self.events.extend(events)
        return events


class EventEngine:
    """Loitering / speeding / motion / recovery event detection."""

    def __init__(self, settings: dict):
        self.s = settings
        self.idle_frames: dict[int, int] = {}
        self.loiter_seconds: dict[int, float] = {}
        self._last_alert_frame: dict[int, int] = {}    # speeding cooldown per track
        self.motion_started: set[int] = set()
        self.events = []                               # accumulated behaviour events

    def update(self, frame_idx: int, t: float, visible: list[dict],
               tracker_summary: list[dict], ppm: float, fps: float) -> list[dict]:
        events = []
        dt = 1.0 / max(fps, 1.0)
        for o in visible:
            tid, spd_mps = o["id"], o["speed"] / ppm
            drift_mps = o.get("drift", spd_mps) / ppm      # net displacement rate
            # ---- loitering: object nearly stationary over the drift window ----
            if drift_mps < self.s["loiter_speed_mps"]:
                self.idle_frames[tid] = self.idle_frames.get(tid, 0) + 1
                self.loiter_seconds[tid] = self.loiter_seconds.get(tid, 0.0) + dt
                if (self.idle_frames[tid] == int(self.s["loiter_min_seconds"] / dt)):
                    events.append({"type": "loitering", "track_id": tid, "zone": None,
                                   "severity": "warn", "t": round(t, 2), "frame": frame_idx,
                                   "message": f"Track #{tid} loitering > "
                                              f"{self.s['loiter_min_seconds']:.0f}s"})
            else:
                self.idle_frames[tid] = 0
            # ---- speeding alert (cooldown 3s) ----
            if spd_mps > self.s["speed_alert_mps"]:
                last = self._last_alert_frame.get(tid, -10**9)
                if frame_idx - last > 3.0 * fps:
                    self._last_alert_frame[tid] = frame_idx
                    events.append({"type": "speeding", "track_id": tid, "zone": None,
                                   "severity": "alert", "t": round(t, 2), "frame": frame_idx,
                                   "message": f"Track #{tid} speeding "
                                              f"{spd_mps:.1f} m/s ({spd_mps * 3.6:.0f} km/h)"})
        # ---- motion events (first confirmed movement) ----
        for tr in tracker_summary:
            if tr["id"] not in self.motion_started and tr["status"] != "tentative":
                self.motion_started.add(tr["id"])
                events.append({"type": "motion", "track_id": tr["id"], "zone": None,
                               "severity": "info", "t": round(t, 2), "frame": frame_idx,
                               "message": f"New object confirmed: {tr['class'].upper()} #{tr['id']}"})
        self.events.extend(events)
        return events

    def recovery_event(self, track_id: int, t: float, gap_s: float, score: float,
                       parts: dict | None = None, shift: bool = False) -> dict:
        if shift:
            how = "matched via HEAD signature despite clothing change"
        elif parts and parts.get("head", 0) >= 0.55:
            how = "matched via head + appearance signature"
        else:
            how = "matched via appearance + motion plausibility"
        return {"type": "recovery", "track_id": track_id, "zone": None, "severity": "alert",
                "t": round(t, 2), "frame": None,
                "message": f"IDENTITY RESTORED: #{track_id} re-locked after {gap_s:.1f}s - {how} "
                           f"(score {score:.2f})",
                "gap_s": round(gap_s, 2), "score": round(score, 3),
                "parts": parts or {}, "appearance_shift": shift}


def build_heatmap(trajectory_points, width: int, height: int,
                  grid_w: int = 48, grid_h: int = 27) -> list[list[float]]:
    """Density grid (0..1) from real trajectory points, gaussian smoothed."""
    grid = np.zeros((grid_h, grid_w), dtype=np.float64)
    if trajectory_points:
        xs = np.array([p[0] for p in trajectory_points], dtype=np.float64)
        ys = np.array([p[1] for p in trajectory_points], dtype=np.float64)
        gx = np.clip((xs / max(width, 1) * grid_w).astype(int), 0, grid_w - 1)
        gy = np.clip((ys / max(height, 1) * grid_h).astype(int), 0, grid_h - 1)
        np.add.at(grid, (gy, gx), 1.0)
    grid = gaussian_filter(grid, sigma=1.6)
    m = grid.max()
    return (grid / m).round(4).tolist() if m > 0 else grid.round(4).tolist()


def speed_series(frame_records: list[dict], ppm: float) -> list[dict]:
    """Per analysed frame: average + max + per-class average speed (m/s)."""
    series = []
    for rec in frame_records:
        per_cls: dict[str, list[float]] = {}
        speeds = []
        for o in rec["objects"]:
            v = o["speed"] / ppm
            speeds.append(v)
            per_cls.setdefault(o["cls"], []).append(v)
        entry = {
            "t": rec["t"],
            "avg": round(float(np.mean(speeds)), 2) if speeds else 0.0,
            "max": round(float(np.max(speeds)), 2) if speeds else 0.0,
            "count": len(speeds),
        }
        for cls, vals in per_cls.items():
            entry[cls] = round(float(np.mean(vals)), 2)
        series.append(entry)
    return series


def behaviour_insights(tracks: list[dict], events: list[dict], duration: float,
                       loiter_map: dict[int, float]) -> dict:
    """Derived behaviour metrics for the Behavior Insights panel."""
    loitering = sorted(
        [{"track": f"#{k}", "seconds": round(v, 1)} for k, v in loiter_map.items() if v >= 1.0],
        key=lambda d: -d["seconds"])[:8]
    by_cls: dict[str, list[float]] = {}
    for tr in tracks:
        by_cls.setdefault(tr["class"], []).append(tr["avg_speed_mps"])
    movement = [{"cls": c, "avg_speed": round(float(np.mean(v)), 2)}
                for c, v in sorted(by_cls.items())]
    # bucket motion / alert events every 5 s
    bucket_n = max(1, int(duration // 5) + 1)
    motion_buckets = [0] * bucket_n
    alert_buckets = [0] * bucket_n
    for ev in events:
        b = min(bucket_n - 1, int(ev["t"] // 5))
        if ev["type"] in ("motion", "zone_enter", "crossing"):
            motion_buckets[b] += 1
        if ev["severity"] in ("warn", "alert"):
            alert_buckets[b] += 1
    bucket_labels = [f"{i * 5}s" for i in range(bucket_n)]
    return {
        "loitering_top": loitering,
        "movement_activity": movement,
        "motion_buckets": motion_buckets,
        "alert_buckets": alert_buckets,
        "bucket_labels": bucket_labels,
        "loiter_total_events": sum(1 for e in events if e["type"] == "loitering"),
        "alert_total_events": sum(1 for e in events if e["severity"] in ("warn", "alert")),
    }
