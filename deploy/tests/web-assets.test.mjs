import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { publishAssets } from "../../infra/web-assets.mjs";

test("KUBE-03: повтор публикации статики, конфликт пути и отказ от символьной ссылки", (t) => {
  const root = mkdtempSync(join(tmpdir(), "tf-assets-"));

  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "build");
  const volume = join(root, "volume");
  const file = join(source, "chunks", "a.js");
  const published = join(volume, "_next/static/chunks/a.js");

  mkdirSync(join(source, "chunks"), { recursive: true });
  mkdirSync(volume);
  writeFileSync(file, "first");
  assert.equal(publishAssets(source, volume), 1);
  writeFileSync(join(source, "chunks", "b.js"), "second");
  assert.equal(publishAssets(source, volume), 2);
  assert.equal(publishAssets(source, volume), 2);
  writeFileSync(file, "changed");
  assert.throws(() => publishAssets(source, volume), /Конфликт/);
  assert.equal(readFileSync(published, "utf8"), "first");
  writeFileSync(file, "first");
  symlinkSync(file, join(source, "chunks", "link.js"));
  assert.throws(() => publishAssets(source, volume), /Недопустимый/);
});
