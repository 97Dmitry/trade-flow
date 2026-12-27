import type { Schema } from "@/shared/api";

export type Snapshot = {
  card: Schema["Card"];
  wallet?: Schema["Wallet"];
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
