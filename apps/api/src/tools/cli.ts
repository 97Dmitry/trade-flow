import { checkLedger } from './services/ledger-check.service';
import { round } from './services/demo-round.service';

async function run(command: string) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL required');
  if (command === 'ledger:check') return checkLedger();
  const url = new URL(process.env.DATABASE_URL);
  const localDemo =
    process.env.TRADEFLOW_MODE === 'demo' &&
    url.hostname === 'postgres' &&
    url.pathname === '/tradeflow' &&
    url.port === '5432';
  const test =
    process.env.NODE_ENV === 'test' &&
    url.hostname === '127.0.0.1' &&
    /^\/tf_test_[a-f0-9]{16}$/.test(url.pathname);
  if (
    process.env.NODE_ENV === 'production' ||
    url.protocol !== 'postgresql:' ||
    url.search ||
    url.hash ||
    !(localDemo || test)
  )
    throw new Error('Isolated demo or test database required');
  if (command === 'demo:seed') return round('seed');
  if (command === 'demo:round') return round();
  if (command === 'demo:catalog') {
    const { catalog } = await import('./services/demo-catalog.service.js');
    return catalog();
  }
  throw new Error('Unknown command');
}

run(process.argv[2]).catch((error) => {
  console.error('Command failed:', error.message);
  process.exitCode = 1;
});
