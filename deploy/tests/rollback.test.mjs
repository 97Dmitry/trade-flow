import assert from "node:assert/strict";
import test from "node:test";
import { revision, rollback, status } from "../scripts/release.mjs";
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

test("KUBE-08: статус Helm сохраняет диагностику без принятия незавершённой ревизии", async () => {
  const c = fixture();
  const id = "c".repeat(24);
  const target = c.s.previous;

  c.get = () => ({ items: [] });
  c.persist = () => assert.fail("Запись во время диагностики");
  c.s.transition = { id, action: "rollback", source: c.s.release, target };
  const before = structuredClone(c.s);
  const config = { mode: "helm", profile: "full", tag: target.tag, secret: "DO_NOT_PRINT" };
  let history,
    values = JSON.stringify(config),
    listed;

  const read = (s) => {
    if (s === undefined) throw Error("DO_NOT_PRINT");

    return s;
  };

  c.helm = ([cmd, ...args], opts) => {
    assert(opts?.quiet);
    if (cmd === "history") return read(history);
    if (cmd === "list") return read(listed);
    assert.equal(cmd, "get");
    assert(args.includes("4"));

    return read(values);
  };

  for (const state of [
    "deployed",
    "pending-install",
    "pending-upgrade",
    "pending-rollback",
    "failed",
    "superseded",
  ]) {
    history = JSON.stringify([{ revision: 4, status: state, description: "DO_NOT_PRINT" }]);
    const current = status(c);

    assert.deepEqual(current.accepted, before.release);
    assert.deepEqual(current.helm, { revision: 4, status: state, tag: target.tag });
    assert.equal(current.recovery.action, "rollback");
    assert.equal(current.recovery.id, id);
    assert.equal(current.recovery.target, target.tag);
    assert.deepEqual(status(c), current);
    assert(!JSON.stringify(current).includes("DO_NOT_PRINT"));

    if (state === "deployed") assert.equal(revision(c), 4);
    else {
      assert.throws(() => revision(c));
      await assert.rejects(rollback(c));
    }
  }

  for (const [raw, list, reason] of [
    ["[]", undefined, "empty"],
    ["null", undefined, "malformed"],
    ["{", undefined, "malformed"],
    ['[{"revision":-1,"status":"failed"}]', undefined, "malformed"],
    ['[{"revision":4,"status":"DO_NOT_PRINT"}]', undefined, "malformed"],
    [undefined, "[]", "absent"],
    [undefined, '[{"name":"tradeflow"}]', "unavailable"],
    [undefined, undefined, "unavailable"],
  ]) {
    history = raw;
    listed = list;
    const current = status(c);

    assert.deepEqual(current.helm, { revision: null, status: null, tag: null, reason });
    assert.equal(current.release, null);
    assert.equal(current.recovery.id, id);
    assert.throws(() => revision(c));
    assert(!JSON.stringify(current).includes("DO_NOT_PRINT"));
  }

  history = '[{"revision":4,"status":"failed"}]';

  for (values of [
    undefined,
    "{",
    JSON.stringify({ ...config, tag: `tf-${c.s.id}-DO_NOT_PRINT` }),
  ]) {
    const current = status(c);

    assert.equal(current.helm.status, "failed");
    assert.equal(current.helm.tag, null);
    assert.equal(current.release, null);
    assert(!JSON.stringify(current).includes("DO_NOT_PRINT"));
  }

  assert.deepEqual(c.s, before);
  assert.equal(c.changes(), 0);
});

test("KUBE-08: без подтверждения образов откат не меняет кластер и пару выпусков", async () => {
  const c = fixture();
  const before = structuredClone(c.s);

  await assert.rejects(rollback(c), /нет подтверждения образов/);
  assert.equal(c.changes(), 0);
  assert.deepEqual(c.s, before);
});
