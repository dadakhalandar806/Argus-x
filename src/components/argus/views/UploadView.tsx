"use client";
/** Video upload + processing console. */
import { useCallback, useRef, useState } from "react";
import {
  UploadCloud, Film, Loader2, CheckCircle2, XCircle, FileVideo, RotateCcw,
} from "lucide-react";
import { api } from "@/lib/api";
import { useDashboard } from "@/store/dashboard";
import { detectorLabelShort } from "@/lib/labels";
import { Panel, Chip } from "../common";
import { toast } from "@/hooks/use-toast";

const ACCEPT = [".mp4", ".avi", ".mov", ".mkv", ".webm"];

export function UploadView() {
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const job = useDashboard((s) => s.job);
  const videos = useDashboard((s) => s.videos);
  const setActiveVideo = useDashboard((s) => s.setActiveVideo);
  const setView = useDashboard((s) => s.setView);
  const health = useDashboard((s) => s.health);

  const activeJobs = videos.filter((v) => v.status === "queued" || v.status === "processing");
  const recent = videos.filter((v) => v.mode === "upload");

  const upload = useCallback(async (file: File) => {
    const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
    if (!ACCEPT.includes(ext)) {
      toast({ title: "Unsupported format", description: `${ext} — use MP4, AVI or MOV.`, variant: "destructive" });
      return;
    }
    setUploading(true);
    try {
      const res = await api.upload(file);
      toast({ title: "Upload accepted", description: res.message });
    } catch (e) {
      toast({ title: "Upload failed", description: e instanceof Error ? e.message : "unknown error", variant: "destructive" });
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }, []);

  const jobLive = job && job.stage !== "done" && job.stage !== "failed" && Date.now() - job.ts < 15000;

  return (
    <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 lg:grid-cols-2">
      {/* dropzone */}
      <Panel title="VIDEO UPLOAD" accent="#00D9FF" className="min-h-[300px]">
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) void upload(file);
          }}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === "Enter" && inputRef.current?.click()}
          className={`argus-grid-bg mt-1 flex h-[240px] cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed transition-all ${
            dragOver ? "border-[#00D9FF] bg-[#00D9FF0D]" : "border-[#1B2942] hover:border-[#2A4066]"
          }`}
        >
          <div className="argus-glow-cyan flex h-14 w-14 items-center justify-center rounded-xl border border-[#00D9FF44] bg-[#062028]">
            {uploading
              ? <Loader2 size={22} className="argus-spin text-[#00D9FF]" />
              : <UploadCloud size={24} className="text-[#00D9FF]" />}
          </div>
          <div className="text-center">
            <p className="font-[family-name:var(--font-display)] text-[13px] font-semibold tracking-[0.12em] text-[#EAF2FF]">
              {uploading ? "UPLOADING..." : "DROP SURVEILLANCE FOOTAGE"}
            </p>
            <p className="mt-1 text-[10.5px] text-[#5A6B85]">
              MP4 · AVI · MOV — up to 300 MB — processed frame-by-frame on the Python CV backend
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Chip color="#39FF88">YOLOv11 DETECTION</Chip>
            <Chip color="#00D9FF">KALMAN TRACKING</Chip>
            <Chip color="#B388FF">IDENTITY RECOVERY</Chip>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT.join(",")}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
        </div>

        {/* live job progress */}
        {job && (
          <div className="mt-3 rounded-md border border-[#14213A] bg-[#0B1424]/70 px-3 py-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8493A8]">
                {job.stage === "failed"
                  ? <XCircle size={12} className="text-[#FF4655]" />
                  : job.stage === "done"
                    ? <CheckCircle2 size={12} className="text-[#39FF88]" />
                    : <Loader2 size={12} className="argus-spin text-[#00D9FF]" />}
                {job.stage === "failed" ? "Processing failed" : job.stage === "done" ? "Processing complete" : `Pipeline: ${job.stage}`}
              </span>
              <span className="argus-num text-[10px] text-[#8493A8]">{Math.round(job.progress * 100)}%</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#152238]">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${job.progress * 100}%`,
                  background: job.stage === "failed" ? "#FF4655" : "linear-gradient(90deg,#00D9FF,#39FF88)",
                  boxShadow: "0 0 8px rgba(0,217,255,0.6)",
                }}
              />
            </div>
            <p className="mt-1.5 truncate text-[10px] text-[#5A6B85]">{job.message}</p>
            {job.stage === "done" && (
              <button
                onClick={() => { setActiveVideo(job.video_id); setView("live"); }}
                className="mt-2 rounded-md border border-[#39FF8850] bg-[#39FF8815] px-3 py-1.5 text-[10.5px] font-semibold text-[#39FF88] transition-colors hover:bg-[#39FF8825]"
              >
                Open processed feed in Live Monitoring
              </button>
            )}
          </div>
        )}
      </Panel>

      {/* queues + info */}
      <div className="flex flex-col gap-3">
        <Panel title="PROCESSING QUEUE" accent="#FF9F43">
          {activeJobs.length === 0 ? (
            <p className="py-4 text-center text-[11px] text-[#3D4E6E]">queue empty — backend idle</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {activeJobs.map((v) => (
                <div key={v.id} className="flex items-center gap-2.5 rounded-md border border-[#14213A] bg-[#0B1424]/70 px-2.5 py-2">
                  <Film size={14} className="shrink-0 text-[#FF9F43]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-medium text-[#EAF2FF]">{v.name}</p>
                    <p className="text-[9px] uppercase tracking-wider text-[#5A6B85]">
                      {v.status} · {v.num_frames ?? "?"} frames
                    </p>
                  </div>
                  <Loader2 size={13} className="argus-spin text-[#00D9FF]" />
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="UPLOADED FOOTAGE" accent="#39FF88">
          {recent.length === 0 ? (
            <p className="py-4 text-center text-[11px] text-[#3D4E6E]">no uploads yet</p>
          ) : (
            <div className="flex max-h-[220px] flex-col gap-1.5 overflow-y-auto argus-scroll pr-1">
              {recent.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center gap-2.5 rounded-md border border-[#14213A] bg-[#0B1424]/70 px-2.5 py-2 transition-colors hover:border-[#2A4066]"
                >
                  <button
                    disabled={v.status !== "ready"}
                    onClick={() => { setActiveVideo(v.id); setView("live"); }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left disabled:cursor-pointer"
                  >
                    <FileVideo size={14} className="shrink-0 text-[#39FF88]" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-medium text-[#EAF2FF]">{v.name}</p>
                      <p className="text-[9px] uppercase tracking-wider text-[#5A6B85]">
                        {v.status === "ready"
                          ? `${v.totals?.total_objects ?? "?"} objects · ${(v.duration ?? 0).toFixed(0)}s · ${detectorLabelShort(v.detector)}`
                          : v.status}
                      </p>
                    </div>
                    {v.status === "ready" && <Chip color="#39FF88">OPEN</Chip>}
                  </button>
                  <button
                    title="Re-run detection + tracking with the current engine settings"
                    aria-label={`Reprocess ${v.name}`}
                    disabled={v.status === "queued" || v.status === "processing"}
                    onClick={async () => {
                      try {
                        const res = await api.reprocessVideo(v.id);
                        toast({ title: "Re-processing queued", description: res.message });
                      } catch (e) {
                        toast({ title: "Reprocess failed", description: e instanceof Error ? e.message : "", variant: "destructive" });
                      }
                    }}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#1B2942] text-[#8493A8] transition-colors hover:border-[#00D9FF55] hover:text-[#00D9FF] disabled:pointer-events-none disabled:opacity-40"
                  >
                    <RotateCcw size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="HOW PROCESSING WORKS" accent="#B388FF">
          <ol className="list-decimal space-y-1.5 pl-4 text-[10.5px] leading-relaxed text-[#8493A8]">
            <li>Upload is stored on the Python CV service and transcoded to browser-playable H.264.</li>
            <li>Frames are decoded with OpenCV; every Nth frame runs <span className="text-[#00D9FF]">{health?.yolo ? `YOLOv11 detection (${detectorLabelShort(health?.detector)})` : "background-subtraction"}</span> at up to 960px inference size.</li>
            <li>Missed detections are bridged by Kalman prediction — a dropped frame no longer breaks a person's identity.</li>
            <li>Detections are associated to tracks with IoU + appearance + Kalman-motion cost (Hungarian assignment); tracked boxes are motion-interpolated to the full video frame rate.</li>
            <li>Vanished objects stay in an identity-memory bank and are re-locked by a clothing-proof head signature + multi-cue match — or assigned a new ID when confidence is too low.</li>
            <li>Zones, loitering, speeding, crossings, identity memory and all dashboard analytics are computed from those real tracks.</li>
          </ol>
        </Panel>
      </div>
    </div>
  );
}
