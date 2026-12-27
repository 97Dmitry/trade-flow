import assert from "node:assert/strict";
import test from "node:test";
import { rollback } from "../scripts/release.mjs";
import { archiveConfig, checkNodeImages } from "../scripts/images.mjs";

test("KUBE-08: CRI подтверждает конфигурацию из архива, подмена тега запрещена", () => {
  const tag = "tf-0123456789abcdef-123456abcdef";
  const index = "sha256:" + "a".repeat(64);
  const config = "b".repeat(64);
  const roles = ["api", "worker", "cli", "web"];
  const release = { tag, images: {}, configs: {} };
  const images = roles.map((role) => {
    const ref = `tradeflow-${role}:${tag}`;
    const record = { RepoTags: [ref], Config: `blobs/sha256/${config}` };

    release.images[role] = index;
    release.configs[role] = archiveConfig(ref, [record]);
    assert.equal(release.configs[role], "sha256:" + config);
    assert.throws(() => archiveConfig(ref, [record, record]));
    assert.throws(() => archiveConfig(ref, [{ ...record, RepoTags: ["foreign"] }]));
    assert.throws(() => archiveConfig(ref, [{ ...record, Config: "blobs/sha256/short" }]));

    return { repoTags: ["docker.io/library/" + ref], id: "sha256:" + config };
  });

  checkNodeImages("core", release, images);
  assert.throws(() => checkNodeImages("core", release, images.slice(1)), /api/);
  images[0].id = index;
  assert.throws(() => checkNodeImages("core", release, images), /api/);
  delete release.configs.api;
  assert.throws(() => checkNodeImages("core", release, images), /api/);
});

function fixture() {
  const id = "a".repeat(16);
  const release = { tag: `tf-${id}-aaaaaaaaaaaa`, revision: 3 };
  const previous = { tag: `tf-${id}-bbbbbbbbbbbb`, revision: 1 };
  let changes = 0;
  const s = { mode: "helm", profile: "full", id, release, previous };

  return {
    s,
    guard() {},
    persist() {},
    helm([cmd, ...args]) {
      if (cmd === "history") return JSON.stringify([{ status: "deployed", revision: 3 }]);
      if (cmd === "get")
        return JSON.stringify({
          tag: args.includes("1") ? previous.tag : release.tag,
          mode: "helm",
          profile: s.profile,
        });
      if (cmd === "rollback") changes++;
      throw Error("unexpected write");
    },
    get() {
      throw Error("нет подтверждения образов");
    },
    changes: () => changes,
  };
}

test("KUBE-08: без подтверждения образов откат не меняет кластер и пару выпусков", async () => {
  const c = fixture();
  const before = structuredClone(c.s);

  await assert.rejects(rollback(c), /нет подтверждения образов/);
  assert.equal(c.changes(), 0);
  assert.deepEqual(c.s, before);
});
