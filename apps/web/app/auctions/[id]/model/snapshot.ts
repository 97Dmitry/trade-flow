import type { Schema } from '@/shared/api';

export type Snapshot = {
  card: Schema['Card'];
  wallet?: Schema['Wallet'];
  synchronizedAt: number;
};

// Версии лота и кошелька независимы. Время само может изменить фазу лота.
export function mergeSnapshot(current: Snapshot | undefined, next: Snapshot): Snapshot {
  if (!current) return next;
  const a = current.card,
    b = next.card;
  const newer = b.version > a.version || (b.version === a.version && b.serverTime >= a.serverTime);
  const keepWallet =
    current.wallet && next.wallet && BigInt(current.wallet.version) > BigInt(next.wallet.version);
  return {
    card: newer ? b : a,
    wallet: keepWallet ? current.wallet : next.wallet,
    synchronizedAt: newer ? next.synchronizedAt : current.synchronizedAt,
  };
}

export function remaining({ card, synchronizedAt }: Snapshot, now: number) {
  const until = card.phase === 'SCHEDULED' ? card.startsAt : card.endsAt;
  if (!until || !['SCHEDULED', 'LIVE'].includes(card.phase)) return null;
  return Math.max(
    0,
    Math.ceil((Date.parse(until) - Date.parse(card.serverTime) - (now - synchronizedAt)) / 1000),
  );
}

export function clock(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  return [hours, Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}
