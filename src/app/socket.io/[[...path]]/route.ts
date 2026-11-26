/**
 * Internal proxy: forwards /socket.io/* from the Next.js origin to the
 * ARGUS-X Python CV service on port 3030. The frontend normally connects
 * through the Caddy gateway (XTransformPort), but when the preview gateway
 * does not translate that param, socket.io falls back to this same-origin
 * route — polling transport works through it; websocket upgrade attempts
 * fail silently and engine.io stays on polling (graceful degradation).
 */
import type { NextRequest } from "next/server";

const TARGET = "http://127.0.0.1:3030";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const HOP_BY_HOP = new Set(["host", "connection", "content-length", "transfer-encoding", "keep-alive", "expect", "upgrade"]);

async function proxy(req: NextRequest, ctx: { params: Promise<{ path?: string[] }> }) {
  const { path } = await ctx.params;
  const segments = path ?? [];
  const incoming = new URL(req.url);
  const target = `${TARGET}/socket.io/${segments.map(encodeURIComponent).join("/")}${incoming.search}`;

  const headers = new Headers();
  req.headers.forEach((v, k) => {
    if (!HOP_BY_HOP.has(k.toLowerCase())) headers.set(k, v);
  });

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  try {
    // socket.io polling payloads are capped by maxPayload (1MB) — buffer them
    // fully instead of streaming: streaming request bodies through the Next
    // dev route handler drops engine.io connect frames (POST body arrives
    // empty), which silently breaks the namespace handshake
    const body = hasBody ? await req.arrayBuffer() : undefined;
    const res = await fetch(target, {
      method: req.method,
      headers,
      body: body && body.byteLength > 0 ? body : undefined,
    });
    const out = new Headers();
    for (const h of ["content-type", "content-length", "cache-control"]) {
      const v = res.headers.get(h);
      if (v) out.set(h, v);
    }
    out.set("access-control-allow-origin", "*");
    return new Response(res.body, { status: res.status, headers: out });
  } catch (e) {
    return Response.json(
      { error: "ARGUS-X CV service unreachable", detail: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}

export const GET = proxy;
export const POST = proxy;
export const OPTIONS = proxy;
