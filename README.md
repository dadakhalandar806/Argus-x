# ARGUS-X — Intelligent Multi-Object Tracking & Identity Recovery System

A real-time surveillance-style object-tracking dashboard with a **real computer-vision backend**: YOLOv11 detection → ByteTrack-style two-stage association → multi-cue appearance re-identification → identity memory with **same-ID re-appearances** → analytics (speed, zones, events) → live overlay.

![stack](https://img.shields.io/badge/Next.js-16-black) ![python](https://img.shields.io/badge/Python-3.10%2B-blue) ![cv](https://img.shields.io/badge/YOLO-v11-red) ![license](https://img.shields.io/badge/license-private-lightgrey)

## What it does

| Capability | How it works |
| --- | --- |
| **Detection** | YOLOv11s @ 960px (auto-falls back to a MOG2 background-subtraction + shape-classification detector when ultralytics/torch is unavailable — every environment gets a working backend) |
| **PERSON / OBJECT / BOTH modes** | One click re-scopes the overlay and every analytics panel instantly and persists the target to the engine (persons only / vehicles+bicycles only / everything) |
| **Ordered IDs** | Confirmed identities are renumbered **1..N in order of first appearance** — the overlay shows `PERSON ID: 01`, `02`, `03`… exactly as objects enter the scene |
| **Identity memory** | Kalman prediction keeps LOST tracks alive for 30s; multi-cue re-id (head / torso / shape / motion) restores the identity after occlusion; a deferred-merge handles legs-first re-entries; a **closed-identity revival** re-locks the SAME id even after the memory window expired |
| **Speed analysis** | Per-track px/s → m/s series calibrated on frame size + class, with live speed labels on the overlay |
| **Live demo feed** | A synthetic 46s intersection scene (`SIM-CAM-01`) is rendered on first boot and processed through the real pipeline — no sample media needs to be committed |
| **Uploads** | Drop MP4/AVI/MOV → ffmpeg-normalised to H.264 → processed → full analytics per clip |

## Architecture

```
argus-x/
├── src/                          # Next.js 16 dashboard (App Router, TS, Tailwind 4)
│   ├── app/page.tsx              # command-center layout (live / upload / recovery / reports / settings)
│   ├── app/api/[...path]/route.ts# REST proxy → CV engine (port 3030)
│   ├── app/socketio/route.ts     # socket.io upgrade proxy (live job + telemetry stream)
│   ├── app/api/ensure-engine/    # boots the CV engine on demand
│   ├── components/argus/         # VideoPanel + TrackingOverlay (rAF canvas) + 4 analytics panels
│   ├── store/dashboard.ts        # zustand store, detect-mode scoping (classInScope)
│   └── lib/cvSpawn.ts            # robust engine bootstrap (any cwd / OS / runtime)
├── mini-services/argus-cv/       # Python CV service (FastAPI + socket.io, port 3030)
│   ├── argus/detector.py         # YoloDetector (yolo11s@960) + BgSubDetector fallback
│   ├── argus/tracker.py          # Kalman + Hungarian 2-stage association + multi-cue re-id + revival
│   ├── argus/pipeline.py         # process_video → dataset JSON (frames, tracks, events, recoveries)
│   ├── argus/analytics.py        # zones, events, speed series, behaviour stats
│   ├── argus/demo_gen.py         # synthetic 46s surveillance scene renderer
│   ├── argus/main.py             # REST + socket.io API, job worker queue
│   ├── argus/config.py           # defaults (tunable at runtime via /api/settings)
│   ├── yolo11s.pt / yolo11n.pt   # YOLO weights (committed, ~19MB / ~5MB)
│   └── requirements.txt          # full local dev deps
├── prisma/schema.prisma          # sqlite: app registry (videos, jobs, settings)
├── scripts/copy-standalone.mjs   # cross-platform post-build asset copy
├── scripts/start-standalone.mjs  # cross-platform production launcher
├── .zscripts/                    # deployment packaging scripts (z.ai / FC-style runtime)
└── requirements.txt              # LEAN production deps (bundled into deploy packages)
```

## Quick start (VS Code)

**Prerequisites:** Node.js 20+ (or Bun), Python 3.10+, and optionally ffmpeg (nicer upload/demo playback — `winget install ffmpeg` / `brew install ffmpeg` / `sudo apt install ffmpeg`).

```bash
# 1 — frontend deps
npm install            # or: bun install

# 2 — python CV engine deps (create a venv in the project root)
python -m venv .venv
# Windows:
.venv\Scripts\pip install -r mini-services/argus-cv/requirements.txt
# macOS/Linux:
.venv/bin/pip install -r mini-services/argus-cv/requirements.txt

# 3 — database
npx prisma db push     # creates db/custom.db from DATABASE_URL in .env

# 4 — run (one terminal is enough)
npm run dev            # Next.js on :3000 — auto-boots the CV engine on :3030
```

Open **http://localhost:3000** — the demo feed renders + processes itself on first boot (~1 min), then everything is live.

> The dashboard auto-spawns the CV engine via `src/lib/cvSpawn.ts` (project `.venv` → activated venv `python` → system python; on Windows a missing `python3` automatically retries with `python`). Prefer manual? Run `npm run engine` in a second terminal.

### Production build

```bash
npm run build   # next build + standalone asset copy
npm run start   # NODE_ENV=production node .next/standalone/server.js
```

## Detection-target modes

- **PERSON** — persons only (`class 0`)
- **OBJECT** — vehicles / bicycles / other movers only
- **BOTH** — everything

Switching the target instantly re-scopes the running dataset overlay **and** is persisted to the engine (`PUT /api/settings` → `detect_targets`), so the next processing run detects exactly the requested class. Panels (OBJECT TRACKING / IDENTITY MEMORY / SPEED ANALYSIS / OBJECT TYPES) all follow the active mode.

## CV engine API (port 3030)

| Endpoint | Description |
| --- | --- |
| `GET /api/health` | engine status, detector in use, demo status |
| `GET /api/videos` · `GET /api/videos/{id}` | registry + per-video stats |
| `GET /api/dataset/{id}` | full tracking dataset (frames, tracks, events, recoveries, zones, insights) |
| `POST /api/videos/upload` | upload + queue processing |
| `POST /api/videos/{id}/reprocess` | re-run with current settings |
| `GET/PUT /api/settings` | engine tuning (confidence, stride, re-id thresholds, target…) |
| `POST /api/demo/regenerate` | re-render + re-process the demo feed |
| `GET /api/media/{file}` | video streaming (range requests) |
| socket.io | `job:update`, `video:ready`, `demo:ready`, `status` |

## Tuning the tracker

All knobs live in `argus/config.py` `DEFAULT_SETTINGS` and are editable at runtime in **Settings**: `det_confidence`, `yolo_imgsz`, `yolo_model`, `analysis_stride`, `max_lost_seconds` (identity-memory window, default 30s), `reid_similarity_threshold`, `reid_merge_head_threshold`, `reid_max_motion_error_px`.

## Deploying (z.ai / FC-style package)

`.zscripts/build.sh` packages a standalone Next.js + the CV service + a **bundled CPython** (wheels are version-locked, so the interpreter ships too) + lean `requirements.txt` (no torch → the engine honestly reports `BG-SUB` and still detects/tracks/re-ids; where ultralytics is available it auto-upgrades to YOLOv11). `start.sh` launches Next, the CV engine and Caddy, seeding a writable data dir (`ARGUS_DATA_DIR=/tmp/argus-data`).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `CV BACKEND OFFLINE` badge | engine not started — `npm run engine`, or check `.zscripts/argus-cv-service.log`; on Windows activate the venv before `npm run dev` |
| Demo video won't play | install ffmpeg (the demo still generates + tracks without it) |
| `ultralytics` not used | engine fell back to BG-SUB — `pip install ultralytics` into the venv and restart |
| Upload rejected | MP4/AVI/MOV only, ≤ 200MB (`MAX_UPLOAD_MB`) |
| DB errors on boot | `npx prisma db push` |
