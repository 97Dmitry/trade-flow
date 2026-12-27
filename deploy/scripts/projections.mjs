import assert from "node:assert/strict";
import { job } from "./jobs.mjs";

const generation = "g0001";

export function projections(profile) {
  return ["analytics", "search"].filter((name) => name === profile || profile === "full");
}

function storage(projection, action) {
  const mounts = [],
    volumes = [];

  function attach(
    name,
    mountPath,
    readOnly,
    source = { persistentVolumeClaim: { claimName: name } },
  ) {
    volumes.push({ name, ...source });
    mounts.push({ name, mountPath, readOnly });
  }

  if (["export", "bootstrap-data", "fence"].includes(action))
    attach("event-archives", "/archives", action !== "export");
  if (action === "bootstrap-data") attach(projection + "-import", "/outgoing/" + projection, false);
  if (action === "import") attach(projection + "-import", "/incoming", true);
  if (projection === "search" && ["import", "verify"].includes(action))
    attach("ca", "/tls", true, { secret: { secretName: "tf-ca" } });

  return { volumes, mounts };
}

function operator(c, tag, name, action) {
  const source = c.s.sources[name];
  const args = ["events:" + action, "--consumer", name];
  if (action !== "export")
    args.push("--archive", source.archive, "--hash", source.hash, "--generation", generation);

  return job(c, "operator", {
    tag,
    credentials: "events-" + name,
    args,
    timeout: 360,
    ...storage(name, action),
  });
}

// Состояние каждого получателя сохраняется отдельно: повтор запуска после
// обрыва импорта не должен менять ни снимок, ни исходную позицию Kafka.
export async function stage(c, release, name) {
  assert(projections(c.s.profile).includes(name));
  c.s.sources ??= {};

  if (!c.s.sources[name]) {
    const { archive, hash, incomplete } = await operator(c, release.tag, name, "export");

    assert.equal(incomplete, 0, "Не хватает истории для смены источника");
    assert.match(hash, /^[a-f0-9]{64}$/);
    c.s.sources[name] = { archive, hash };
    c.persist();
  }

  const source = c.s.sources[name];

  if (!source.digest) {
    const result = await operator(c, release.tag, name, "bootstrap-data");

    assert.equal(result.status, "staged");
    assert.equal(result.group, `tf.local.${name}.${generation}`);
    assert.equal(result.hash, source.hash);
    assert.match(result.digest, /^[a-f0-9]{64}$/);
    source.digest = result.digest;
    c.persist();
  }

  if (!source.imported) {
    // В этих Pod нет учётных данных PostgreSQL и доступа к исходному архиву.
    const analytics = name === "analytics";

    await job(c, name + "-import", {
      tag: release.tag,
      image: analytics ? "analytics" : "search-tools",
      command: analytics ? ["control"] : undefined,
      args: ["staged", source.digest],
      timeout: 360,
      ...storage(name, "import"),
    });
    source.imported = true;
    c.persist();
  }
}

export async function verifyProjection(c, release, name, activate = false) {
  assert(projections(c.s.profile).includes(name) && c.s.sources?.[name]?.imported);
  const fence = await operator(c, release.tag, name, "fence");

  assert.equal(fence.status, "caught_up");
  assert(fence.generation === generation && fence.partitions > 0);
  const checked = await job(c, "operator", {
    tag: release.tag,
    image: name + "-verify",
    credentials: name + "-verify",
    args: ["events:check-" + name, "--generation", generation, ...(activate ? ["--activate"] : [])],
    timeout: 360,
    ...storage(name, "verify"),
  });

  console.log(
    JSON.stringify({
      projection: name,
      generation,
      partitions: fence.partitions,
      status: fence.status,
      activate,
    }),
  );

  return checked;
}
