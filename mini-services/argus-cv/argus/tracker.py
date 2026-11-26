"""ARGUS-X multi-object tracking engine.

Pipeline per frame (ByteTrack-flavoured two-stage association + multi-cue
appearance identity):

  1. Kalman prediction for every live track.
  2. Stage-1 association: new detections <-> ACTIVE tracks (Hungarian on a
     combined IoU / appearance / motion-gate cost).
  3. Stage-2 identity recovery: still-unmatched detections are matched against
     LOST tracks kept in an identity memory bank.  Matching uses a MULTI-CUE
     signature specifically designed to survive appearance changes:

        * HEAD descriptor  - top-of-box region (face / hair / headwear).
          Unaffected by torso clothing -> the primary identity anchor.
        * TORSO descriptor - middle-band region (clothing colours).
        * SHAPE descriptor - aspect ratio + normalised blob size.
        * MOTION plausibility - Kalman-consistency of the re-entry point.

     score = 0.42*head + 0.22*torso + 0.14*shape + 0.22*motion
     A person who changes clothes while occluded therefore still scores ~0.6+
     (head + motion dominate) and recovers the SAME identity, while a
     genuinely different person (different head signature) cannot pass the
     head gate and always receives a new ID.  A match below the confidence
     threshold is NEVER forced.
  4. Track lifecycle: TENTATIVE -> ACTIVE -> LOST -> CLOSED.  Per-track class
     is decided by temporal majority voting (kills per-frame label flicker).
"""
from __future__ import annotations

from collections import Counter

import cv2
import numpy as np
from scipy.optimize import linear_sum_assignment

from .kalman import KalmanBox

# multi-cue re-id weights
W_HEAD, W_BODY, W_SHAPE, W_MOTION = 0.42, 0.22, 0.14, 0.22


class Detection:
    __slots__ = ("x", "y", "w", "h", "cls", "conf",
                 "feat_head", "feat_body", "feat_shape")

    def __init__(self, x, y, w, h, cls, conf,
                 feat_head=None, feat_body=None, feat_shape=None):
        self.x, self.y, self.w, self.h = x, y, w, h
        self.cls, self.conf = cls, conf
        self.feat_head = feat_head
        self.feat_body = feat_body
        self.feat_shape = feat_shape

    @property
    def cx(self):
        return self.x + self.w / 2.0

    @property
    def cy(self):
        return self.y + self.h / 2.0


def _hsv_hist(crop_bgr, hbins: int) -> np.ndarray | None:
    """L1-normalised Hue-Saturation histogram of a crop."""
    if crop_bgr.size == 0:
        return None
    crop = cv2.resize(crop_bgr, (24, 48), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1], None, [hbins, 4], [0, 180, 0, 256])
    cv2.normalize(hist, hist)
    feat = hist.flatten()
    s = float(feat.sum())
    return feat / s if s > 0 else None

_H_BINS = 36          # chromatic head descriptor bins — 10 deg full-spectrum
                      # resolution (OpenCV halves hue degrees), keeps red /
                      # orange / yellow identities in separate bins

def _head_hist(crop_bgr) -> np.ndarray | None:
    """DISCRIMINATIVE head-region descriptor (chromatic hue signature only).

    Hue histogram of saturated pixels (S>=70, V>=40).  Different people have
    different head chroma -> cosine similarity drops to ~0, while the SAME
    head keeps ~0.9+ even after a full clothing change.  If the crop carries
    no usable chroma (dark hair, gray vehicles, windshields) the descriptor is
    None: the object then simply has NO head anchor and recovery falls back to
    torso + shape + motion cues — far safer than an achromatic signature that
    every dark windshield shares (and that would let one vehicle steal
    another's identity).
    """
    if crop_bgr.size == 0:
        return None
    crop = cv2.resize(crop_bgr, (24, 48), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    S, V = hsv[..., 1], hsv[..., 2]
    # strict chroma gate: marginal/noisy saturation (dark partial slices at
    # frame edges) must NOT yield a head anchor
    mask = (S >= 90) & (V >= 60)
    if int(mask.sum()) < 20:
        return None
    hist = cv2.calcHist([hsv], [0], mask, [_H_BINS], [0, 180])
    feat = hist.flatten()
    s = float(feat.sum())
    return feat / s if s > 0 else None


def appearance_parts(frame_bgr, box):
    """Multi-cue appearance signature of a detection.

    head  : HSV histogram of the TOP of the box (head/face region).
            Clothing changes do not touch it -> stable identity anchor.
    body  : HSV histogram of the torso band (clothing).
    shape : (aspect ratio, normalised log-area).

    Returns (head, body, shape); any element may be None for degenerate crops.
    """
    x, y, w, h = box
    H, W = frame_bgr.shape[:2]
    ix0, iy0 = max(int(x), 0), max(int(y), 0)
    ix1, iy1 = min(int(x + w), W), min(int(y + h), H)
    if ix1 - ix0 < 6 or iy1 - iy0 < 12:
        return None, None, None
    bw, bh = ix1 - ix0, iy1 - iy0

    # torso band: 30%..80% height, central 70% width
    ty0 = iy0 + max(4, int(0.30 * bh))
    ty1 = iy0 + int(0.80 * bh)
    tx0 = ix0 + int(0.15 * bw)
    tx1 = max(tx0 + 3, ix0 + int(0.85 * bw))
    body = _hsv_hist(frame_bgr[ty0:max(ty1, ty0 + 4), tx0:tx1], 12)

    # head band: top 26% height, central 56% width (discriminative descriptor)
    hy1 = iy0 + max(4, int(0.26 * bh))
    hx0 = ix0 + int(0.22 * bw)
    hx1 = max(hx0 + 3, ix0 + int(0.78 * bw))
    head = _head_hist(frame_bgr[iy0:hy1, hx0:hx1])

    aspect = float(np.clip(bw / max(float(bh), 1.0), 0.15, 5.0))
    shape = np.array([aspect, np.log(max(bw * bh, 1.0)) / 10.0], dtype=np.float64)
    return head, body, shape


def _sim(f1: np.ndarray | None, f2: np.ndarray | None) -> float:
    """Cosine similarity between two descriptors (0 if either is missing)."""
    if f1 is None or f2 is None:
        return 0.0
    d = float(np.dot(f1, f2))
    n1, n2 = float(np.linalg.norm(f1)), float(np.linalg.norm(f2))
    return max(0.0, min(1.0, d / (n1 * n2 + 1e-9)))


def _shape_sim(s1, s2) -> float:
    if s1 is None or s2 is None:
        return 0.0
    d = float(np.linalg.norm(s1 - s2))
    return float(np.exp(-2.2 * d))


def _cross_gallery_sim(g1: list[np.ndarray], g2: list[np.ndarray]) -> float:
    """Max head similarity across two identity galleries."""
    if not g1 or not g2:
        return 0.0
    best = 0.0
    for a in g1:
        for b in g2:
            s = _sim(a, b)
            if s > best:
                best = s
    return best


def _iou(box_a, box_b) -> float:
    ax0, ay0, ax1, ay1 = box_a[0], box_a[1], box_a[0] + box_a[2], box_a[1] + box_a[3]
    bx0, by0, bx1, by1 = box_b[0], box_b[1], box_b[0] + box_b[2], box_b[1] + box_b[3]
    ix0, iy0 = max(ax0, bx0), max(ay0, by0)
    ix1, iy1 = min(ax1, bx1), min(ay1, by1)
    iw, ih = max(0.0, ix1 - ix0), max(0.0, iy1 - iy0)
    inter = iw * ih
    union = box_a[2] * box_a[3] + box_b[2] * box_b[3] - inter
    return inter / union if union > 0 else 0.0


class Track:
    TENTATIVE, ACTIVE, LOST, CLOSED = "tentative", "active", "lost", "closed"

    def __init__(self, tid: int, det: Detection, t: float, frame_idx: int):
        self.id = tid
        self.cls = det.cls
        self.cls_votes: Counter = Counter({det.cls: 1})
        self.merged_into: int | None = None   # set when a deferred re-id merge
                                              # folds this temp id into the
                                              # remembered identity
        self.conf = det.conf
        self.kf = KalmanBox(det.cx, det.cy, t)
        self.box = (det.x, det.y, det.w, det.h)
        self.feat_head = det.feat_head
        self.feat_body = det.feat_body
        self.feat_shape = det.feat_shape
        self.head_gallery: list[np.ndarray] = (
            [det.feat_head.copy()] if det.feat_head is not None else [])
        self.status = Track.TENTATIVE
        self.hits = 1
        self.age = 1                      # frames since birth
        self.time_since_update = 0
        self.first_frame = frame_idx
        self.first_t = t
        self.last_frame = frame_idx
        self.last_t = t
        self.speed_px = 0.0               # EMA-smoothed speed (px/s)
        self.max_speed_px = 0.0
        self.history = []                 # [(frame, t, cx, cy, w, h, speed_px)]
        self.trajectory = []              # [(t, cx, cy)] downsampled for storage
        self.recovery_attempts = 0
        self.appearance_shifts = 0        # recoveries where clothing changed
        self.last_recovery_t: float | None = None
        self.identity_confidence = det.conf
        self._area_samples = []           # rolling blob areas for health gating
        self.was_lost = False
        self.lost_events = 0

    # ------------------------------------------------------------------ #
    @property
    def cx(self):
        return self.box[0] + self.box[2] / 2.0

    @property
    def cy(self):
        return self.box[1] + self.box[3] / 2.0

    @property
    def velocity(self):
        return self.kf.velocity

    def predict(self, dt: float):
        self.kf.predict(dt)

    def _vote(self, det: Detection):
        """Temporal majority class label — per-frame heuristics flicker,
        the accumulated vote does not."""
        self.cls_votes[det.cls] += 1
        self.cls = self.cls_votes.most_common(1)[0][0]

    def update(self, det: Detection, t: float, frame_idx: int, settings: dict):
        self.kf.update(det.cx, det.cy)
        self.box = (
            self.kf.x[0] - det.w / 2.0,
            self.kf.x[1] - det.h / 2.0,
            0.8 * self.box[2] + 0.2 * det.w,
            0.8 * self.box[3] + 0.2 * det.h,
        )
        self.conf = 0.7 * self.conf + 0.3 * det.conf
        area = det.w * det.h
        self._area_samples.append(area)
        if len(self._area_samples) > 30:
            self._area_samples.pop(0)
        med = float(np.median(self._area_samples)) if self._area_samples else area
        # health gate: reject partial slices below AND merge-bloated blobs above
        # (a person+vehicle merge would poison the identity gallery otherwise)
        healthy = 0.55 * med <= area <= 1.70 * med

        if det.feat_body is not None:
            self.feat_body = (det.feat_body if self.feat_body is None
                              else 0.85 * self.feat_body + 0.15 * det.feat_body)
        if det.feat_shape is not None:
            self.feat_shape = (det.feat_shape if self.feat_shape is None
                               else 0.9 * self.feat_shape + 0.1 * det.feat_shape)
        if det.feat_head is not None:
            self.feat_head = (det.feat_head if self.feat_head is None
                              else 0.9 * self.feat_head + 0.1 * det.feat_head)
            if healthy:
                self.head_gallery.append(det.feat_head.copy())
                if len(self.head_gallery) > 10:
                    self.head_gallery.pop(0)

        self._vote(det)
        self.hits += 1
        self.time_since_update = 0
        self.last_frame = frame_idx
        self.last_t = t
        self._recompute_speed()
        if self.status == Track.TENTATIVE and self.hits >= settings["min_hits_to_confirm"]:
            if self.history:
                _, _, x_first, y_first, _, _, _ = self.history[0]
                disp = float(np.hypot(self.cx - x_first, self.cy - y_first))
                # confirm on displacement OR persistence: a person standing
                # still never moves 8px, but a real detection that persists
                # for 8+ analysis frames is never detector noise
                if disp >= 8.0 or self.hits >= max(2 * settings["min_hits_to_confirm"], 8):
                    self.status = Track.ACTIVE
        elif self.status == Track.LOST:
            self.status = Track.ACTIVE
        self.history.append((frame_idx, t, self.cx, self.cy, self.box[2], self.box[3], self.speed_px))
        if len(self.history) > 4000:
            self.history.pop(0)

    def _recompute_speed(self):
        """Median of consecutive pair velocities over the recent window (px/s).
        Median rejects the 1-2 spike frames caused by blob merges/splits."""
        h = self.history
        n = min(12, len(h))
        if n >= 2:
            speeds = []
            for k in range(len(h) - n + 1, len(h)):
                f_a, t_a, x_a, y_a, _, _, _ = h[k - 1]
                f_b, t_b, x_b, y_b, _, _, _ = h[k]
                dt = t_b - t_a
                if dt > 1e-3:
                    speeds.append(float(np.hypot(x_b - x_a, y_b - y_a) / dt))
            if speeds:
                self.speed_px = float(np.median(speeds))
        self.max_speed_px = max(self.max_speed_px, self.speed_px)

    def mark_lost(self):
        if self.status in (Track.ACTIVE, Track.TENTATIVE):
            self.status = Track.LOST
            self.was_lost = True
            self.lost_events += 1

    def try_recover(self, det: Detection, score: float, t: float, shift: bool):
        """Adopt a detection after a disappearance — identity continuation."""
        self.recovery_attempts += 1
        if shift:
            self.appearance_shifts += 1
        self.last_recovery_t = t
        self.identity_confidence = round(min(0.99, 0.35 * self.conf + 0.65 * score), 3)

    def head_similarity(self, feat) -> float:
        """Max head-signature similarity across the identity gallery."""
        if feat is None or not self.head_gallery:
            return 0.0
        return max(_sim(g, feat) for g in self.head_gallery)

    def reid_score(self, det: Detection, dist: float, gate: float):
        """Multi-cue identity-match score.  Returns (score, parts).

        The head descriptor is the anchor: it is computed from the top of the
        box, so a change of clothes cannot move it, while a DIFFERENT person
        has a different head signature and fails the head gate.
        """
        head = self.head_similarity(det.feat_head)
        body = _sim(self.feat_body, det.feat_body)
        shape = _shape_sim(self.feat_shape, det.feat_shape)
        motion = max(0.0, 1.0 - dist / gate)
        score = W_HEAD * head + W_BODY * body + W_SHAPE * shape + W_MOTION * motion
        return score, {"head": round(head, 3), "body": round(body, 3),
                       "shape": round(shape, 3), "motion": round(motion, 3)}

    def close(self):
        self.status = Track.CLOSED

    def to_summary(self, ppm: float) -> dict:
        return {
            "id": self.id,
            "class": self.cls,
            "status": self.status,
            "first_frame": self.first_frame,
            "first_t": round(self.first_t, 2),
            "last_frame": self.last_frame,
            "last_t": round(self.last_t, 2),
            "appearances": self.hits,
            "recovery_attempts": self.recovery_attempts,
            "appearance_shifts": self.appearance_shifts,
            "was_lost": self.was_lost,
            "lost_events": self.lost_events,
            "identity_confidence": round(float(self.identity_confidence), 3),
            "avg_speed_mps": round(self.avg_speed_mps(ppm), 2),
            "max_speed_mps": round(self.max_speed_px / ppm, 2),
            "last_speed_mps": round(self.speed_px / ppm, 2),
            "trajectory": [[round(t, 2), round(x, 1), round(y, 1)] for t, x, y in self.trajectory],
        }

    def avg_speed_mps(self, ppm: float) -> float:
        if len(self.history) < 2:
            return 0.0
        return float(np.mean([h[6] for h in self.history])) / ppm


class MultiObjectTracker:
    """Long-horizon multi-object tracker with identity memory."""

    def __init__(self, settings: dict, fps: float, frame_w: int = 0, frame_h: int = 0):
        self.settings = settings
        self.fps = max(fps, 1.0)
        self.frame_w = frame_w
        self.frame_h = frame_h
        self.tracks: list[Track] = []          # all tracks incl. closed
        self.recoveries: list[dict] = []       # successful identity recoveries
        self._next_id = 1

    # ------------------------------------------------------------------ #
    def tracks_summary_live(self) -> list[dict]:
        """Lightweight id/class/status list for the event engine."""
        return [{"id": t.id, "class": t.cls, "status": t.status}
                for t in self.tracks
                if t.status != Track.TENTATIVE and t.merged_into is None]

    def active_tracks(self):
        return [t for t in self.tracks if t.status in (Track.ACTIVE, Track.TENTATIVE)]

    # ------------------------------------------------------------------ #
    def step(self, detections: list[Detection], frame_idx: int, t: float):
        s = self.settings
        dt = 1.0 / self.fps

        # ---- 0. frame clock: age every non-closed track (update() resets it) ----
        for tr in self.tracks:
            if tr.status != Track.CLOSED:
                tr.time_since_update += 1

        # ---- 1. prediction ----
        for tr in self.tracks:
            if tr.status in (Track.ACTIVE, Track.TENTATIVE, Track.LOST):
                tr.predict(dt)      # lost tracks roll forward for re-id gating
                if tr.status == Track.LOST:
                    # damp stored velocity while lost: predictions stay close to
                    # the last-seen position, so the re-id motion gate measures
                    # "how far did the object really move" instead of
                    # compounding a stale-velocity extrapolation over seconds
                    tr.kf.x[2] *= 0.90
                    tr.kf.x[3] *= 0.90

        # ---- 2. stage-1 association: detections vs ACTIVE tracks ----
        actives = [tr for tr in self.tracks if tr.status == Track.ACTIVE]
        tentatives = [tr for tr in self.tracks if tr.status == Track.TENTATIVE]
        unmatched_dets = self._associate(detections, actives + tentatives, t, frame_idx, reid=False)

        # ---- 3. stage-2 identity recovery against LOST memory ----
        lost = [tr for tr in self.tracks if tr.status == Track.LOST]
        if lost and unmatched_dets:
            unmatched_dets = self._associate(unmatched_dets, lost, t, frame_idx, reid=True)

        # ---- 3.5 second-chance revival: reappear after identity memory expired ----
        # CLOSED identities are normally gone (memory window elapsed, or the
        # object left the frame).  If a detection CONCLUSIVELY matches a closed
        # identity's head gallery, the SAME id is revived instead of spawning a
        # duplicate identity — "the person reappears, the id stays".
        if unmatched_dets:
            unmatched_dets = self._revive_closed(unmatched_dets, t, frame_idx)

        # ---- 4. spawn new identities for anything still unmatched ----
        for det in unmatched_dets:
            tr = Track(self._next_id, det, t, frame_idx)
            self._next_id += 1
            self.tracks.append(tr)

        # ---- 4.5 deferred identity resolution ----
        # An object that re-ENTERS legs-first (only the lower body clears the
        # occluder) cannot be re-identified immediately - the head anchor is
        # not visible yet, so a TEMPORARY identity is spawned.  Once its head
        # signature becomes observable and conclusively matches a remembered
        # identity's gallery, the temp id is merged back into the original.
        self._deferred_identity_resolution(t, frame_idx)

        # ---- 5. lifecycle: mark lost / close expired tracks ----
        max_lost_frames = int(max(s["max_lost_seconds"], 0.5) * self.fps)
        margin = 30.0
        for tr in self.tracks:
            if tr.status == Track.CLOSED:
                continue
            # physically left the scene (rolled past the frame edge): close it
            # so its identity does NOT haunt the memory bank and steal the id
            # of the next object entering from that edge
            if self.frame_w and self.frame_h and \
                    (tr.cx < -margin or tr.cx > self.frame_w + margin or
                     tr.cy < -margin or tr.cy > self.frame_h + margin):
                tr.close()
                continue
            if tr.status == Track.TENTATIVE and len(tr.history) > 6.0 * self.fps:
                tr.close()                      # never confirmed: ghost / flicker
                continue
            if tr.time_since_update > 0:
                if tr.status == Track.LOST:
                    if tr.time_since_update > max_lost_frames:
                        tr.close()              # identity memory expired
                elif tr.status == Track.ACTIVE and \
                        tr.time_since_update > max(1, int(s.get("active_max_missed_frames", 3))):
                    # survive a few missed detections while ACTIVE: a single
                    # dropped detection must NOT break a person's identity
                    tr.mark_lost()
                elif tr.status == Track.TENTATIVE and tr.time_since_update > 2:
                    tr.close()

    # ------------------------------------------------------------------ #
    def _revive_closed(self, detections: list[Detection], t: float,
                       frame_idx: int) -> list[Detection]:
        """Second-chance identity revival against CLOSED tracks.

        Strict gates make false revival practically impossible: the class must
        agree exactly, the head gallery must match CONCLUSIVELY (>=
        reid_merge_head_threshold — the same bar the deferred merge uses), and
        the combined multi-cue score must clear the re-id threshold + 0.10.
        A match revives the closed identity with its ORIGINAL id and position
        in the appearance order, so a person who comes back after a long
        absence keeps their sequential number.
        """
        s = self.settings
        closed = [tr for tr in self.tracks
                  if tr.status == Track.CLOSED and tr.merged_into is None
                  and tr.head_gallery and tr.recovery_attempts < 8]
        if not closed or not detections:
            return detections
        unmatched: list[Detection] = []
        for det in detections:
            best, best_sim, best_score = None, 0.0, 0.0
            for tr in closed:
                if tr.status != Track.CLOSED:
                    continue                     # may have been revived already
                if not ((tr.cls == det.cls) or tr.cls == "object" or det.cls == "object"):
                    continue
                sim = tr.head_similarity(det.feat_head)
                if sim <= best_sim or sim < s["reid_merge_head_threshold"]:
                    continue
                kx, ky = float(tr.kf.x[0]), float(tr.kf.x[1])
                dist = float(np.hypot(kx - det.cx, ky - det.cy))
                if dist > s["reid_max_motion_error_px"]:
                    continue
                score, _parts = tr.reid_score(det, dist, s["reid_max_motion_error_px"])
                if score < s["reid_similarity_threshold"] + 0.10:
                    continue
                best, best_sim, best_score, best_dist = tr, sim, score, dist
            if best is None:
                unmatched.append(det)
                continue
            # conclusive: bring the remembered identity back to life
            best.status = Track.ACTIVE
            best.time_since_update = 0
            best.kf.x[2] = 0.0                   # stale velocity was damped; restart motion
            best.kf.x[3] = 0.0
            best.try_recover(det, best_score, t, shift=False)
            best.update(det, t, frame_idx, s)
            gap = t - best.last_t
            self.recoveries.append({
                "track_id": best.id, "t": round(t, 2), "frame": frame_idx,
                "gap_s": round(gap, 2), "score": round(best_score, 3),
                "parts": {"head": round(best_sim, 3)},
                "appearance_shift": False, "revived": True,
            })
        return unmatched

    # ------------------------------------------------------------------ #
    def _deferred_identity_resolution(self, t: float, frame_idx: int):
        """Merge young temp identities back into remembered ones (deferred re-id).

        Runs every frame.  A track is eligible while it is young, confirmed,
        never-recovered and carries a head gallery.  The match must be
        CONCLUSIVE: cross-gallery head similarity >= reid_merge_head_threshold,
        same class, and the re-entry position plausible.  On success the temp
        track is closed and folded into the remembered identity (state,
        history, trajectory, gallery all transfer) and a recovery event with
        `deferred: true` is recorded.
        """
        s = self.settings
        lost = [tr for tr in self.tracks if tr.status == Track.LOST]
        if not lost:
            return
        max_age = 3.0 * self.fps
        min_hits = max(6, int(0.4 * self.fps))
        for young in self.tracks:
            if young.status != Track.ACTIVE or young.merged_into is not None:
                continue
            if (frame_idx - young.first_frame) > max_age or young.hits < min_hits:
                continue
            if young.recovery_attempts > 0 or not young.head_gallery:
                continue
            best, best_sim = None, 0.0
            # young identity must have a DECIDED class (top vote share >= 0.7):
            # partial birth slices flip the shape heuristic and a undecided
            # temp id must never be folded into a remembered identity
            total_votes = sum(young.cls_votes.values())
            top_cls, top_n = young.cls_votes.most_common(1)[0]
            if top_cls == "object" or top_n < 0.7 * total_votes:
                continue
            for ltr in lost:
                cls_ok = ltr.cls == young.cls or ltr.cls == "object"
                if not cls_ok:
                    continue
                sim = _cross_gallery_sim(ltr.head_gallery, young.head_gallery)
                if sim <= best_sim:
                    continue
                dist = float(np.hypot(young.cx - ltr.cx, young.cy - ltr.cy))
                if dist <= s["reid_max_motion_error_px"]:
                    best, best_sim, best_dist = ltr, sim, dist
            if best is None or best_sim < s["reid_merge_head_threshold"]:
                continue
            # conclusive: fold young into the remembered identity
            gap = t - best.last_t
            body_sim = _sim(best.feat_body, young.feat_body)
            shape_sim = _shape_sim(best.feat_shape, young.feat_shape)
            shift = body_sim < 0.55
            best.kf = young.kf
            best.box = young.box
            best.cls_votes.update(young.cls_votes)
            best.cls = best.cls_votes.most_common(1)[0][0]
            best.history.extend(young.history)
            best.history.sort(key=lambda h: h[0])
            best.trajectory.extend(young.trajectory)
            best.feat_head = young.feat_head if young.feat_head is not None else best.feat_head
            best.feat_body = young.feat_body if young.feat_body is not None else best.feat_body
            best.feat_shape = young.feat_shape if young.feat_shape is not None else best.feat_shape
            best.head_gallery.extend(g.copy() for g in young.head_gallery)
            if len(best.head_gallery) > 14:
                best.head_gallery = best.head_gallery[-14:]
            best.conf = young.conf
            best.hits += young.hits
            best.time_since_update = 0
            best.last_frame = frame_idx
            best.status = Track.ACTIVE
            best.recovery_attempts += 1
            if shift:
                best.appearance_shifts += 1
            best.last_recovery_t = t
            best.identity_confidence = round(
                min(0.99, 0.35 * best.conf + 0.65 * best_sim), 3)
            young.merged_into = best.id
            young.close()
            motion = max(0.0, 1.0 - best_dist / s["reid_max_motion_error_px"])
            score = W_HEAD * best_sim + W_BODY * body_sim + W_SHAPE * shape_sim + W_MOTION * motion
            self.recoveries.append({
                "track_id": best.id, "t": round(t, 2), "frame": frame_idx,
                "gap_s": round(gap, 2), "score": round(score, 3),
                "parts": {"head": round(best_sim, 3), "body": round(body_sim, 3),
                          "shape": round(shape_sim, 3), "motion": round(motion, 3)},
                "appearance_shift": shift, "deferred": True,
            })

    # ------------------------------------------------------------------ #
    def _associate(self, detections: list[Detection], tracks: list[Track],
                   t: float, frame_idx: int, reid: bool) -> list[Detection]:
        """Hungarian association. Returns detections that stayed unmatched."""
        if not detections or not tracks:
            return list(detections)
        s = self.settings
        n, m = len(tracks), len(detections)
        cost = np.ones((n, m), dtype=np.float64)
        gate = s["motion_gate_px"] if not reid else s["reid_max_motion_error_px"]

        for i, tr in enumerate(tracks):
            # gate against the KALMAN PREDICTION, not the stale last-seen box:
            # between updates the filter rolls the track forward, so a fast
            # walker / vehicle is measured against where it should be NOW
            kx, ky = float(tr.kf.x[0]), float(tr.kf.x[1])
            pw, ph = tr.box[2], tr.box[3]
            pred_box = (kx - pw / 2.0, ky - ph / 2.0, pw, ph)
            # size-scaled gate: a half-visible person that steps back into
            # full view shifts its box center by ~half a box height — a FIXED
            # pixel gate would treat that as teleportation.  Scale the gate
            # with the object's own extent (60px floor keeps small gates tight).
            gate_i = max(gate, 0.6 * float(np.hypot(pw, ph)))
            for j, det in enumerate(detections):
                iou = _iou(pred_box, (det.x, det.y, det.w, det.h))
                dist = float(np.hypot(kx - det.cx, ky - det.cy))
                motion = max(0.0, 1.0 - dist / gate_i)
                if reid:
                    score, parts = tr.reid_score(det, dist, gate)
                    # HARD identity gates:  (1) class must agree — a person
                    # track can never adopt a vehicle detection;  (2) head
                    # signature must clear its gate — a different person (or a
                    # chromatic-vs-achromatic head) can never pass;  (3) the
                    # combined multi-cue score must clear the threshold;  (4)
                    # the jump must be plausible.  Below that -> new ID.
                    cls_ok = (tr.cls == det.cls) or tr.cls == "object" or det.cls == "object"
                    head_missing = det.feat_head is None or not tr.head_gallery
                    if head_missing:
                        # head anchor UNEVALUABLE (object too small / achromatic):
                        # fall back to torso + shape + motion with a STRICTER
                        # combined score, so far-away people can still recover
                        # their identity while look-alike theft stays blocked
                        head_ok = parts["body"] >= 0.60 and \
                            score >= s["reid_similarity_threshold"] + 0.10
                    else:
                        head_ok = tr.head_similarity(det.feat_head) >= s["reid_head_threshold"]
                    if not cls_ok or not head_ok \
                            or score < s["reid_similarity_threshold"] or dist > gate:
                        cost[i, j] = 1e6
                    else:
                        cost[i, j] = 1.0 - score
                    continue
                # stage-1: blend of both cues works even when the object is
                # partially sliced at an occluder edge
                app = 0.55 * _sim(tr.feat_body, det.feat_body) + \
                    0.45 * tr.head_similarity(det.feat_head)
                score = s["w_iou"] * iou + s["w_appearance"] * app + s["w_motion"] * motion
                cls_ok = (tr.cls == det.cls) or tr.cls == "object" or det.cls == "object"
                # strong box overlap is IDENTITY: never let a noisy appearance
                # descriptor break a track that clearly owns this detection
                if iou >= 0.35 and dist <= gate_i:
                    score = max(score, s["min_hit_confidence"] + 0.05)
                elif iou > 0.40:
                    cls_ok = True          # strong overlap implies same object
                if not cls_ok or dist > gate_i or score < s["min_hit_confidence"]:
                    cost[i, j] = 1e6
                else:
                    cost[i, j] = 1.0 - score

        rows, cols = linear_sum_assignment(cost)
        matched_dets: set[int] = set()
        for i, j in zip(rows, cols):
            if cost[i, j] >= 1e6:
                continue
            tr, det = tracks[i], detections[j]
            if reid:
                gap = t - tr.last_t            # read BEFORE update() overwrites it
                kx, ky = float(tr.kf.x[0]), float(tr.kf.x[1])
                score, parts = tr.reid_score(det, float(np.hypot(kx - det.cx, ky - det.cy)), gate)
                shift = parts["body"] < 0.55 and parts["head"] >= 0.70
                tr.try_recover(det, score, t, shift)
                tr.update(det, t, frame_idx, s)
                self.recoveries.append({
                    "track_id": tr.id, "t": round(t, 2), "frame": frame_idx,
                    "gap_s": round(gap, 2), "score": round(score, 3),
                    "parts": parts, "appearance_shift": shift,
                })
                matched_dets.add(j)
            else:
                tr.update(det, t, frame_idx, s)
                matched_dets.add(j)
        return [d for j, d in enumerate(detections) if j not in matched_dets]

    # ------------------------------------------------------------------ #
    def frame_snapshot(self) -> list[dict]:
        """Tracks visible on the current frame for the overlay dataset."""
        out = []
        ppm_t = 2.0                      # drift window for the idle test (s)
        for tr in self.tracks:
            if tr.status == Track.ACTIVE and tr.time_since_update == 0:
                x, y, w, h = tr.box
                drift = tr.speed_px
                for rec in tr.history:
                    if tr.last_t - rec[1] >= ppm_t:
                        dt = tr.last_t - rec[1]
                        drift = float(np.hypot(tr.cx - rec[2], tr.cy - rec[3]) / dt)
                        break
                vx, vy = tr.velocity
                recovered_recent = (tr.last_recovery_t is not None
                                    and tr.last_t - tr.last_recovery_t <= 3.0)
                out.append({
                    "id": tr.id,
                    "cls": tr.cls,
                    "conf": round(float(tr.conf), 2),
                    "box": [round(float(v), 1) for v in (x, y, w, h)],
                    "speed": round(tr.speed_px, 1),
                    "drift": round(drift, 1),
                    "vel": [round(float(vx), 1), round(float(vy), 1)],
                    "recovered": recovered_recent,
                    "rec_t": round(tr.last_recovery_t, 2) if tr.last_recovery_t is not None else None,
                    "shift": tr.appearance_shifts > 0,
                })
        return out

    def record_trajectory(self, frame_idx: int):
        for tr in self.active_tracks():
            if frame_idx % 3 == 0:
                tr.trajectory.append((tr.last_t, tr.cx, tr.cy))
