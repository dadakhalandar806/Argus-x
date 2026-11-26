/**
 * Cross-platform production server launcher: runs the standalone build with
 * NODE_ENV=production (no shell needed — `NODE_ENV=production node ...` fails
 * on Windows cmd). Usage: npm run start
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const server = resolve(process.cwd(), ".next", "standalone", "server.js");
if (!existsSync(server)) {
  console.error("[start] .next/standalone/server.js missing — run `npm run build` first.");
  process.exit(1);
}

const child = spawn(process.execPath, [server], {
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "production" },
});
child.on("exit", (code) => process.exit(code ?? 0));
