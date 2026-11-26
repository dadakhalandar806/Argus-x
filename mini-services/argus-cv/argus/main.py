"""ARGUS-X backend service: REST API + socket.io live updates (port 3030)."""
from __future__ import annotations

import asyncio
import json
import os
import queue
import shutil
import threading
import time
import uuid
from pathlib import Path

import psutil
import socketio
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

from . import db
from .config import (DATASETS_DIR, MAX_UPLOAD_MB, MEDIA_DIR, UPLOADS_DIR,
                     VIDEO_EXTENSIONS)
from .demo_gen import generate as generate_demo
from .detector import yolo_available, _resolve_weights
from .pipeline import _ffmpeg_transcode, process_video

T0 = time.time()
_loop: asyncio.AbstractEventLoop | None = None


def _detector_label() -> str:
    """Honest engine label: the weights actually resolved on disk."""
    if not yolo_available():
        return "bgsub-shape"
    return Path(_resolve_weights(str(db.get_settings().get("yolo_model", "yolo11s")))).stem

# ------------------------------------------------------------------ #
sio = socketio.AsyncServer(async_mode="asgi", cors_allowed_origins="*")
api = FastAPI(title="ARGUS-X CV Service", version="1.0.0")
api.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
app = socketio.ASGIApp(sio, other_asgi_app=api)      # socket.io at /socket.io


async def emit(event: str, data: dict):
    try:
        await sio.emit(event, data)
    except Exception:
        pass


def emit_threadsafe(event: str, data: dict):
    """Progress callbacks run in worker threads -> hop into the event loop."""
    if _loop is None:
        return
    try:
        asyncio.run_coroutine_threadsafe(emit(event, data), _loop)
    except Exception:
        pass


# ------------------------------------------------------------------ #
# job worker (single-consumer queue: CV is CPU bound)
class JobWorker(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True)
        self.q: queue.Queue = queue.Queue()
        self.current: dict | None = None

    def run(self):
        while True:
            job = self.q.get()
            self.current = job
            vid, src, mode, job_id = job["video_id"], job["src"], job["mode"], job["job_id"]
            settings = db.get_settings()
            try:
                db.set_video_status(vid, "processing")
                db.update_job(job_id, "analyze", 0.01, "Starting CV pipeline")

                def cb(payload):
                    db.update_job(job_id, payload["stage"], payload["progress"], payload["message"])
                    emit_threadsafe("job:update", {"job_id": job_id, "video_id": vid, **payload})

                zones = db.get_video_zones(vid)
                dataset = process_video(vid, src, mode, "auto", settings,
                                        zones=zones or None, progress_cb=cb)
                db.set_video_status(vid, "ready", meta=dataset["video"], totals=dataset["totals"])
                db.update_job(job_id, "done", 1.0, "Complete")
                emit_threadsafe("video:ready", {"video_id": vid, "totals": dataset["totals"]})
            except Exception as e:
                db.set_video_status(vid, "failed", error=str(e))
                db.update_job(job_id, "failed", 1.0, f"Failed: {e}")
                emit_threadsafe("video:failed", {"video_id": vid, "error": str(e)})
            finally:
                self.current = None


worker = JobWorker()


# ------------------------------------------------------------------ #
# demo dataset bootstrap
def ensure_demo(force: bool = False):
    existing = db.get_video("demo-sim-01")
    ds_path = DATASETS_DIR / "demo-sim-01.json"
    media = MEDIA_DIR / "demo-sim-01.mp4"
    if existing and existing["status"] == "ready" and ds_path.exists() and media.exists() and not force:
        emit_threadsafe("demo:ready", {"video_id": "demo-sim-01"})
        return
    try:
        if not media.exists() or force:
            raw = MEDIA_DIR / "demo-sim-01-raw.mp4"
            emit_threadsafe("job:update", {"job_id": "demo", "video_id": "demo-sim-01",
                                           "stage": "generate", "progress": 0.0,
                                           "message": "Rendering synthetic demo feed"})
            generate_demo(str(raw),
                          progress_cb=lambda p: emit_threadsafe(
                              "job:update", {"job_id": "demo", "video_id": "demo-sim-01",
                                             "stage": "generate", "progress": round(p, 3),
                                             "message": f"Rendering synthetic demo feed {int(p*100)}%"}))
            if not _ffmpeg_transcode(raw, media):
                # ffmpeg unavailable (fresh local install) — keep the raw
                # encode so the demo still processes; browsers may need ffmpeg
                # installed for smooth playback, tracking data is unaffected.
                shutil.copy(raw, media)
            raw.unlink(missing_ok=True)
        db.create_video("demo-sim-01", "SIM-CAM-01 - Intersection (Demo)", "demo-sim-01.mp4", "demo")
        job_id = "demo"
        db.create_job(job_id, "demo-sim-01")

        def cb(payload):
            db.update_job(job_id, payload["stage"], payload["progress"], payload["message"])
            emit_threadsafe("job:update", {"job_id": job_id, "video_id": "demo-sim-01", **payload})

        dataset = process_video("demo-sim-01", media, "demo", "auto", db.get_settings(),
                                progress_cb=cb)
        db.set_video_status("demo-sim-01", "ready", meta=dataset["video"],
                            totals=dataset["totals"])
        emit_threadsafe("demo:ready", {"video_id": "demo-sim-01", "totals": dataset["totals"]})
    except Exception as e:
        if db.get_video("demo-sim-01") is None:
            db.create_video("demo-sim-01", "SIM-CAM-01 - Intersection (Demo)", "demo-sim-01.mp4", "demo")
        db.set_video_status("demo-sim-01", "failed", error=str(e))
        emit_threadsafe("video:failed", {"video_id": "demo-sim-01", "error": str(e)})


def _start_background():
    worker.start()
    if not any(t.name == "argus-demo" for t in threading.enumerate()):
        threading.Thread(target=ensure_demo, name="argus-demo", daemon=True).start()
    threading.Thread(target=_stats_loop, daemon=True).start()


def _stats_loop():
    """Periodic system telemetry over socket.io."""
    while True:
        try:
            emit_threadsafe("system:stats", {
                "cpu": psutil.cpu_percent(interval=None),
                "mem": psutil.virtual_memory().percent,
                "detector": _detector_label(),
                "uptime_s": round(time.time() - T0, 1),
                "jobs_active": db.active_job_count(),
                "t": time.time(),
            })
        except Exception:
            pass
        time.sleep(4)


# ------------------------------------------------------------------ #
# REST API
@api.get("/api/health")
def health():
    demo = db.get_video("demo-sim-01")
    return {
        "status": "ok",
        "service": "ARGUS-X CV Engine",
        "version": "1.1.0",
        "yolo": yolo_available(),
        "detector": _detector_label(),
        "demo_ready": bool(demo and demo["status"] == "ready"),
        "demo_status": demo["status"] if demo else "pending",
        "jobs_active": db.active_job_count(),
        "uptime_s": round(time.time() - T0, 1),
    }


@api.get("/api/settings")
def read_settings():
    return db.get_settings()


@api.put("/api/settings")
def write_settings(patch: dict):
    s = db.update_settings(patch)
    emit_threadsafe("settings:updated", {"settings": s})
    return s


@api.get("/api/videos")
def videos():
    out = []
    for v in db.list_videos():
        out.append({
            "id": v["id"], "name": v["name"], "mode": v["mode"], "status": v["status"],
            "detector": v["detector"], "duration": v["duration"], "fps": v["fps"],
            "width": v["width"], "height": v["height"], "num_frames": v["num_frames"],
            "created_at": v["created_at"], "error": v["error"],
            "totals": json.loads(v["totals_json"]) if v["totals_json"] else None,
            "has_media": (MEDIA_DIR / f"{v['id']}.mp4").exists(),
        })
    return out


@api.post("/api/videos/upload")
async def upload_video(file: UploadFile = File(...)):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in VIDEO_EXTENSIONS:
        raise HTTPException(400, f"Unsupported format {ext}. Use MP4, AVI or MOV.")
    video_id = f"vid-{uuid.uuid4().hex[:10]}"
    raw = UPLOADS_DIR / f"{video_id}{ext}"
    size = 0
    with open(raw, "wb") as f:
        while chunk := await file.read(1 << 20):
            size += len(chunk)
            if size > MAX_UPLOAD_MB << 20:
                f.close()
                raw.unlink(missing_ok=True)
                raise HTTPException(413, f"File exceeds {MAX_UPLOAD_MB} MB limit")
            f.write(chunk)
    if size == 0:
        raw.unlink(missing_ok=True)
        raise HTTPException(400, "Empty file")

    # transcode to browser-playable H.264 MP4
    final = MEDIA_DIR / f"{video_id}.mp4"
    if ext == ".mp4":
        ok = _ffmpeg_transcode(raw, final)   # normalise codec anyway (AVI-in-mp4 boxes etc.)
        if not ok:
            import shutil
            shutil.copy(raw, final)
    else:
        ok = _ffmpeg_transcode(raw, final)
        if not ok:
            raw.unlink(missing_ok=True)
            raise HTTPException(415, "Could not decode this video with the server encoder")
    raw.unlink(missing_ok=True)

    name = Path(file.filename or video_id).stem
    db.create_video(video_id, name, final.name, "upload")
    job_id = f"job-{uuid.uuid4().hex[:10]}"
    db.create_job(job_id, video_id)
    worker.q.put({"video_id": video_id, "src": final, "mode": "upload", "job_id": job_id})
    return {"video_id": video_id, "job_id": job_id, "status": "queued",
            "message": "Upload accepted - queued for CV processing"}


@api.get("/api/videos/{video_id}")
def video_detail(video_id: str):
    v = db.get_video(video_id)
    if not v:
        raise HTTPException(404, "Video not found")
    out = {k: v[k] for k in ("id", "name", "mode", "status", "detector", "width", "height",
                             "fps", "num_frames", "duration", "created_at", "error")}
    out["totals"] = json.loads(v["totals_json"]) if v["totals_json"] else None
    out["has_media"] = (MEDIA_DIR / f"{video_id}.mp4").exists()
    return out


@api.get("/api/videos/{video_id}/dataset")
def video_dataset(video_id: str):
    v = db.get_video(video_id)
    if not v:
        raise HTTPException(404, "Video not found")
    path = DATASETS_DIR / f"{video_id}.json"
    if not path.exists():
        raise HTTPException(404, "Dataset not ready for this video")
    return FileResponse(str(path), media_type="application/json")


@api.get("/api/videos/{video_id}/media")
def video_media(video_id: str, range: str | None = Header(None)):
    path = MEDIA_DIR / f"{video_id}.mp4"
    if not path.exists():
        raise HTTPException(404, "Media not found")
    file_size = path.stat().st_size
    content_type = "video/mp4"
    headers_base = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
    }
    if range:
        try:
            unit, rng = range.split("=")
            start_s, end_s = (rng.split("-") + [""])[:2]
            start = int(start_s) if start_s else 0
            end = int(end_s) if end_s else file_size - 1
            end = min(end, file_size - 1)
            if start > end or start >= file_size:
                return JSONResponse(status_code=416,
                                    content={"error": "invalid range"},
                                    headers={"Content-Range": f"bytes */{file_size}"})
            length = end - start + 1
            def iter_file():
                with open(path, "rb") as f:
                    f.seek(start)
                    remaining = length
                    while remaining > 0:
                        chunk = f.read(min(1 << 20, remaining))
                        if not chunk:
                            break
                        remaining -= len(chunk)
                        yield chunk
            return StreamingResponse(iter_file(), status_code=206, media_type=content_type,
                                     headers={**headers_base,
                                              "Content-Range": f"bytes {start}-{end}/{file_size}",
                                              "Content-Length": str(length)})
        except ValueError:
            pass
    return FileResponse(str(path), media_type=content_type, headers=headers_base)


@api.post("/api/videos/{video_id}/reprocess")
def reprocess_video(video_id: str):
    """Re-run the CV pipeline on an existing clip with the CURRENT settings
    (detector model, thresholds, tracking parameters)."""
    v = db.get_video(video_id)
    if not v:
        raise HTTPException(404, "Video not found")
    media = MEDIA_DIR / f"{video_id}.mp4"
    if not media.exists():
        raise HTTPException(409, "Media file missing - re-upload the clip")
    job_id = f"job-{uuid.uuid4().hex[:10]}"
    db.create_job(job_id, video_id)
    db.set_video_status(video_id, "queued")
    worker.q.put({"video_id": video_id, "src": media,
                  "mode": v["mode"], "job_id": job_id})
    emit_threadsafe("video:queued", {"video_id": video_id, "job_id": job_id})
    return {"ok": True, "job_id": job_id,
            "message": "Re-processing queued with current settings"}


@api.delete("/api/videos/{video_id}")
def delete_video(video_id: str):
    v = db.get_video(video_id)
    if not v:
        raise HTTPException(404, "Video not found")
    if video_id == "demo-sim-01":
        raise HTTPException(400, "The bundled demo dataset cannot be deleted")
    db.delete_video(video_id)
    for p in (MEDIA_DIR / f"{video_id}.mp4", DATASETS_DIR / f"{video_id}.json"):
        p.unlink(missing_ok=True)
    emit_threadsafe("video:deleted", {"video_id": video_id})
    return {"ok": True}


@api.get("/api/jobs/{job_id}")
def job_status(job_id: str):
    j = db.get_job(job_id)
    if not j:
        raise HTTPException(404, "Job not found")
    return j


@api.put("/api/videos/{video_id}/zones")
def set_video_zones(video_id: str, zones: list[dict]):
    """Recompute zone analytics from stored trajectories (no re-detection)."""
    from .analytics import ZoneEngine, EventEngine
    path = DATASETS_DIR / f"{video_id}.json"
    if not path.exists():
        raise HTTPException(404, "Dataset not ready")
    with open(path) as f:
        dataset = json.load(f)
    meta = dataset["video"]
    zone_engine = ZoneEngine(zones, meta["width"], meta["height"])
    for rec in dataset["frames"]:
        zone_engine.update(rec["f"], rec["t"], rec["objects"])
    dataset["zones"] = zones
    dataset["zone_stats"] = zone_engine.stats
    dataset["occupancy"] = zone_engine.occupancy_history
    old_other = [e for e in dataset["events"] if e["type"] not in ("zone_enter", "crossing")]
    dataset["events"] = sorted(old_other + zone_engine.events, key=lambda e: (e["t"], e["type"]))
    dataset["totals"]["crossing_events"] = sum(1 for e in dataset["events"] if e["type"] == "crossing")
    with open(path, "w") as f:
        json.dump(dataset, f, separators=(",", ":"))
    db.set_video_status(video_id, "ready", totals=dataset["totals"])
    emit_threadsafe("video:zones-updated", {"video_id": video_id})
    return {"ok": True, "zone_stats": zone_engine.stats}


@api.post("/api/demo/regenerate")
def regenerate_demo():
    threading.Thread(target=ensure_demo, kwargs={"force": True}, daemon=True).start()
    return {"ok": True, "message": "Demo regeneration started"}


# ------------------------------------------------------------------ #
# socket.io handlers
@sio.on("connect")
async def on_connect(sid, environ):
    demo = db.get_video("demo-sim-01")
    await sio.emit("status", {
        "ok": True,
        "yolo": yolo_available(),
        "detector": _detector_label(),
        "demo_ready": bool(demo and demo["status"] == "ready"),
        "demo_status": demo["status"] if demo else "pending",
        "jobs_active": db.active_job_count(),
        "uptime_s": round(time.time() - T0, 1),
    }, to=sid)


@sio.on("ping")
async def on_ping(sid):
    await sio.emit("pong", {"t": time.time()}, to=sid)


# ------------------------------------------------------------------ #
@api.on_event("startup")
async def startup():
    global _loop
    _loop = asyncio.get_running_loop()
    db.init_db()
    _start_background()
