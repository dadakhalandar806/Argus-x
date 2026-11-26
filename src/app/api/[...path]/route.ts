/**
 * Internal proxy: forwards /api/* from the Next.js origin to the ARGUS-X
 * Python CV service on port 3030. Keeps the frontend origin-agnostic
 * (works both through the Caddy gateway and against the dev server).
 * Streams request bodies (supports large video uploads).
 */
import type { NextRequest } from "next/server";

const TARGET = "http://127.0.0.1:3030";

// proxy must never be statically optimized/cached — responses are live CV data
export const dynamic = "force-dynamic";
export const revalidate = 0;

const HOP_BY_HOP = new Set(["host", "connection", "content-length", "transfer-encoding", "keep-alive", "expect", "upgrade"]);

async function proxy(req: NextRequest, ctx: { params: Promise<{ path?: string[] }> }) {
  const { path } = await ctx.params;
  const segments = path ?? [];
  const incoming = new URL(req.url);
  const target = `${TARGET}/api/${segments.map(encodeURIComponent).join("/")}${incoming.search}`;

  const headers = new Headers();
  req.headers.forEach((v, k) => {
    if (!HOP_BY_HOP.has(k.toLowerCase())) headers.set(k, v);
  });

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  try {
    // stream the body through (duplex half) — handles multi-hundred-MB uploads
    const res = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      // @ts-expect-error undici duplex option is not in the standard types
      duplex: hasBody ? "half" : undefined,
    });
    const out = new Headers();
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges",
      "cache-control", "etag", "last-modified"]) {
      const v = res.headers.get(h);
      if (v) out.set(h, v);
    }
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
export const PUT = proxy;
export const DELETE = proxy;
export const HEAD = proxy;
