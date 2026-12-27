import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The container image (frontend/Dockerfile) sets NEXT_OUTPUT=standalone: a self-contained server.js, no node_modules.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const } : {}),
  experimental: { proxyClientMaxBodySize: "52mb" },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${process.env.PHOTO_API_URL ?? "http://localhost:5005"}/api/:path*` }];
  },
};

export default nextConfig;
