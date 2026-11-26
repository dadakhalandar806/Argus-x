"""Synthetic surveillance demo scene generator.

Draws a stylised top-down city-intersection ("SIM-CAM-01") with choreographed
agents: pedestrians, vehicles, a bicycle, a loitering pedestrian and a scripted
occlusion behind a kiosk -- designed to exercise identity recovery.

IMPORTANT: the *video* is simulated, but the tracking results shown in the
dashboard come from running this video through the real ARGUS-X detection +
tracking pipeline (BG-SUB detector -> Kalman -> Hungarian association ->
appearance re-ID).  The dashboard labels all demo data accordingly.
"""
from __future__ import annotations

import math
import random

import cv2
import numpy as np

W, H = 1280, 720
FPS = 25
DURATION = 46.0
N_FRAMES = int(DURATION * FPS)

ROAD_V = (500, 790)     # vertical road x-range
ROAD_H = (280, 445)     # horizontal road y-range
KIOSK = (580, 118, 140, 130)   # occluder: x, y, w, h (painted over agents)

random.seed(7)

# module-level caches (built on first draw_scene call)
_BG: np.ndarray | None = None
_VIGN: np.ndarray | None = None
_NOISE: list[np.ndarray] = []


def _build_static() -> None:
    """Render the static background, vignette mask and noise frames ONCE."""
    global _BG, _VIGN, _NOISE
    img = np.zeros((H, W, 3), dtype=np.uint8)
    img[:] = (28, 34, 40)                                   # sidewalk base
    cv2.rectangle(img, (ROAD_V[0], 0), (ROAD_V[1], H), (42, 42, 46), -1)   # vertical road
    cv2.rectangle(img, (0, ROAD_H[0]), (W, ROAD_H[1]), (42, 42, 46), -1)   # horizontal road
    cv2.rectangle(img, (ROAD_V[0], ROAD_H[0]), (ROAD_V[1], ROAD_H[1]), (42, 42, 46), -1)
    for y in range(8, H, 60):
        cv2.rectangle(img, (ROAD_V[0] + 142, y), (ROAD_V[0] + 148, y + 30), (110, 110, 112), -1)
    for x in range(8, W, 60):
        cv2.rectangle(img, (x, ROAD_H[0] + 78), (x + 30, ROAD_H[0] + 84), (110, 110, 112), -1)
    for i in range(9):                                       # crosswalks
        x = ROAD_V[0] + 8 + i * 32
        cv2.rectangle(img, (x, ROAD_H[1] + 8), (x + 20, ROAD_H[1] + 44), (160, 165, 170), -1)
        cv2.rectangle(img, (x, ROAD_H[0] - 44), (x + 20, ROAD_H[0] - 8), (160, 165, 170), -1)
    cv2.line(img, (ROAD_V[0], 0), (ROAD_V[0], H), (70, 74, 80), 2)
    cv2.line(img, (ROAD_V[1], 0), (ROAD_V[1], H), (70, 74, 80), 2)
    cv2.line(img, (0, ROAD_H[0]), (W, ROAD_H[0]), (70, 74, 80), 2)
    cv2.line(img, (0, ROAD_H[1]), (W, ROAD_H[1]), (70, 74, 80), 2)
    cv2.rectangle(img, (0, 0), (180, 70), (38, 34, 32), -1)
    cv2.rectangle(img, (1100, 620), (1280, 700), (38, 34, 32), -1)
    _BG = img

    vign = np.zeros((H, W), np.float32)
    cv2.ellipse(vign, (W // 2, H // 2), (int(W * 0.72), int(H * 0.72)), 0, 0, 360, 255, -1)
    vign = cv2.GaussianBlur(vign, (201, 201), 0) / 255.0
    _VIGN = (0.35 + 0.65 * vign)[..., None].astype(np.float32)

    rng = np.random.default_rng(11)
    for _ in range(10):
        n = rng.normal(0, 4.0, (H, W, 3)).astype(np.int16)
        _NOISE.append(n)


def _lerp(a, b, u):
    return a + (b - a) * u


class Agent:
    """Waypoint-driven moving object."""

    def __init__(self, kind, color, path, speed, start_t=0.0, name="",
                 face=None, recolor=None):
        self.kind = kind          # person | vehicle | bicycle
        self.color = color
        self.face = face          # head colour = per-identity biometric anchor
        self.recolor = recolor    # (t_change, new_color) scripted clothing change
        self.path = path          # [(x, y), ...]
        self.speed = speed        # px/s
        self.start_t = start_t
        self.name = name
        # pre-compute cumulative segment lengths
        self.seg = []
        total = 0.0
        for i in range(len(path) - 1):
            d = math.dist(path[i], path[i + 1])
            self.seg.append((path[i], path[i + 1], d, total))
            total += d
        self.total = total
        self.moving = True        # vehicle/person can pause (loiter)

    def position(self, t: float):
        """Return (x, y) or None when outside the scene."""
        u = (t - self.start_t) * self.speed
        if u < 0 or u >= self.total:
            return None
        for p0, p1, d, start in self.seg:
            if start <= u <= start + d:
                f = (u - start) / max(d, 1e-6)
                return _lerp(p0[0], p1[0], f), _lerp(p0[1], p1[1], f)
        return None


def build_agents() -> list[Agent]:
    """Choreographed scene.  Lanes and timings are de-conflicted so blobs
    never overlap: every identity in the tracking results should correspond to
    exactly ONE scripted agent (verified by the integration test)."""
    agents: list[Agent] = []
    # --- pedestrians -----------------------------------------------------------
    # every person gets a DISTINCT face/head colour: the tracker's head-region
    # descriptor locks onto it, so identities survive torso clothing changes.
    # P1: top-left sidewalk, scripted loiter window inside Zone A
    agents.append(Agent("person", (188, 132, 96),
                        [(60, 150), (300, 148), (330, 180), (335, 230), (330, 268), (200, 272), (95, 250)],
                        38, 0.0, face=(70, 165, 235)))
    agents[-1].pause = (3.0, 8.5)                    # scripted loiter (3s..8.5s)
    # P2: top road, left -> right (clears the HUD corner, above the kiosk)
    agents.append(Agent("person", (96, 172, 220),
                        [(240, 60), (520, 58), (750, 54), (1000, 50), (1240, 46)],
                        55, 1.0, face=(60, 215, 245)))
    # P3: THE identity-recovery showcase.  Enters the kiosk occlusion at
    # ~9.7s, CHANGES CLOTHES while hidden (light blue -> green torso at 11.3s),
    # re-emerges legs-first ~13.0s and shows its face again ~13.7s.  The
    # engine must restore the SAME identity despite the clothing change.
    agents.append(Agent("person", (150, 210, 240),
                        [(560, 40), (600, 95), (622, 150), (640, 200), (652, 248),
                         (648, 300), (642, 345)],
                        42, 7.5, face=(90, 90, 240), recolor=(11.3, (80, 200, 90))))
    # P4: bottom road, right -> left
    agents.append(Agent("person", (60, 60, 230),
                        [(950, 640), (820, 610), (700, 585), (600, 560), (520, 540), (430, 520), (330, 505), (180, 498)],
                        60, 2.0, face=(95, 210, 105)))
    # P5: mid-right sidewalk lane (well below P2, right of the kiosk)
    agents.append(Agent("person", (40, 120, 240),
                        [(1220, 205), (1080, 202), (960, 199), (860, 196)],
                        48, 10.0, face=(225, 215, 75)))
    # P6: lower sidewalk, right -> left
    agents.append(Agent("person", (170, 66, 122),
                        [(1230, 560), (1050, 545), (880, 530), (760, 520), (640, 515), (520, 512)],
                        52, 14.5, face=(245, 135, 55)))
    # P7: bottom-left corner
    agents.append(Agent("person", (120, 190, 90),
                        [(140, 640), (260, 630), (380, 622), (470, 618)],
                        44, 20.0, face=(215, 85, 165)))
    # P8: vertical stroll crossing the bottom sidewalk and exiting at the top
    agents.append(Agent("person", (200, 200, 60),
                        [(470, 690), (474, 610), (478, 540), (482, 470), (486, 400),
                         (490, 340), (492, 270), (494, 200), (496, 130), (498, 60), (500, -10)],
                        40, 18.0, face=(155, 105, 245)))
    # --- vehicles ---------------------------------------------------------------
    agents.append(Agent("vehicle", (60, 60, 200),          # V1 fast -> speeding alert
                        [(600, -70), (604, 60), (610, 210), (620, 360), (628, 470), (636, 620), (640, 790)],
                        150, 0.5))
    agents.append(Agent("vehicle", (90, 140, 250),         # V2 upward, right lane
                        [(775, 790), (771, 640), (765, 500), (757, 380), (751, 250), (747, 110), (745, -80)],
                        85, 12.0))
    agents.append(Agent("vehicle", (50, 90, 235),          # V3 horizontal, lower lane ->
                        [(250, 425), (390, 420), (540, 417), (690, 414), (840, 411), (1000, 408), (1180, 405), (1330, 403)],
                        110, 12.5))
    agents.append(Agent("vehicle", (160, 160, 90),         # V4 horizontal, upper lane <-
                        [(1120, 368), (940, 362), (780, 356), (640, 350), (520, 345), (400, 340), (260, 336), (120, 332), (-90, 326)],
                        72, 10.0))
    # --- bicycles ---------------------------------------------------------------
    agents.append(Agent("bicycle", (30, 200, 255),         # bike A: bottom road ->
                        [(640, 660), (760, 648), (900, 636), (1040, 626), (1180, 620), (1300, 616)],
                        88, 24.0))
    agents.append(Agent("bicycle", (255, 255, 255),        # bike B: top road then down the right edge
                        [(1160, 80), (1040, 92), (920, 104), (820, 116), (762, 150), (770, 225),
                         (778, 300), (786, 420), (790, 520), (794, 650), (796, 760)],
                        95, 23.5))
    return agents


def agent_position(agent: Agent, t: float):
    """Position at time t; freezes (with subtle fidget) during scripted pauses.
    Returns None when the agent is outside the scene."""
    pause = getattr(agent, "pause", None)
    if pause:
        t0, t1 = pause
        if t0 <= t <= t1:
            t = t0                     # freeze exactly where the pause began
        elif t > t1:
            t = t - (t1 - t0)          # resume as if the pause never happened
    u = (t - agent.start_t) * agent.speed
    if u < 0 or u >= agent.total:
        return None
    for p0, p1, d, start in agent.seg:
        if start <= u <= start + d:
            f = (u - start) / max(d, 1e-6)
            x = _lerp(p0[0], p1[0], f)
            y = _lerp(p0[1], p1[1], f)
            if pause and t0 <= t <= t1:
                # breathing / weight-shift fidget keeps the blob "live" for the
                # background-subtraction detector (real humans never freeze)
                x += 2.5 * math.sin(t * 2.1)
                y += 1.5 * math.cos(t * 1.7)
            return x, y
    return None


def draw_scene(t: float, agents: list[Agent]) -> np.ndarray:
    if _BG is None:
        _build_static()
    img = _BG.copy()

    # ---------- agents ----------
    visible: list[tuple[float, float, Agent]] = []
    for a in agents:
        pos = agent_position(a, t)
        if pos is None:
            continue
        visible.append((pos[0], pos[1], a))

    # draw order: bicycles/persons first, vehicles later (painter's algo by y)
    visible.sort(key=lambda v: v[1])
    for x, y, a in visible:
        if a.kind == "person":
            color = a.color
            if a.recolor and t >= a.recolor[0]:
                color = a.recolor[1]           # scripted clothing change
            _draw_person(img, x, y, color, t, a.face or (150, 160, 170))
        elif a.kind == "vehicle":
            _draw_vehicle(img, x, y, a.color)
        else:
            _draw_bicycle(img, x, y, a.color)

    # the kiosk -- painted LAST so agents passing behind it are fully occluded
    kx, ky, kw, kh = KIOSK
    cv2.rectangle(img, (kx, ky), (kx + kw, ky + kh), (58, 52, 46), -1)
    cv2.rectangle(img, (kx + 4, ky + 4), (kx + kw - 4, ky + kh - 4), (74, 66, 56), 1)
    cv2.putText(img, "KIOSK", (kx + 34, ky + kh - 12), cv2.FONT_HERSHEY_SIMPLEX,
                0.42, (110, 100, 90), 1, cv2.LINE_AA)

    # ---------- camera overlay (part of the synthetic feed) ----------
    _draw_hud(img, t)
    # cached vignette multiply + cycled cached noise (fast uint paths)
    out = cv2.multiply(img.astype(np.float32), _VIGN)          # vignette
    out += _NOISE[int(t * FPS) % len(_NOISE)]
    np.clip(out, 0, 255, out=out)
    return out.astype(np.uint8)


def _draw_person(img, x, y, color, t, face=(150, 160, 170)):
    x, y = int(x), int(y)
    bob = int(1.6 * math.sin(t * 9.0))
    cv2.ellipse(img, (x, y + 12), (9, 4), 0, 0, 360, (18, 18, 20), -1)
    cv2.rectangle(img, (x - 6, y - 16 + bob), (x + 6, y + 8), color, -1)      # torso
    cv2.rectangle(img, (x - 4, y + 6), (x + 4, y + 13), tuple(int(c * 0.6) for c in color), -1)  # legs
    # head = identity anchor: distinct per-person face colour (bigger blob so
    # the tracker's head-band descriptor locks onto it)
    cv2.circle(img, (x, y - 22 + bob), 7, face, -1)
    cv2.circle(img, (x, y - 22 + bob), 7, tuple(int(c * 0.55) for c in face), 1)
    cv2.rectangle(img, (x - 5, y - 15 + bob), (x + 5, y - 12 + bob), tuple(int(c * 0.75) for c in face), -1)  # hair band


def _draw_vehicle(img, x, y, color):
    x, y = int(x), int(y)
    cv2.rectangle(img, (x - 30, y - 16), (x + 30, y + 16), color, -1)
    cv2.rectangle(img, (x - 22, y - 11), (x + 22, y - 2), (40, 42, 46), -1)   # windshield
    cv2.rectangle(img, (x - 22, y + 6), (x + 22, y + 12), (40, 42, 46), -1)
    cv2.circle(img, (x - 20, y + 16), 4, (60, 60, 60), -1)
    cv2.circle(img, (x + 20, y + 16), 4, (60, 60, 60), -1)
    cv2.circle(img, (x - 20, y - 16), 4, (60, 60, 60), -1)
    cv2.circle(img, (x + 20, y - 16), 4, (60, 60, 60), -1)
    cv2.circle(img, (x - 26, y - 17), 2, (120, 220, 255), -1)                 # headlights
    cv2.circle(img, (x + 26, y - 17), 2, (120, 220, 255), -1)


def _draw_bicycle(img, x, y, color):
    x, y = int(x), int(y)
    cv2.circle(img, (x - 10, y + 6), 8, color, -1)                    # solid wheels
    cv2.circle(img, (x + 10, y + 6), 8, color, -1)
    cv2.circle(img, (x - 10, y + 6), 3, (30, 30, 30), -1)             # hubs
    cv2.circle(img, (x + 10, y + 6), 3, (30, 30, 30), -1)
    cv2.line(img, (x - 10, y + 6), (x, y - 8), color, 2)
    cv2.line(img, (x + 10, y + 6), (x, y - 8), color, 2)
    cv2.line(img, (x - 10, y + 6), (x + 10, y + 6), color, 2)
    cv2.circle(img, (x, y - 15), 6, (150, 160, 170), -1)              # rider head
    cv2.ellipse(img, (x, y - 6), (6, 8), 0, 0, 360, color, -1)        # rider body


def _draw_hud(img, t):
    """Burned-in camera HUD — bottom-LEFT corner only: it must stay clear of
    agent paths (no blob occlusion) and of the dashboard's DOM overlay chips
    (which occupy the video's top corners and the bottom-right card slot)."""
    total = int(t)
    tc = f"{total // 60:02d}:{total % 60:02d}:{int((t % 1) * 25):02d}"
    bw, bh = 132, 30
    bx, by = 14, H - bh - 12
    cv2.rectangle(img, (bx, by), (bx + bw, by + bh), (0, 0, 0), -1)
    cv2.putText(img, tc, (bx + 12, by + bh - 10), cv2.FONT_HERSHEY_SIMPLEX,
                0.55, (150, 200, 255), 1, cv2.LINE_AA)


def generate(output_path: str, progress_cb=None) -> dict:
    """Render the synthetic feed to MP4. Returns video metadata."""
    agents = build_agents()
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    vw = cv2.VideoWriter(output_path, fourcc, FPS, (W, H))
    if not vw.isOpened():
        raise RuntimeError("VideoWriter failed to open")
    for f in range(N_FRAMES):
        t = f / FPS
        vw.write(draw_scene(t, agents))
        if progress_cb and f % 100 == 0:
            progress_cb(f / N_FRAMES)
    vw.release()
    return {"width": W, "height": H, "fps": FPS, "num_frames": N_FRAMES,
            "duration": DURATION}
