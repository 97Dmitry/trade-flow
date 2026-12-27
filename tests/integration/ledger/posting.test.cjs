require("../../support/database.cjs");
const assert = require("node:assert/strict");

exports.checkPosting = async (db) => {
  for (const sql of [
    `
      INSERT INTO journal_transactions (kind, business_ref)
      VALUES ('DEMO_CREDIT', 'empty')
    `,
    `UPDATE journal_entries SET signed_amount_minor = 1`,
    `DELETE FROM journal_transactions`,
    `DELETE FROM journal_entries`,
    ...[[0, 0], [-100, 99], [-1]].map(
      (amounts) => `
        WITH tx AS (
          INSERT INTO journal_transactions (kind, business_ref)
          VALUES ('DEMO_CREDIT', 'invalid')
          RETURNING id
        )
        INSERT INTO journal_entries (transaction_id, account_id, signed_amount_minor, line_no)
        SELECT tx.id, a.id, v.amount, v.n
        FROM tx,
        (
          SELECT id, row_number() OVER (ORDER BY id) n
          FROM ledger_accounts
        ) a
        JOIN (
          VALUES ${amounts.map((v, i) => `(${v}, ${i + 1})`).join(", ")}
        ) v (amount, n) USING (n)
      `,
    ),
  ])
    await assert.rejects(db.query(sql), { code: "23514" });
  console.log("TF-CHECK tests/integration/ledger/posting.test.cjs#checkPosting");
};
