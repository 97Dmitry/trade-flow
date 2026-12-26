import type { ActiveHold, HoldStatus, Wallet } from '../domain/hold';
import type { Posting, Reservation } from '../domain/posting';

export type WalletChange = { orgId: string; version: string };
export type RecordedPosting = { transactionId: string; wallets: WalletChange[] };

export interface Journal {
  append(posting: Posting): Promise<RecordedPosting>;
}

export interface WalletRepository {
  createWallet(orgId: string): Promise<void>;
  lockWallets(orgIds: string[]): Promise<ReadonlyMap<string, Wallet>>;
  lockHold(auctionId: string): Promise<ActiveHold | null>;
  reserve(input: Reservation, walletId: string, at: number): Promise<void>;
  resolveHold(id: string, status: Exclude<HoldStatus, 'ACTIVE'>, at: number): Promise<void>;
}
