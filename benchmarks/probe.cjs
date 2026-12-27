// Только чтение таймеров внутри одноразовых образов нагрузки. Запросы и параметры не журналируются.
const root = `/app/apps/${process.env.TF_PROBE}/node_modules/@tradeflow`;
const { UnitOfWork } = require(`${root}/platform/dist/index.js`);
const operation = process.env.TF_PROBE === "worker" ? "snapshot" : "run";
const run = UnitOfWork.prototype[operation];

function sample(label, start, end = performance.now()) {
  console.log(`TF-PROBE ${label} ${(end - start).toFixed(3)}`);
}

UnitOfWork.prototype[operation] = async function (work, ...options) {
  let start, end;

  try {
    return await run.call(
      this,
      async (manager) => {
        const query = manager.query;

        manager.query = async (sql, ...values) => {
          if (operation === "snapshot" && /\bFROM\s+wallets\s*\)\s+wallets\b/.test(sql))
            start = performance.now();

          const result = await query.call(manager, sql, ...values);
          if (
            /^\s*SELECT\s+\*\s+FROM\s+auctions\s+WHERE\s+id\s*=\s*\$1\s+FOR\s+UPDATE\s*$/.test(sql)
          )
            start = performance.now();
          if (start && sql.startsWith("ROLLBACK TO")) end = performance.now();

          return result;
        };

        try {
          return await work(manager);
        } finally {
          manager.query = query;
        }
      },
      ...options,
    );
  } finally {
    if (start) sample(operation, start, end);
  }
};

function measure(type, method) {
  const original = type.prototype[method];

  type.prototype[method] = async function (...args) {
    const start = performance.now();
    const result = await original.apply(this, args);
    if (method === "summary" || args[0].q) sample(method, start);

    return result;
  };
}

if (process.env.TF_PROBE === "api") {
  measure(
    require(`${root}/reporting/dist/infrastructure/pg-summary-reader.js`).PgSummaryReader,
    "summary",
  );
  measure(
    require(`${root}/auction/dist/infrastructure/queries/pg-auction-reader.js`).PgAuctionReader,
    "listAuctions",
  );
}
