/** REST client for the ARGUS-X Python CV service.
 *
 *  REST calls go through the Next.js /api proxy (same-origin, works everywhere);
 *  socket.io connects via the Caddy gateway with XTransformPort (see socket.ts). */
import type { ArgusSettings, BackendHealth, Dataset, JobUpdate, VideoListItem } from "./types";

export const CV_PORT = 3030;

async function jsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const body = await res.json();
      msg = body.error || body.detail || msg;
    } catch { /* ignore */ }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () =>
    fetch(`/api/health`, { cache: "no-store" }).then((r) => jsonOrThrow<BackendHealth>(r)),

  listVideos: () =>
    fetch(`/api/videos`, { cache: "no-store" }).then((r) => jsonOrThrow<VideoListItem[]>(r)),

  dataset: (videoId: string) =>
    fetch(`/api/videos/${videoId}/dataset`, { cache: "no-store" })
      .then((r) => jsonOrThrow<Dataset>(r)),

  mediaUrl: (videoId: string) => `/api/videos/${videoId}/media`,

  upload: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return fetch(`/api/videos/upload`, { method: "POST", body: form }).then((r) =>
      jsonOrThrow<{ video_id: string; job_id: string; message: string }>(r));
  },

  deleteVideo: (videoId: string) =>
    fetch(`/api/videos/${videoId}`, { method: "DELETE" }).then((r) => jsonOrThrow<{ ok: boolean }>(r)),

  reprocessVideo: (videoId: string) =>
    fetch(`/api/videos/${videoId}/reprocess`, { method: "POST" }).then((r) =>
      jsonOrThrow<{ ok: boolean; job_id: string; message: string }>(r)),

  settings: () => fetch(`/api/settings`).then((r) => jsonOrThrow<ArgusSettings>(r)),

  saveSettings: (patch: Partial<ArgusSettings>) =>
    fetch(`/api/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).then((r) => jsonOrThrow<ArgusSettings>(r)),

  saveZones: (videoId: string, zones: unknown) =>
    fetch(`/api/videos/${videoId}/zones`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(zones),
    }).then((r) => jsonOrThrow<{ ok: boolean }>(r)),

  regenerateDemo: () =>
    fetch(`/api/demo/regenerate`, { method: "POST" }).then((r) => jsonOrThrow<{ ok: boolean }>(r)),
};

export function formatTimecode(t: number, fps = 25): string {
  const clamped = Math.max(0, t);
  const mm = Math.floor(clamped / 60);
  const ss = Math.floor(clamped % 60);
  const ff = Math.floor((clamped % 1) * fps);
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}:${String(ff).padStart(2, "0")}`;
}

export function formatShortTime(t: number): string {
  const clamped = Math.max(0, t);
  const mm = Math.floor(clamped / 60);
  const ss = Math.floor(clamped % 60);
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

export function classLabel(cls: string): string {
  switch (cls) {
    case "person": return "PERSON";
    case "vehicle": return "VEHICLE";
    case "bicycle": return "BICYCLE";
    default: return cls.toUpperCase();
  }
}
