/**
 * Node-side CV engine bootstrap (imported only from instrumentation.register
 * when NEXT_RUNTIME === 'nodejs').
 *
 * The ARGUS-X dashboard depends on the Python CV service (FastAPI + OpenCV +
 * socket.io) on port 3030. In this sandbox only system-managed processes
 * survive between sessions, so the engine is bootstrapped as a detached child
 * of the long-lived Next.js server process, with a periodic liveness check
 * that respawns it if it ever dies. Directory / interpreter resolution lives
 * in src/lib/cvSpawn.ts and works in both the sandbox and the published
 * standalone runtime (/app/next-service-dist + /app/argus-cv).
 */
import { ensureCvEngineSpawn } from "@/lib/cvSpawn";

export async function ensureCvEngine() {
  try {
    await ensureCvEngineSpawn();
  } catch (e) {
    console.warn("[instrumentation] argus-cv bootstrap check failed:", e);
  }
}
