/**
 * Post-build helper: copies Next.js static assets into the standalone output.
 * Cross-platform replacement for `cp -r .next/static .next/standalone/.next/`
 * + `cp -r public .next/standalone/` (which fail on Windows cmd).
 */
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const standalone = join(root, ".next", "standalone");

if (!existsSync(standalone)) {
  console.warn("[copy-standalone] .next/standalone missing — nothing to copy.");
  process.exit(0);
}

cpSync(join(root, ".next", "static"), join(standalone, ".next", "static"), { recursive: true });
if (existsSync(join(root, "public"))) {
  cpSync(join(root, "public"), join(standalone, "public"), { recursive: true });
}
console.log("[copy-standalone] static + public copied into .next/standalone");
