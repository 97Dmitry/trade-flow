const assert = require("node:assert/strict");

// compose принадлежит одноразовому проекту smoke. Один снимок для всех трёх проверок.
module.exports = function sellerProof(compose, auctionId) {
  assert.match(auctionId, /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i);
  const sql = `
    SELECT
      json_build_object(
        'status',
        a.status,
        'version',
        a.version,
        'audit',
        ARRAY(
          SELECT action
          FROM audit_log
          WHERE entity_id = a.id
            AND entity_type = 'auction'
            AND action IN ('PUBLISH_AUCTION', 'CANCEL_AUCTION')
          ORDER BY action
        ),
        'events',
        ARRAY(
          SELECT json_build_array(version, payload ->> 'reason')
          FROM outbox
          WHERE aggregate_id = a.id
            AND stream = 'auction'
          ORDER BY version
        )
      )
    FROM auctions a
    WHERE a.id = '${auctionId}'::uuid
  `;

  return JSON.parse(
    compose(
      "exec",
      "-T",
      "-e",
      "PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=5000",
      "postgres",
      "psql",
      "-XAt",
      "-U",
      "tradeflow_app",
      "-d",
      "tradeflow",
      "-c",
      sql,
    ),
  );
};
