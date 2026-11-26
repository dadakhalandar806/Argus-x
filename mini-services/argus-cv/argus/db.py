"""SQLite persistence: video registry, jobs, settings."""
from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from pathlib import Path

from .config import DB_PATH, DEFAULT_SETTINGS

_lock = threading.Lock()


def _conn() -> sqlite3.Connection:
    c = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    c.row_factory = sqlite3.Row
    return c


def init_db():
    with _lock, _conn() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS videos (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            filename TEXT NOT NULL,
            mode TEXT NOT NULL DEFAULT 'upload',
            status TEXT NOT NULL DEFAULT 'pending',
            detector TEXT,
            width INTEGER, height INTEGER,
            fps REAL, num_frames INTEGER, duration REAL,
            totals_json TEXT,
            error TEXT,
            created_at REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY,
            video_id TEXT NOT NULL,
            stage TEXT, progress REAL, message TEXT,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS kv (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """)


# --------------------------- settings -------------------------------- #
def get_settings() -> dict:
    with _lock, _conn() as c:
        row = c.execute("SELECT value FROM kv WHERE key='settings'").fetchone()
    s = dict(DEFAULT_SETTINGS)
    if row:
        try:
            s.update(json.loads(row["value"]))
        except Exception:
            pass
    return s


def update_settings(patch: dict) -> dict:
    s = get_settings()
    for k, v in patch.items():
        if k in s and isinstance(v, (int, float, str, bool)):
            s[k] = v
    with _lock, _conn() as c:
        c.execute("INSERT INTO kv(key, value) VALUES('settings', ?) "
                  "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                  (json.dumps(s),))
    return s


# ---------------------------- videos --------------------------------- #
def create_video(video_id: str, name: str, filename: str, mode: str) -> None:
    # OR REPLACE: regeneration flows (demo re-process with a wiped dataset)
    # reuse an existing id and must reset the row cleanly
    with _lock, _conn() as c:
        c.execute("INSERT OR REPLACE INTO videos(id, name, filename, mode, status, created_at) "
                  "VALUES(?,?,?,?,?,?)", (video_id, name, filename, mode, "queued", time.time()))


def set_video_status(video_id: str, status: str, error: str | None = None,
                     meta: dict | None = None, totals: dict | None = None) -> None:
    with _lock, _conn() as c:
        sets, vals = ["status=?"], [status]
        if error is not None:
            sets.append("error=?"); vals.append(error)
        if meta:
            for k in ("detector", "width", "height", "fps", "num_frames", "duration"):
                if k in meta and meta[k] is not None:
                    sets.append(f"{k}=?"); vals.append(meta[k])
        if totals is not None:
            sets.append("totals_json=?"); vals.append(json.dumps(totals))
        vals.append(video_id)
        c.execute(f"UPDATE videos SET {', '.join(sets)} WHERE id=?", vals)


def get_video(video_id: str) -> dict | None:
    with _lock, _conn() as c:
        row = c.execute("SELECT * FROM videos WHERE id=?", (video_id,)).fetchone()
    return dict(row) if row else None


def list_videos() -> list[dict]:
    with _lock, _conn() as c:
        rows = c.execute("SELECT * FROM videos ORDER BY created_at DESC").fetchall()
    return [dict(r) for r in rows]


def delete_video(video_id: str) -> None:
    with _lock, _conn() as c:
        c.execute("DELETE FROM videos WHERE id=?", (video_id,))
        c.execute("DELETE FROM jobs WHERE video_id=?", (video_id,))


# ------------------------- per-video zones --------------------------- #
def get_video_zones(video_id: str) -> list[dict] | None:
    with _lock, _conn() as c:
        row = c.execute("SELECT value FROM kv WHERE key=?", (f"zones:{video_id}",)).fetchone()
    return json.loads(row["value"]) if row else None


def set_video_zones(video_id: str, zones: list[dict]) -> None:
    with _lock, _conn() as c:
        c.execute("INSERT INTO kv(key, value) VALUES(?, ?) "
                  "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                  (f"zones:{video_id}", json.dumps(zones)))


# ----------------------------- jobs ---------------------------------- #
def create_job(job_id: str, video_id: str) -> None:
    now = time.time()
    with _lock, _conn() as c:
        # OR REPLACE: the demo bootstrap reuses the fixed job id "demo" across
        # regeneration runs — an old row must never block a new run
        c.execute("INSERT OR REPLACE INTO jobs(id, video_id, stage, progress, message, created_at, updated_at) "
                  "VALUES(?,?,?,?,?,?,?)", (job_id, video_id, "queued", 0.0, "", now, now))


def update_job(job_id: str, stage: str, progress: float, message: str) -> None:
    with _lock, _conn() as c:
        c.execute("UPDATE jobs SET stage=?, progress=?, message=?, updated_at=? WHERE id=?",
                  (stage, progress, message, time.time(), job_id))


def get_job(job_id: str) -> dict | None:
    with _lock, _conn() as c:
        row = c.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
    return dict(row) if row else None


def active_job_count() -> int:
    with _lock, _conn() as c:
        row = c.execute("SELECT COUNT(*) AS n FROM jobs WHERE stage NOT IN ('done','failed') "
                        "AND updated_at > ?", (time.time() - 3600,)).fetchone()
    return int(row["n"])
