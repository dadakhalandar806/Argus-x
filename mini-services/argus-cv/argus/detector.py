"""Object detectors: YOLO (primary) and background-subtraction (fallback / demo)."""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np

from .tracker import Detection, appearance_parts

# COCO ids -> argus classes
YOLO_CLASS_MAP = {
    0: "person",
    1: "bicycle",
    2: "vehicle",
    3: "vehicle",      # motorcycle
    5: "vehicle",      # bus
    7: "vehicle",      # truck
}
YOLO_LABELS = {0: "person", 1: "bicycle", 2: "car", 3: "motorcycle", 5: "bus", 7: "truck"}

_yolo_models: dict[str, object] = {}
_yolo_failed = False


def yolo_available() -> bool:
    global _yolo_failed
    if _yolo_failed:
        return False
    try:
        get_yolo()
        return True
    except Exception:
        return False


def _resolve_weights(requested: str) -> str:
    """Pick the strongest weights actually present (requested -> s -> n)."""
    for name in (requested, "yolo11s", "yolo11n"):
        if Path(name).exists():
            return name
    # last resort: let ultralytics download the requested model
    return requested if requested.endswith(".pt") else f"{requested}.pt"


def get_yolo(requested: str = "yolo11s"):
    """Lazily load YOLO weights (cached per model name)."""
    weights = _resolve_weights(requested)
    if weights not in _yolo_models:
        from ultralytics import YOLO
        _yolo_models[weights] = YOLO(weights)
    return _yolo_models[weights]


def _target_coco_ids(settings: dict) -> list[int] | None:
    """COCO class ids matching the active detection target.

    "person" -> persons only; "object" -> vehicles / bicycles only;
    "both"/unknown -> everything (None = no filter at YOLO level).
    """
    targets = str(settings.get("detect_targets", "both")).lower()
    if targets == "person":
        return [cid for cid, cls in YOLO_CLASS_MAP.items() if cls == "person"]
    if targets == "object":
        return [cid for cid, cls in YOLO_CLASS_MAP.items() if cls != "person"]
    return None


class YoloDetector:
    """Real YOLOv11 detection on video frames.

    Defaults are tuned for MAXIMUM detection strength: the small-model /
    small-image configuration used before silently dropped whole frames of
    detections, which broke tracking continuity downstream.
    """

    def __init__(self, settings: dict):
        self.settings = settings
        requested = str(settings.get("yolo_model", "yolo11s"))
        self.name = Path(_resolve_weights(requested)).stem   # honest: really-loaded weights
        self.target_ids = _target_coco_ids(settings)
        self.model = get_yolo(requested)
        self.names = self.model.names

    def detect(self, frame_bgr) -> list[Detection]:
        s = self.settings
        results = self.model.predict(
            frame_bgr,
            imgsz=s.get("yolo_imgsz", 960),
            conf=s.get("det_confidence", 0.25),
            iou=0.5,                 # NMS overlap threshold (was 0.7 default: duplicate boxes)
            max_det=100,
            classes=self.target_ids,  # detection-target filter (PERSON / OBJECT / BOTH)
            verbose=False,
        )
        out: list[Detection] = []
        r = results[0]
        if r.boxes is None:
            return out
        for b in r.boxes:
            cid = int(b.cls.item())
            if cid not in YOLO_CLASS_MAP:
                continue
            x1, y1, x2, y2 = [float(v) for v in b.xyxy[0].tolist()]
            conf = float(b.conf.item())
            cls = YOLO_CLASS_MAP[cid]
            head, body, shape = appearance_parts(frame_bgr, (x1, y1, x2 - x1, y2 - y1))
            out.append(Detection(x1, y1, x2 - x1, y2 - y1, cls, conf, head, body, shape))
        return _suppress_contained(out)


def _suppress_contained(dets: list[Detection]) -> list[Detection]:
    """Drop duplicate detections where one box nearly CONTAINS another.

    YOLO frequently fires twice on the same partly-occluded person (a small
    visible slice at higher confidence + a hallucinated full extent at lower
    confidence).  The extra box survives standard NMS (IoU of a slice inside
    a full box is < the NMS threshold) and, left to the tracker, spawns a
    phantom identity that steals the person's future detections — the #1
    cause of broken tracking.  Intersection-over-smaller-area >= 0.88 means
    "same object twice": keep the higher-confidence box only.
    """
    if len(dets) < 2:
        return dets
    order = sorted(range(len(dets)), key=lambda i: -dets[i].conf)
    keep: list[int] = []
    for i in order:
        di = dets[i]
        suppressed = False
        for k in keep:
            dk = dets[k]
            ix0 = max(di.x, dk.x); iy0 = max(di.y, dk.y)
            ix1 = min(di.x + di.w, dk.x + dk.w); iy1 = min(di.y + di.h, dk.y + dk.h)
            inter = max(0.0, ix1 - ix0) * max(0.0, iy1 - iy0)
            smaller = min(di.w * di.h, dk.w * dk.h)
            if smaller > 0 and inter / smaller >= 0.88:
                suppressed = True
                break
        if not suppressed:
            keep.append(i)
    return [dets[i] for i in sorted(keep)]


class BgSubDetector:
    """Background-subtraction detector (MOG2) + shape-heuristic classification.

    Used for the synthetic demo feed (stylised top-down scene, not real-world
    objects) and as an offline fallback for fixed-camera uploads when YOLO
    weights are unavailable.  Honest limitation: it detects moving blobs, it
    does not understand semantics beyond simple shape heuristics.
    """

    name = "bgsub-shape"

    def __init__(self, settings: dict):
        self.settings = settings
        self.bg = cv2.createBackgroundSubtractorMOG2(history=500, varThreshold=26, detectShadows=True)
        self.kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        self._initialized = False

    def detect(self, frame_bgr) -> list[Detection]:
        H, W = frame_bgr.shape[:2]
        fg = self.bg.apply(frame_bgr)
        _, fg = cv2.threshold(fg, 200, 255, cv2.THRESH_BINARY)   # drop shadows
        fg = cv2.morphologyEx(fg, cv2.MORPH_OPEN, self.kernel, iterations=1)
        fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, self.kernel, iterations=2)
        fg = cv2.dilate(fg, self.kernel, iterations=1)

        targets = str(self.settings.get("detect_targets", "both")).lower()
        contours, _ = cv2.findContours(fg, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        out: list[Detection] = []
        for c in contours:
            area = cv2.contourArea(c)
            if area < 140:
                continue
            x, y, w, h = cv2.boundingRect(c)
            if w > 0.62 * W and h > 0.62 * H:   # detector warming up (whole-frame blob)
                continue
            cls, conf = self._classify(w, h, area)
            # detection-target filter: PERSON keeps person blobs only,
            # OBJECT keeps vehicle / bicycle blobs only
            if targets == "person" and cls != "person":
                continue
            if targets == "object" and cls == "person":
                continue
            head, body, shape = appearance_parts(frame_bgr, (x, y, w, h))
            out.append(Detection(x, y, w, h, cls, conf, head, body, shape))
        return out

    @staticmethod
    def _classify(w: float, h: float, area: float) -> tuple[str, float]:
        """Shape heuristic -> coarse class label (demo scene)."""
        ar = w / max(h, 1.0)
        fill = area / max(w * h, 1.0)
        if h >= w * 1.2 and area >= 260:
            return "person", min(0.95, 0.55 + fill * 0.4)
        if 180 <= area <= 2600 and 0.55 <= ar <= 1.38 and fill <= 0.85:
            return "bicycle", min(0.85, 0.45 + fill * 0.3)
        if ar >= 1.38 and area >= 900:
            return "vehicle", min(0.95, 0.6 + fill * 0.35)
        if area >= 900:
            return "vehicle", 0.5
        return "person", 0.45
