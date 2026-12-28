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

    const routes = ["/api/v1/:path*", "/socket.io/"].map((source) => ({
      source,
      destination: `http://127.0.0.1:${port}${source}`,
    }));

    if (process.env.DEVTOOLS_ENABLED === "true") {
      const tools = process.env.DEVTOOLS_PORT;
      if (!tools || !/^\d{1,5}$/.test(tools)) throw new Error("Invalid DEVTOOLS_PORT");

      const source = "/socket.io/devtools/";

      routes.push({ source, destination: `http://127.0.0.1:${tools}${source}` });
    }

    return routes;
  },
};

export default nextConfig;
