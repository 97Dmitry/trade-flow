import { createServer } from 'node:http';
import { once } from 'node:events';
import { AppDataSource } from '../data-source';
import { reconcile } from '../ledger';
import { metrics, log } from '../core/telemetry';

async function observeLedger() {
  const { discrepancies, ok } = await reconcile();
  for (const [invariant, value] of Object.entries(discrepancies))
    metrics.discrepancies.set({ invariant }, value);
  metrics.reconciledAt.setToCurrentTime();
  if (!ok) log.error({ operation: 'reconcile', code: 'LEDGER_MISMATCH', discrepancies });
}

async function observeQueue() {
  const [row] = await AppDataSource.query<{ pending: string; age: string }[]>(`
    SELECT count(*) pending, greatest(0,extract(epoch FROM statement_timestamp()-min(occurred_at))) age
      FROM outbox WHERE published_at IS NULL`);
  metrics.pending.set(Number(row.pending));
  metrics.oldest.set(Number(row.age));
}

// Сбор метрик не должен блокировать закрытие торгов или запускать параллельные сверки.
export async function workerMetrics() {
  const token = process.env.METRICS_TOKEN;
  if (!token) return async () => {};
  const server = createServer((req, res) => {
    if (
      req.url !== '/metrics' ||
      req.method !== 'GET' ||
      req.headers.authorization !== `Bearer ${token}`
    ) {
      res.writeHead(404).end();
      return;
    }
    void metrics.registry
      .metrics()
      .then((text) => {
        res.writeHead(200, { 'content-type': metrics.registry.contentType }).end(text);
      })
      .catch(() => res.writeHead(503).end());
  });
  server.listen(9091, '0.0.0.0');
  await once(server, 'listening');
  let stopping = false;
  function schedule(operation: string, work: () => Promise<void>, interval: number) {
    let timer: NodeJS.Timeout;
    let running: Promise<void>;
    function tick() {
      running = work()
        .catch(() => {
          metrics.workerFailures.inc({ operation });
          log.warn({ operation, code: 'MEASUREMENT_FAILED' });
        })
        .finally(() => {
          if (!stopping) timer = setTimeout(tick, interval);
        });
    }
    tick();
    return () => {
      clearTimeout(timer);
      return running;
    };
  }
  const queue = schedule('outbox.stats', observeQueue, 3000);
  const ledger = schedule('reconcile', observeLedger, 60000);
  return async () => {
    stopping = true;
    const closed = once(server, 'close');
    server.close();
    await Promise.all([closed, queue(), ledger()]);
  };
}
