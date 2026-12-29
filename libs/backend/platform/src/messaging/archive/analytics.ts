import { isDeepStrictEqual } from "node:util";
import type { IntegrationEvent } from "@tradeflow/contracts/events";
import type { Client } from "pg";
import { verifyGeneration } from "./generation";
import type { Replacement } from "./replacement";
import { readPage } from "./legacy";
import { identifier, redrivePlan, type BrokerAccess } from "../kafka";

const limit = 32 << 20;
const batch = 250;

// Повторно строим историю из outbox, торговых таблиц и журнала на одном
// снимке. Внешних обращений внутри транзакции нет.
async function history(db: Client, ids: string[], generation?: string) {
  const events: IntegrationEvent[] = [];
  const restored = new Set<string>();
  let bytes = 0;

  for (let i = 0; i < ids.length; i += batch) {
    const keys = ids.slice(i, i + batch);
    const part = await readPage(db, null, batch, keys, restored);
    if (part.baseline.length || part.lots.length !== keys.length)
      throw Error("ANALYTICS_UNKNOWN_HISTORY");

    for (const event of part.events) {
      if (event.eventType === "AuctionSearchDocumentChanged") continue;
      bytes += Buffer.byteLength(JSON.stringify(event));
      if (bytes > limit) throw Error("ANALYTICS_REFERENCE_TOO_LARGE");
      events.push(event);
    }
  }

  if (restored.size) {
    if (!generation) throw Error("ANALYTICS_UNKNOWN_HISTORY");

    const provenance = await db.query(
      `SELECT archived_events FROM projection_runs WHERE consumer = 'analytics' AND generation = $1`,
      [generation],
    );
    const trusted = new Set(provenance.rows[0]?.archived_events);
    if ([...restored].some((id) => !trusted.has(id))) throw Error("ANALYTICS_UNKNOWN_HISTORY");
  }

  return events;
}

// The reference is deliberately independent of the event log and read models.
// Amounts are text all the way to the offline verifier, including SQL sums.
async function reference(db: Client, generation: string) {
  const bids = await db.query(`
    SELECT
      b.id,
      b.auction_id AS "auctionId",
      b.bidder_org_id AS "bidderOrgId",
      a.seller_org_id AS "sellerOrgId",
      b.amount_minor::text AS "amountMinor",
      b.ordinal::text,
      floor(extract(epoch FROM b.accepted_at) * 1000)::bigint::text AS "acceptedAt",
      coalesce(floor(extract(epoch FROM b.previous_ends_at) * 1000)::bigint::text, '') AS "previousEndsAt",
      floor(extract(epoch FROM b.new_ends_at) * 1000)::bigint::text AS "endsAt",
      c.code AS "categoryCode"
    FROM bids b
    JOIN auctions a ON a.id = b.auction_id
    JOIN categories c ON c.id = a.category_id
    ORDER BY b.id
  `);
  const deals = await db.query(`
    SELECT
      id,
      auction_id AS "auctionId",
      winning_bid_id AS "winningBidId",
      seller_org_id AS "sellerOrgId",
      buyer_org_id AS "buyerOrgId",
      amount_minor::text AS "amountMinor",
      floor(extract(epoch FROM settled_at) * 1000)::bigint::text AS "settledAt"
    FROM deals
    ORDER BY id
  `);
  const lots = await db.query(
    `
      SELECT a.id, a.version::text, a.status, c.code AS "categoryCode"
      FROM auctions a
      JOIN categories c ON c.id = a.category_id
      WHERE a.published_at IS NOT NULL
      ORDER BY a.id
    `,
  );
  const reports = await db.query(`
    WITH sales AS (
      SELECT seller_org_id org_id, count(*) n, sum(amount_minor) amount
      FROM deals
      GROUP BY seller_org_id
    ),
    purchases AS (
      SELECT buyer_org_id org_id, count(*) n, sum(amount_minor) amount
      FROM deals
      GROUP BY buyer_org_id
    ),
    participations AS (
      SELECT p.org_id, count(DISTINCT p.auction_id) n
      FROM auction_participants p
      JOIN deals d ON d.auction_id = p.auction_id
      GROUP BY p.org_id
    )
    SELECT
      o.id,
      jsonb_build_object(
        'purchases',
        jsonb_build_object(
          'count',
          coalesce(b.n, 0),
          'sumMinor',
          coalesce(b.amount, 0)::text
        ),
        'sales',
        jsonb_build_object(
          'count',
          coalesce(s.n, 0),
          'sumMinor',
          coalesce(s.amount, 0)::text
        ),
        'wonLots',
        coalesce(b.n, 0),
        'participatedSoldLots',
        coalesce(p.n, 0),
        'winRatePercent',
        round(100.0 * coalesce(b.n, 0) / nullif(p.n, 0), 2)
      ) AS summary
    FROM organizations o
    LEFT JOIN purchases b ON o.id = b.org_id
    LEFT JOIN sales s ON o.id = s.org_id
    LEFT JOIN participations p ON o.id = p.org_id
    ORDER BY o.id
  `);

  const controls = await db.query(`
    WITH activity AS (
      SELECT
        a.seller_org_id,
        b.auction_id,
        to_char(b.accepted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
        floor(extract(epoch FROM b.accepted_at) * 1000) AS accepted,
        floor(extract(epoch FROM b.previous_ends_at) * 1000) AS previous,
        floor(extract(epoch FROM b.new_ends_at) * 1000) AS deadline
      FROM bids b
      JOIN auctions a ON a.id = b.auction_id
    )
    SELECT
      'turnover:' || to_char(d.settled_at AT TIME ZONE 'UTC', bucket) || ':' || c.code AS id,
      count(*)::int AS total,
      sum(d.amount_minor)::text AS "sumMinor",
      0 AS known,
      0 AS late,
      0 AS extended
    FROM deals d
    JOIN auctions a ON a.id = d.auction_id
    JOIN categories c ON c.id = a.category_id
    CROSS JOIN (VALUES ('YYYY-MM-DD'), ('YYYY-MM')) AS buckets(bucket)
    GROUP BY 1
    UNION ALL
    SELECT
      'activity:' || day || ':' || seller_org_id AS id,
      count(*)::int,
      '0',
      count(previous)::int,
      (count(*) FILTER (WHERE previous - accepted BETWEEN 1 AND 30000))::int,
      (count(DISTINCT auction_id) FILTER (WHERE deadline > previous))::int
    FROM activity
    GROUP BY 1
    ORDER BY id
  `);

  return {
    events: await history(
      db,
      lots.rows.map((row) => row.id),
      generation,
    ),
    bids: bids.rows,
    deals: deals.rows,
    lots: lots.rows,
    reports: reports.rows,
    controls: controls.rows,
  };
}

type Reconciliation = {
  counts: Record<string, number>;
  proof: {
    version: number;
    observed: number;
    additional: IntegrationEvent[];
    recovered: number;
    deliveries: Delivery[];
  };
};

type Delivery = {
  caseId: string;
  eventId: string;
  topic: string;
  partition: number;
  offset: string;
};

// Формат внутреннего контракта Go содержит также нулевые поля остальных
// вариантов события. Сравниваем всю запись, включая эти поля.
function canonical(event: IntegrationEvent) {
  return {
    ...event,
    data: {
      snapshot: null,
      bidId: "",
      ordinal: 0,
      bidderOrgId: "",
      amountMinor: "",
      acceptedAt: "",
      previousEndsAt: "",
      closedAt: "",
      winningBidId: null,
      dealId: "",
      sellerOrgId: "",
      buyerOrgId: "",
      settledAt: "",
      recordedAt: "",
      document: null,
      ...event.data,
    },
  };
}

async function confirmAdditional(
  db: Client,
  required: IntegrationEvent[],
  extra: IntegrationEvent[],
) {
  const seen = new Set(required.map((event) => event.eventId));
  const ids = new Set<string>();
  const last = new Map<string, bigint>();

  for (const event of extra) {
    if (
      !event ||
      typeof event.eventId !== "string" ||
      seen.has(event.eventId) ||
      typeof event.auctionId !== "string" ||
      !/^[0-9a-f-]{36}$/.test(event.auctionId) ||
      typeof event.aggregateVersion !== "string" ||
      !/^[1-9]\d{0,18}$/.test(event.aggregateVersion)
    )
      throw Error("ANALYTICS_BAD_PROOF");
    seen.add(event.eventId);
    ids.add(event.auctionId);
    const version = BigInt(event.aggregateVersion);
    if (version > (last.get(event.auctionId) ?? 0n)) last.set(event.auctionId, version);
  }

  if (!ids.size) return 0;

  await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await db.query("SET LOCAL transaction_timeout = '1min'");
  const events = await history(db, [...ids]);

  await db.query("COMMIT");
  const actual = new Map(events.map((event) => [event.eventId, canonical(event)]));

  // Новые записи после чтения ClickHouse не входят в срез. Но у наблюдаемой
  // версии должны быть все предшественники, включая пару закрытие/сделка.
  for (const event of events)
    if (BigInt(event.aggregateVersion) <= last.get(event.auctionId)! && !seen.has(event.eventId))
      throw Error("ANALYTICS_INCOMPLETE_HISTORY");

  for (const event of extra)
    if (!isDeepStrictEqual(actual.get(event.eventId), event))
      throw Error("ANALYTICS_UNCONFIRMED_FACT");

  return Math.ceil(ids.size / batch);
}

// Проверяем все физические ссылки, включая повторы одного факта. У старой
// строки без caseId нельзя выбирать «последний» случай из нескольких.
async function confirmDeliveries(
  db: Client,
  group: string,
  expected: IntegrationEvent[],
  proof: Reconciliation["proof"],
) {
  if (!proof.deliveries.length) return;

  const facts = new Map(expected.map((event) => [event.eventId, canonical(event)]));
  for (const event of proof.additional) facts.set(event.eventId, canonical(event));

  const links = new Map<string, Delivery>();
  const legacy = new Map<string, string>();

  for (const d of proof.deliveries) {
    if (
      !d ||
      !isDeepStrictEqual(Object.keys(d).sort(), [
        "caseId",
        "eventId",
        "offset",
        "partition",
        "topic",
      ]) ||
      typeof d.eventId !== "string" ||
      !identifier.test(d.eventId) ||
      typeof d.caseId !== "string" ||
      (d.caseId !== "" && !identifier.test(d.caseId)) ||
      typeof d.topic !== "string" ||
      !Number.isInteger(d.partition) ||
      d.partition < 0 ||
      d.partition > 2147483647 ||
      typeof d.offset !== "string" ||
      !/^(0|[1-9]\d{0,18})$/.test(d.offset) ||
      BigInt(d.offset) > 9223372036854775807n
    )
      throw Error("ANALYTICS_BAD_PROOF");

    const key = `${d.eventId}:${d.caseId}`;
    if (!facts.has(d.eventId) || (links.has(key) && links.get(key)!.topic !== d.topic))
      throw Error("ANALYTICS_UNPROVEN_SOURCE");
    links.set(key, d);
  }

  const requests = [...links.values()];

  for (let i = 0; i < requests.length; i += batch) {
    const slice = requests.slice(i, i + batch);
    const { rows } = await db.query(
      `
        WITH wanted AS (
          SELECT * FROM jsonb_to_recordset($2) AS r("eventId" uuid, "caseId" text)
        )
        SELECT q.*, e.payload, w."caseId" AS requested,
          ARRAY(
            SELECT a.action || ':' || a.plan_hash
            FROM quarantine_audit a
            WHERE a.case_id = q.case_id AND a.operator_name = 'tf_operator'
            ORDER BY a.at DESC
            LIMIT 3
          ) AS audit
        FROM wanted w
        JOIN quarantine_cases q ON q.event_id = w."eventId"
          AND (w."caseId" = '' OR q.case_id = nullif(w."caseId", '')::uuid)
        JOIN integration_events e ON e.event_id = q.event_id
        WHERE q.consumer = 'analytics' AND q.group_name = $1 AND q.replaced_by IS NULL
          AND q.sent_at IS NOT NULL AND q.applied_at IS NOT NULL AND q.reconciled_at IS NOT NULL
        LIMIT $3
      `,
      [group, JSON.stringify(slice), slice.length + 1],
    );

    if (rows.length !== slice.length) throw Error("ANALYTICS_UNPROVEN_SOURCE");

    for (const row of rows) {
      const key = `${row.event_id}:${row.requested}`;
      const d = links.get(key);

      try {
        const { event, preview, planHash } = redrivePlan(row);
        if (
          !d ||
          preview.destination !== d.topic ||
          !isDeepStrictEqual(facts.get(d.eventId), canonical(event)) ||
          !isDeepStrictEqual(
            row.audit,
            ["reconcile", "apply", "dry-run"].map((a) => `${a}:${planHash}`),
          )
        )
          throw Error();
      } catch {
        throw Error("ANALYTICS_UNPROVEN_SOURCE");
      }

      if (row.requested === "") legacy.set(row.event_id, row.case_id);
      links.delete(key);
    }
  }

  if (links.size) throw Error("ANALYTICS_UNPROVEN_SOURCE");

  // При повторе после обновления у первой копии может не быть caseId.
  // Сопоставляем позиции только после независимой проверки старых строк.
  const positions = new Map<string, string>();

  for (const d of proof.deliveries) {
    const id = d.caseId || legacy.get(d.eventId);
    const position = `${d.topic}:${d.partition}:${d.offset}`;
    const key = `${d.eventId}:${id}`;

    if (!id || (positions.has(position) && positions.get(position) !== key))
      throw Error("ANALYTICS_UNPROVEN_SOURCE");
    positions.set(position, key);
  }
}

export async function verifyAnalytics(
  url: string,
  auth: BrokerAccess,
  generation: string,
  check: (
    expected: Awaited<ReturnType<typeof reference>> & { live?: boolean; eventIds?: string[] },
  ) => Promise<Reconciliation>,
  activate = false,
  live = false,
  request?: Replacement,
) {
  if (!/^g[0-9]{1,16}$/.test(generation)) throw Error("BAD_GENERATION");

  return verifyGeneration(
    url,
    auth,
    "analytics",
    generation,
    (db) => reference(db, generation),
    async (expected, db, eventIds) => {
      const counts = Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v.length]));
      const input = live ? { ...expected, live: true, eventIds } : expected;
      if (Buffer.byteLength(JSON.stringify(input)) > limit)
        throw Error("ANALYTICS_REFERENCE_TOO_LARGE");

      const result = await check(input);
      if (!result || !isDeepStrictEqual(counts, result.counts)) throw Error("ANALYTICS_MISMATCH");

      const proof = result.proof;
      if (
        !proof ||
        proof.version !== 2 ||
        !Array.isArray(proof.additional) ||
        !Array.isArray(proof.deliveries) ||
        proof.recovered !== proof.deliveries.length ||
        !isDeepStrictEqual(Object.keys(proof).sort(), [
          "additional",
          "deliveries",
          "observed",
          "recovered",
          "version",
        ]) ||
        !isDeepStrictEqual(Object.keys(result).sort(), ["counts", "proof"]) ||
        proof.observed !== counts.events + proof.additional.length ||
        (!live && proof.additional.length) ||
        Buffer.byteLength(JSON.stringify(result)) > limit
      )
        throw Error("ANALYTICS_BAD_PROOF");

      const batches = await confirmAdditional(db, expected.events, proof.additional);

      await confirmDeliveries(db, `tf.local.analytics.${generation}`, expected.events, proof);

      return { ...counts, additional: proof.additional.length, batches };
    },
    activate,
    undefined,
    live,
    request,
  );
}
