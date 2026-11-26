/**
 * Shared ARGUS-X CV-engine spawn helpers (Node runtime only).
 *
 * The engine must come up in EVERY environment:
 *  - sandbox dev:    cwd=/home/z/my-project, venv python at /home/z/.venv
 *  - published (FC): cwd=/app/next-service-dist (standalone server),
 *                    packaged service at /app/argus-cv, deps in
 *                    /app/python-runtime/site-packages (already on
 *                    PYTHONPATH via start.sh)
 *
 * The old code spawned `python3` with cwd "mini-services/argus-cv" relative to
 * process.cwd() — in the standalone runtime BOTH were wrong (no mini-services
 * dir next to server.js; PATH python without fastapi) → the engine never came
 * up and the dashboard showed "CV BACKEND OFFLINE".
 */
import { connect } from "net";
import { spawn } from "child_process";
import { appendFileSync, existsSync, mkdirSync, openSync } from "fs";
import { join } from "path";

export const CV_PORT = 3030;

/** Absolute path of the argus-cv service dir, or null if not packaged. */
export function resolveCvDir(): string | null {
  const candidates = [
    process.env.ARGUS_CV_DIR,
    join(process.cwd(), "mini-services", "argus-cv"),
    "/app/argus-cv",
    join(process.cwd(), "..", "mini-services", "argus-cv"),
    join(process.cwd(), "..", "argus-cv"),
  ];
  for (const c of candidates) {
    if (c && existsSync(join(c, "argus", "main.py"))) return c;
  }
  return null;
}

/** Best python interpreter for the engine:
 *  - ARGUS_PYTHON env override
 *  - packaged standalone CPython (published runtime)
 *  - project-local venv (.venv / venv — the documented VS Code setup)
 *  - sandbox venv, then system pythons
 *  Bare "python3" as final fallback (PATH); Windows users with an activated
 *  venv have "python" instead — spawnCvEngine retries with "python". */
export function resolvePython(): string {
  const cwd = process.cwd();
  const isWin = process.platform === "win32";
  const venvBins = isWin
    ? [join(cwd, ".venv", "Scripts", "python.exe"), join(cwd, "venv", "Scripts", "python.exe")]
    : [join(cwd, ".venv", "bin", "python3"), join(cwd, "venv", "bin", "python3")];
  const candidates = [
    process.env.ARGUS_PYTHON,
    "/app/python-runtime/python/bin/python3.12",
    ...venvBins,
    "/home/z/.venv/bin/python3",
    "/usr/local/bin/python3",
    "/usr/bin/python3",
    "/usr/bin/python",
  ];
  for (const p of candidates) {
    if (p && p.includes("/") && existsSync(p)) return p;
  }
  return isWin ? "python" : "python3";   // bare fallback: whatever is on PATH
}

export function isCvAlive(): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = connect({ port: CV_PORT, host: "127.0.0.1" });
    const done = (ok: boolean) => {
      sock.destroy();
      resolve(ok);
    };
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
    setTimeout(() => done(false), 1200);
  });
}

export interface SpawnResult {
  ok: boolean;
  detail: string;
}

/** Spawn the CV engine detached; logs into logPath (created as needed). */
export function spawnCvEngine(logPath: string): SpawnResult {
  const cvDir = resolveCvDir();
  if (!cvDir) {
    return { ok: false, detail: "argus-cv service dir not found (checked ARGUS_CV_DIR, cwd, /app)" };
  }
  const python = resolvePython();
  try {
    const dir = logPath.substring(0, logPath.lastIndexOf("/")) || ".";
    try { mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
    let logFd: number;
    try {
      logFd = openSync(logPath, "a");
    } catch {
      logFd = 1;
    }
    const child = spawn(
      python,
      ["-m", "uvicorn", "argus.main:app", "--host", "0.0.0.0", "--port", String(CV_PORT)],
      {
        cwd: cvDir,
        detached: true,
        stdio: ["ignore", logFd, logFd],
        env: { ...process.env, PYTHONUNBUFFERED: "1" },
      },
    );
    child.unref();
    child.on("error", (e) => {
      try { appendFileSync(logPath, `[spawn-error] ${e.message}\n`); } catch { /* ignore */ }
      // Windows often has no "python3" on PATH — retry once with "python"
      if ((e as NodeJS.ErrnoException).code === "ENOENT" && python === "python3") {
        try {
          const retry = spawn(
            "python",
            ["-m", "uvicorn", "argus.main:app", "--host", "0.0.0.0", "--port", String(CV_PORT)],
            { cwd: cvDir, detached: true, stdio: ["ignore", logFd, logFd],
              env: { ...process.env, PYTHONUNBUFFERED: "1" } },
          );
          retry.unref();
          retry.on("error", () => { /* both attempts failed; logged */ });
        } catch { /* ignore */ }
      }
    });
    try {
      appendFileSync(logPath,
        `[spawn] python=${python} cwd=${cvDir} pid=${child.pid} at ${new Date().toISOString()}\n`);
    } catch { /* ignore */ }
    return { ok: true, detail: `spawned pid=${child.pid}` };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

const LOG_PATH = ".zscripts/argus-cv-service.log";

/** Idempotent-ish: spawn only when the port is dead. */
export async function ensureCvEngineSpawn(): Promise<SpawnResult> {
  if (await isCvAlive()) return { ok: true, detail: "already running" };
  return spawnCvEngine(LOG_PATH);
}
