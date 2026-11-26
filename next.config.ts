import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  /* socket.io handshake hits /socket.io/?EIO=4... (trailing slash) — serve it
     directly via the [[...path]] proxy route instead of 308-redirecting */
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
