/** Detector engine display labels (single source of truth). */
export function detectorLabel(detector: string | null | undefined): string {
  switch (detector) {
    case "yolo11s":
      return "YOLOv11s · 960px";
    case "yolo11n":
      return "YOLOv11n";
    case "bgsub-shape":
      return "BG-SUB + shape";
    default:
      return detector ? detector.toUpperCase() : "NO FEED";
  }
}

/** Short variant for tight chips. */
export function detectorLabelShort(detector: string | null | undefined): string {
  switch (detector) {
    case "yolo11s":
      return "YOLOv11s";
    case "yolo11n":
      return "YOLOv11n";
    case "bgsub-shape":
      return "BG-SUB";
    default:
      return detector ? detector.toUpperCase() : "NO FEED";
  }
}
