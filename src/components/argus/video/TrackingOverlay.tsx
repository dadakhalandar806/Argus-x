"use client";
/**
 * Canvas overlay that draws real tracking results on top of the <video>.
 * Rendered in a rAF loop reading the store directly (no React re-renders).
 *
 * Label placement is COLLISION-AWARE: chips never overlap each other or run
 * off-screen — a global occupied-rect registry is maintained every frame and
 * colliding chips shift down / flip below their box.
 */
import { useEffect, useRef } from "react";
import { useDashboard, frameAt, scopedDataset } from "@/store/dashboard";
import type { Dataset, FrameObject, TrackSummary } from "@/lib/types";

const CLASS_FALLBACK: Record<string, string> = {
  person: "#39FF88",
  vehicle: "#FF4655",
  bicycle: "#00D9FF",
  object: "#B388FF",
};

const RECOVERY_WINDOW = 3.0;   // seconds a restored identity glows

function trackMap(dataset: Dataset): Map<number, TrackSummary> {
  const m = new Map<number, TrackSummary>();
  for (const t of dataset.tracks) m.set(t.id, t);
  return m;
}

interface PlacedRect { x: number; y: number; w: number; h: number; }

function intersects(a: PlacedRect, b: PlacedRect): boolean {
  return (
    a.x < b.x + b.w && a.x + a.w > b.x &&
    a.y < b.y + b.h && a.y + a.h > b.y
  );
}

export function TrackingOverlay({ videoElRef }: {
  videoElRef: React.RefObject<HTMLVideoElement | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let raf = 0;
    let lastF = -1;
    let trailCache: { color: string; pts: [number, number][] }[] = [];

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      const video = videoElRef.current;
      if (!canvas || !video) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = Math.round(rect.width);
      const H = Math.round(rect.height);
      if (W === 0 || H === 0) return;
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const st = useDashboard.getState();
      // dataset scoped to the active detection target (PERSON / OBJECT / BOTH)
      const ds = scopedDataset(st.dataset, st.detectMode);
      if (!ds || !video.videoWidth) return;

      const t = video.currentTime;
      const frame = frameAt(ds, t);
      if (!frame) return;

      const sx = W / ds.video.width;
      const sy = H / ds.video.height;
      const objects = frame.objects;
      const tmap = trackMap(ds);

      // rebuild trail cache only when the analysed frame changes
      if (frame.f !== lastF) {
        lastF = frame.f;
        trailCache = buildTrails(ds, frame.f, st.overlay.trails ? 45 : 0);
      }

      // ---------------- zones ----------------
      if (st.overlay.zones) {
        for (const z of ds.zones) {
          const zx = z.x * W, zy = z.y * H, zw = z.w * W, zh = z.h * H;
          ctx.save();
          ctx.strokeStyle = z.color + "AA";
          ctx.setLineDash([7, 5]);
          ctx.lineWidth = 1.4;
          ctx.strokeRect(zx, zy, zw, zh);
          ctx.setLineDash([]);
          ctx.fillStyle = z.color + "14";
          ctx.fillRect(zx, zy, zw, zh);
          ctx.font = "600 10px 'Space Grotesk', sans-serif";
          ctx.fillStyle = z.color;
          ctx.textAlign = "left";
          ctx.fillText(z.name, zx + 6, zy + 15);
          ctx.restore();
        }
      }

      // ---------------- trails ----------------
      if (st.overlay.trails) {
        ctx.save();
        for (const trail of trailCache) {
          if (trail.pts.length < 2) continue;
          const n = trail.pts.length;
          for (let i = 1; i < n; i++) {
            const a = trail.pts[i - 1];
            const b = trail.pts[i];
            ctx.globalAlpha = 0.12 + 0.6 * (i / n);
            ctx.strokeStyle = trail.color;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(a[0] * sx, a[1] * sy);
            ctx.lineTo(b[0] * sx, b[1] * sy);
            ctx.stroke();
          }
          // head dot of the trail
          const head = trail.pts[n - 1];
          ctx.globalAlpha = 0.9;
          ctx.fillStyle = trail.color;
          ctx.beginPath();
          ctx.arc(head[0] * sx, head[1] * sy, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // ---------------- occupied registry (label collision avoidance) ------
      const placed: PlacedRect[] = [];
      const chipH = 17;
      const reserve = (x: number, y: number, w: number, h: number) => {
        placed.push({ x, y, w, h });
      };

      // ---------------- boxes + labels ----------------
      const ppm = ds.settings_snapshot.pixels_per_meter ?? 30;
      // draw taller boxes first so they claim their preferred label slot
      const ordered = [...objects].sort((a, b) => b.box[3] - a.box[3]);

      for (const o of ordered) {
        const [bx, by, bw, bh] = o.box;
        const x = bx * sx, y = by * sy, w = bw * sx, h = bh * sy;
        const track = tmap.get(o.id);
        const color = track?.color ?? CLASS_FALLBACK[o.cls] ?? "#39FF88";
        const selected = st.selectedTrackId === o.id;
        const hovered = st.hoveredTrackId === o.id;
        const pending = !!o.pending;
        const recentlyRecovered =
          o.rec_t != null && t - o.rec_t >= 0 && t - o.rec_t <= RECOVERY_WINDOW;
        const pulse = recentlyRecovered
          ? 0.5 + 0.5 * Math.sin(t * Math.PI * 4)
          : 0;
        ctx.save();

        // restored-identity halo (pulses for a few seconds after a re-lock)
        if (recentlyRecovered) {
          ctx.strokeStyle = "#00D9FF";
          ctx.setLineDash([5, 4]);
          ctx.globalAlpha = 0.35 + 0.55 * pulse;
          ctx.lineWidth = 1.6;
          ctx.strokeRect(x - 5, y - 5, w + 10, h + 10);
          ctx.strokeRect(x - 9, y - 9, w + 18, h + 18);
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }

        // pending identity lock: marching-ants cyan border while the engine
        // matches the detection against the memory bank
        if (pending) {
          ctx.strokeStyle = "#00D9FF";
          ctx.setLineDash([6, 4]);
          ctx.lineDashOffset = -(t * 40) % 10;   // marching ants
          ctx.globalAlpha = 0.75 + 0.25 * Math.sin(t * Math.PI * 6);
          ctx.lineWidth = 1.8;
          ctx.strokeRect(x - 3, y - 3, w + 6, h + 6);
          ctx.setLineDash([]);
          ctx.lineDashOffset = 0;
          ctx.globalAlpha = 1;
        }

        // main box
        ctx.strokeStyle = color;
        ctx.lineWidth = selected ? 2.6 : hovered ? 2.2 : 1.8;
        ctx.globalAlpha = selected ? 1 : 0.92;
        if (selected || hovered || recentlyRecovered || pending) {
          ctx.shadowColor = recentlyRecovered || pending ? "#00D9FF" : color;
          ctx.shadowBlur = recentlyRecovered || pending ? 16 : 12;
        }
        roundRect(ctx, x, y, w, h, 3);
        ctx.stroke();
        ctx.shadowBlur = 0;

        // corner accents
        ctx.globalAlpha = 1;
        ctx.lineWidth = 2.4;
        drawCorners(ctx, x, y, w, h, 8, pending ? "#00D9FF" : color);

        // selected-target rotating lock reticle (sci-fi targeting arcs)
        if (selected) {
          const rcx = x + w / 2, rcy = y + h / 2;
          const rad = Math.max(w, h) / 2 + 12;
          ctx.save();
          ctx.translate(rcx, rcy);
          ctx.rotate(t * Math.PI * 1.4);
          ctx.strokeStyle = "#00D9FF";
          ctx.globalAlpha = 0.9;
          ctx.lineWidth = 1.6;
          for (const a0 of [0, Math.PI]) {
            ctx.beginPath();
            ctx.arc(0, 0, rad, a0, a0 + Math.PI * 0.62);
            ctx.stroke();
          }
          // tick marks
          ctx.rotate(-t * Math.PI * 2.2);
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = 1;
          for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * (rad + 4), Math.sin(a) * (rad + 4));
            ctx.lineTo(Math.cos(a) * (rad + 9), Math.sin(a) * (rad + 9));
            ctx.stroke();
          }
          ctx.restore();
        }

        // center point + motion vector
        const cx = x + w / 2, cy = y + h / 2;
        if (st.overlay.centers) {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(cx, cy, 2.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 0.35;
          ctx.beginPath();
          ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        // speed/direction vector arrow (from the tracker's Kalman velocity)
        if (o.vel && (Math.abs(o.vel[0]) > 6 || Math.abs(o.vel[1]) > 6)) {
          const mag = Math.hypot(o.vel[0], o.vel[1]);
          const scale = Math.min(26, 10 + mag * 0.10);
          const ux = o.vel[0] / mag, uy = o.vel[1] / mag;
          const x2 = cx + ux * scale, y2 = cy + uy * scale;
          ctx.save();
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.85;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cx + ux * 7, cy + uy * 7);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          // arrowhead
          const ax = x2 - ux * 5, ay = y2 - uy * 5;
          const px = -uy, py = ux;
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(ax + px * 3, ay + py * 3);
          ctx.lineTo(ax - px * 3, ay - py * 3);
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.fill();
          ctx.restore();
        }

        // ---------------- label chip (collision-aware) ----------------
        if (st.overlay.labels) {
          ctx.font = "600 10px 'Space Grotesk', sans-serif";
          const idStr = String(o.id).padStart(2, "0");
          const label = `${o.cls.toUpperCase()} ID: ${idStr}`;
          const tw = ctx.measureText(label).width;
          const speedStr = st.overlay.speeds && !pending ? `  ${(o.speed / ppm).toFixed(1)}m/s` : "";
          const sw = speedStr ? ctx.measureText(speedStr).width : 0;
          const badgeW = recentlyRecovered ? 34 : pending ? 30 : 0;
          const fullW = Math.min(W - 6, tw + sw + badgeW + 14);
          const chipX = Math.min(Math.max(x, 2), W - fullW - 2);

          // candidate slots: above the box, below it, then slide down until free
          const candidates: number[] = [y - chipH - 4, y + h + 4];
          let chipY = candidates[0];
          let slot: PlacedRect = { x: chipX, y: chipY, w: fullW, h: chipH };
          const fits = (r: PlacedRect) =>
            r.y >= 1 && r.y + r.h <= H - 1 && !placed.some((p) => intersects(r, p));
          if (!fits(slot)) {
            slot = { x: chipX, y: candidates[1], w: fullW, h: chipH };
            chipY = candidates[1];
          }
          let guard = 0;
          while (!fits(slot) && guard++ < H / chipH) {
            chipY += chipH + 3;
            slot = { x: chipX, y: chipY, w: fullW, h: chipH };
          }
          chipY = Math.max(1, Math.min(chipY, H - chipH - 1));
          reserve(chipX, chipY, fullW, chipH);

          ctx.fillStyle = recentlyRecovered || pending ? "rgba(0, 32, 46, 0.92)" : "rgba(5, 10, 20, 0.88)";
          ctx.strokeStyle = (recentlyRecovered || pending ? "#00D9FF" : color) + "CC";
          ctx.lineWidth = pending ? 1.2 : 1;
          if (pending) {
            ctx.setLineDash([4, 3]);
            ctx.lineDashOffset = -(t * 30) % 7;
          }
          roundRect(ctx, chipX, chipY, fullW, chipH, 3);
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.lineDashOffset = 0;
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillStyle = pending ? "#7BE9FF" : color;
          ctx.fillText(label, chipX + 6, chipY + chipH / 2 + 0.5);
          let tx = chipX + 6 + tw;
          if (speedStr) {
            ctx.fillStyle = "#8493A8";
            ctx.fillText(speedStr, tx, chipY + chipH / 2 + 0.5);
            tx += sw;
          }
          if (recentlyRecovered) {
            ctx.fillStyle = o.shift ? "#FF9F43" : "#00D9FF";
            ctx.font = "700 8px 'Space Grotesk', sans-serif";
            ctx.fillText(o.shift ? "RE-ID +" : "RE-ID", tx + 6, chipY + chipH / 2 + 0.5);
          } else if (pending) {
            ctx.fillStyle = "#00D9FF";
            ctx.font = "700 8px 'Space Grotesk', sans-serif";
            const dots = ".".repeat(1 + (Math.floor(t * 3) % 3));
            ctx.fillText(`LOCK${dots}`, tx + 6, chipY + chipH / 2 + 0.5);
          }
          ctx.textBaseline = "alphabetic";
        }
        ctx.restore();
      }

      // ---------------- IDENTITY RESTORED banner ----------------
      const latestRestore = objects.find(
        (o) => o.rec_t != null && t - o.rec_t >= 0 && t - o.rec_t <= 1.6,
      );
      if (latestRestore) {
        const track = tmap.get(latestRestore.id);
        const text = latestRestore.shift
          ? `IDENTITY RESTORED  ·  #${String(latestRestore.id).padStart(2, "0")}  ·  SAME FACE, NEW CLOTHES`
          : `IDENTITY RESTORED  ·  #${String(latestRestore.id).padStart(2, "0")}`;
        ctx.save();
        ctx.font = "700 11px 'Space Grotesk', sans-serif";
        const tw = ctx.measureText(text).width;
        const bw = tw + 22;
        const bx = (W - bw) / 2;
        const alpha = Math.min(1, 1.6 - (t - (latestRestore.rec_t ?? t)));
        ctx.globalAlpha = Math.max(0.15, alpha);
        ctx.fillStyle = "rgba(0, 24, 38, 0.92)";
        ctx.strokeStyle = "#00D9FF";
        ctx.lineWidth = 1.2;
        roundRect(ctx, bx, 12, bw, 26, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#7BE9FF";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(text, bx + 11, 25.5);
        ctx.restore();
      }
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [videoElRef]);

  const onClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const video = videoElRef.current;
    const st = useDashboard.getState();
    if (!canvas || !video || !st.dataset) return;
    const rect = canvas.getBoundingClientRect();
    const sx = st.dataset.video.width / rect.width;
    const sy = st.dataset.video.height / rect.height;
    const px = (e.clientX - rect.left) * sx;
    const py = (e.clientY - rect.top) * sy;
    const frame = frameAt(st.dataset, video.currentTime);
    if (!frame) return;
    const hit = frame.objects.find((o) => {
      const [bx, by, bw, bh] = o.box;
      return px >= bx - 4 && px <= bx + bw + 4 && py >= by - 4 && py <= by + bh + 4;
    });
    st.selectTrack(hit ? hit.id : null);
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={onClick}
      className="absolute inset-0 h-full w-full cursor-crosshair"
      aria-label="Tracking overlay"
    />
  );
}

function buildTrails(ds: Dataset, currentF: number, maxLen: number) {
  if (maxLen <= 0) return [];
  const stride = ds.video.stride || 1;
  const win = maxLen * stride;
  const fromF = Math.max(0, currentF - win);
  const colorOf = new Map<number, string>();
  for (const tr of ds.tracks) colorOf.set(tr.id, tr.color);
  const perId = new Map<number, { color: string; pts: [number, number][] }>();
  for (const fr of ds.frames) {
    if (fr.f < fromF || fr.f > currentF) continue;
    for (const o of fr.objects) {
      let entry = perId.get(o.id);
      if (!entry) {
        entry = { color: colorOf.get(o.id) ?? CLASS_FALLBACK[o.cls] ?? "#39FF88", pts: [] };
        perId.set(o.id, entry);
      }
      const [bx, by, bw, bh] = o.box;
      entry.pts.push([bx + bw / 2, by + bh / 2]);
    }
  }
  return [...perId.values()].filter((e) => e.pts.length > 1);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawCorners(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, len: number, color: string) {
  const l = Math.min(len, w / 2, h / 2);
  ctx.strokeStyle = color;
  ctx.beginPath();
  // TL
  ctx.moveTo(x, y + l); ctx.lineTo(x, y); ctx.lineTo(x + l, y);
  // TR
  ctx.moveTo(x + w - l, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + l);
  // BR
  ctx.moveTo(x + w, y + h - l); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - l, y + h);
  // BL
  ctx.moveTo(x + l, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - l);
  ctx.stroke();
}
