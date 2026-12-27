import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  // Engine.IO ожидает завершающий / при WebSocket Upgrade.
  skipTrailingSlashRedirect: process.env.NODE_ENV === "development",
  async rewrites() {
    if (process.env.NODE_ENV !== "development") return [];

    const port = process.env.API_PORT ?? "3001";
    if (!/^\d{1,5}$/.test(port)) throw new Error("Invalid API_PORT");

    return ["/api/v1/:path*", "/socket.io/"].map((source) => ({
      source,
      destination: `http://127.0.0.1:${port}${source}`,
    }));
  },
};

export default nextConfig;
