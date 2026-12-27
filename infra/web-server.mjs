import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname } from "node:path";
import { assetTypes } from "./web-assets.mjs";

// Все реплики web видят общий том только для чтения. Отдельный вход
// позволяет старой реплике обслуживать и файлы, добавленные после старта.
createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  const type = assetTypes[extname(path)];
  const missing = () => res.writeHead(404, { "Cache-Control": "no-store" }).end();
  if (
    !["GET", "HEAD"].includes(req.method) ||
    !/^\/_next\/static(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)+$/.test(path) ||
    !type
  )
    return missing();

  try {
    const file = "/assets" + path;
    if ((await realpath(file)) !== file) return missing();

    const info = await stat(file);
    if (!info.isFile()) return missing();
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": info.size,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") res.end();
    else
      createReadStream(file)
        .on("error", () => res.destroy())
        .pipe(res);
  } catch {
    missing();
  }
}).listen(3002, "0.0.0.0");

await import("./apps/web/server.js");
