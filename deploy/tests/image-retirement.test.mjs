import assert from "node:assert/strict";
import test from "node:test";
import * as images from "../scripts/images.mjs";

const namespace = "tf-0123456789abcdef";
const uid = "our-namespace";
const id = (digit) => "sha256:" + digit.repeat(64);
const state = {
  namespace,
  uid,
  profile: "core",
  release: { tag: namespace + "-111111111111", images: { web: id("1"), api: id("2") } },
  previous: { tag: namespace + "-222222222222", images: { cli: id("3") } },
};

function image(role, digest, tag = state.release.tag) {
  const ref = `tradeflow-${role}:${tag}`;

  return {
    ref,
    id: digest,
    tags: [ref],
    digests: [`tradeflow-${role}@${digest}`],
    labels: { "local.tradeflow.build": `${uid}/${ref}` },
  };
}

function cleanup(entries, stand = state) {
  const attempts = [];

  const command = (...args) => {
    const [type, action] = args;

    if (type === "image" && action === "ls") {
      assert.deepEqual(args.slice(2), [
        "--no-trunc",
        "--filter",
        `reference=tradeflow-*:${namespace}-*`,
        "--format",
        "{{.Repository}}:{{.Tag}} {{.ID}}",
      ]);

      return entries.map((e) => `${e.ref} ${e.id}`).join("\n");
    }

    if (type === "ps") {
      const entry = entries.find((e) => args.at(-1) === "ancestor=" + e.id);

      assert.deepEqual(args, ["ps", "-aq", "--filter", "ancestor=" + entry.id]);

      return entry.container ?? "";
    }

    const entry = entries.find((e) => e.id === args.at(-1));

    if (type === "image" && action === "inspect") {
      if (entry.inspectError) throw Error("inspect");
      if (entry.missingLabels) return JSON.stringify([entry.id, entry.tags, entry.digests]);

      return JSON.stringify([
        entry.observedId ?? entry.id,
        entry.tags,
        entry.digests,
        entry.labels,
      ]);
    }

    attempts.push(args);
    if (entry.removeError) throw Error("conflict");

    return "";
  };

  const result = images.retireImages(stand, command);

  return { result, attempts };
}

function ownedImages() {
  const current = image("web", id("1"));
  const legacy = { ...image("api", id("2")), labels: null, digests: [] };
  const previous = { ...image("cli", id("3"), state.previous.tag), labels: {} };
  const older = image("worker", id("4"), namespace + "-333333333333");
  const partial = image("search-verify", id("5"), namespace + "-444444444444");

  const { result, attempts } = cleanup([current, legacy, previous, older, partial], {
    ...state,
    profile: "full",
  });

  assert.deepEqual(result, { removed: 5, retained: 0, failed: 0 });
  assert.deepEqual(
    attempts,
    [current, legacy, previous, older, partial].map((e) => ["image", "rm", "--no-prune", e.id]),
  );
  assert.deepEqual(cleanup([]).result, { removed: 0, retained: 0, failed: 0 });
  console.log("TF-CHECK deploy/tests/image-retirement.test.mjs#ownedImages");
}

test(
  "KUBE-01: удаляются только подтверждённые образы, включая старые и неполные сборки",
  ownedImages,
);

function protectedImages() {
  const web = image("web", id("1"));
  const other = namespace + "-555555555555";
  const cases = [
    { ...web, tags: [web.ref, "another:latest"] },
    { ...web, tags: ["another:latest"] },
    { ...web, tags: { 0: web.ref, length: 1 } },
    { ...web, digests: null },
    { ...web, digests: ["another@" + web.id] },
    { ...web, digests: ["tradeflow-web@" + id("9")] },
    { ...web, missingLabels: true },
    { ...web, labels: [] },
    { ...web, labels: "invalid" },
    { ...web, labels: { "local.tradeflow.build": "foreign/" + web.ref } },
    { ...web, labels: { "local.tradeflow.build": `${uid}/tradeflow-api:${state.release.tag}` } },
    { ...web, observedId: id("a") },
    { ...web, container: "running" },
    { ...web, container: "stopped" },
    image("web", id("b")),
    image("cli", id("c"), state.previous.tag),
    image("worker", id("d")),
    { ...image("api", id("e"), other), labels: null },
    image("search-reader", id("2"), other),
    image("foreign", id("3"), other),
    image("api", id("4"), "tf-9876543210abcdef-555555555555"),
    image("api", id("5"), other + "-extra"),
    image("api", "sha256:abcd", other),
  ];

  for (const candidate of cases) {
    const { result, attempts } = cleanup([candidate]);

    assert.deepEqual(attempts, []);
    assert.deepEqual(result, { removed: 0, retained: 1, failed: 0 });
  }

  console.log("TF-CHECK deploy/tests/image-retirement.test.mjs#protectedImages");
}

test("KUBE-01: занятые, общие, подменённые и чужие образы сохраняются", protectedImages);

function cleanupErrors() {
  const inspect = { ...image("web", id("1")), inspectError: true };
  const conflict = { ...image("api", id("2")), removeError: true };
  const ok = image("cli", id("3"), state.previous.tag);

  const { result, attempts } = cleanup([inspect, conflict, ok]);

  assert.deepEqual(result, { removed: 1, retained: 0, failed: 2 });
  assert.deepEqual(attempts, [
    ["image", "rm", "--no-prune", conflict.id],
    ["image", "rm", "--no-prune", ok.id],
  ]);
  assert.throws(
    () =>
      images.retireImages(state, () => {
        throw Error("list");
      }),
    /list/,
  );
  console.log("TF-CHECK deploy/tests/image-retirement.test.mjs#cleanupErrors");
}

test(
  "KUBE-01: ошибка Docker не приводит к принудительному удалению или пропуску других сборок",
  cleanupErrors,
);
