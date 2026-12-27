import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const digest = (data) => createHash("sha256").update(data).digest("hex");
export const assetTypes = {
  ".js": "application/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

function directory(path) {
  try {
    mkdirSync(path);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }

  assert(lstatSync(path).isDirectory(), "Недопустимый каталог статики");

  return path;
}

// Временный файл вне публичного пути. link не заменяет файл другого
// выпуска, даже если его успели опубликовать между чтением и записью.
function publishFile(data, target, volume) {
  const tmp = join(volume, ".stage-" + randomUUID());

  try {
    writeFileSync(tmp, data, { flag: "wx", mode: 0o644 });

    try {
      linkSync(tmp, target);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }

    assert(lstatSync(target).isFile(), "Недопустимый путь статики");
    assert.equal(digest(readFileSync(target)), digest(data), `Конфликт статики: ${target}`);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function publishAssets(source, volume) {
  assert(lstatSync(source).isDirectory() && lstatSync(volume).isDirectory());
  let count = 0;

  function visit(from, to) {
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      const { name } = entry;

      assert(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(name), "Недопустимый путь статики");
      const target = join(to, name);

      if (entry.isDirectory()) visit(join(from, name), directory(target));
      else {
        assert(
          entry.isFile() && Object.keys(assetTypes).some((ext) => name.endsWith(ext)),
          "Недопустимый ресурс",
        );
        publishFile(readFileSync(join(from, name)), target, volume);
        count++;
      }
    }
  }

  visit(source, directory(join(directory(join(volume, "_next")), "static")));
  assert(count, "Нет файлов в сборке web");

  return count;
}

if (import.meta.main) {
  const count = publishAssets("/app/apps/web/.next/static", "/assets");

  console.log(JSON.stringify({ count }));
}
