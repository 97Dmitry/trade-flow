import assert from "node:assert/strict";
import { open } from "../scripts/cluster.mjs";
import { verifiedBackup } from "../scripts/backup.mjs";
import { up, down } from "../scripts/release.mjs";

export function storage(c, name = "postgres") {
  const pod = c.get("pod", name + "-0");
  const pvc = c.get("pvc", "data-" + name + "-0");

  assert.equal(pvc.status.phase, "Bound");
  assert(pod.spec.volumes.some((v) => v.persistentVolumeClaim?.claimName === pvc.metadata.name));

  return { pod: pod.metadata.uid, claim: pvc.metadata.uid, volume: pvc.spec.volumeName };
}

// KUBE-07. Проверяем уже рассчитанный раунд на отдельном стенде без параллельных торгов.
export async function resumeWithData(c) {
  assert(c.s.disposable && c.s.profile === "core" && c.s.mode === "helm" && !c.s.paused);
  const before = storage(c);
  const first = await verifiedBackup(c);
  const { tables, settlements } = first.metadata;

  assert(settlements > 0 && tables.deals.rows === settlements && tables.bids.rows > 0);
  down(c, false);
  await up(c);
  const after = storage(c);

  assert.notEqual(after.pod, before.pod);
  assert.equal(after.claim, before.claim);
  assert.equal(after.volume, before.volume);
  const second = await verifiedBackup(c);

  assert.equal(second.metadata.settlements, settlements);
  // За время проверки могут добавиться строки плановой сверки и измениться статусы доставки.
  for (const table of [
    "schema_migrations",
    "auctions",
    "bids",
    "deals",
    "wallets",
    "journal_transactions",
    "journal_entries",
    "integration_events",
  ])
    assert.deepEqual(second.metadata.tables[table], tables[table], table);
  console.log(
    JSON.stringify({
      before,
      after,
      settlements,
      bids: tables.bids.rows,
      deals: tables.deals.rows,
    }),
  );
  console.log("TF-CHECK deploy/tests/resume.mjs#resumeWithData");
}

if (import.meta.main) {
  assert(process.env.TF_KIND, "Явно укажите TF_KIND одноразового стенда");
  await resumeWithData(open());
}
