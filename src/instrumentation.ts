/**
 * Next.js instrumentation hook — runs once when the server process boots.
 * All Node.js logic lives in instrumentation-node.ts, imported ONLY when the
 * runtime is Node.js (keeps the Edge-runtime build clean).
 */

let monitored = false;

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || monitored) return;
  monitored = true;
  const { ensureCvEngine } = await import("./instrumentation-node");
  void ensureCvEngine();
  setInterval(ensureCvEngine, 15000);
}
