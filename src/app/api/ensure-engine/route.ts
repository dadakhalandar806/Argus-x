/**
 * Ensures the ARGUS-X Python CV engine (port 3030) is running.
 *
 * The dashboard's useBackend hook calls this on mount when the health check
 * fails. Spawning goes through src/lib/cvSpawn.ts, which resolves the service
 * dir + python interpreter for both the sandbox and the published standalone
 * runtime (the old fixed cwd/python broke in production → "CV BACKEND
 * OFFLINE" forever). Idempotent: a liveness check on the port prevents
 * double-spawning.
 */
import { ensureCvEngineSpawn, isCvAlive } from "@/lib/cvSpawn";

export const dynamic = "force-dynamic";

const g = globalThis as typeof globalThis & { __argusCvEnsuring?: boolean };

export async function GET() {
  try {
    if (await isCvAlive()) {
      return Response.json({ ok: true, running: true });
    }
    let result = { ok: false, detail: "skipped" };
    if (!g.__argusCvEnsuring) {
      g.__argusCvEnsuring = true;
      result = ensureCvEngineSpawn();
      // the engine needs a few seconds to bind the port
      await new Promise((r) => setTimeout(r, 1500));
      g.__argusCvEnsuring = false;
    }
    const running = await isCvAlive();
    return Response.json({ ok: true, running, spawned: true, spawn: result });
  } catch (e) {
    return Response.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
