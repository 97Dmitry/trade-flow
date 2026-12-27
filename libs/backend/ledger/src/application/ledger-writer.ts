import {
  replacement,
  settlement,
  verifyHold,
  type ActiveHold,
  type Leader,
  type Wallet,
} from "../domain/hold";
import type { Payment, Reservation } from "../domain/posting";
import type { Journal, RecordedPosting, WalletChange, WalletRepository } from "./ports";

type LockRequest = { auctionId: string; orgId: string; leader: Leader | null };
type Locked = { auctionId: string; orgId: string; wallet: Wallet; hold: ActiveHold | null };

export interface LedgerOperations {
  openWallet(orgId: string): Promise<void>;
  lockForBid(input: LockRequest): Promise<{ available: bigint }>;
  replaceHold(input: Reservation & { at: number }): Promise<{ wallets: WalletChange[] }>;
  settle(input: Payment & { at: number }): Promise<RecordedPosting>;
}

export class TransactionLedger implements LedgerOperations {
  #locked?: Locked;
  #started = false;

  constructor(
    private readonly wallets: WalletRepository,
    private readonly journal: Journal,
  ) {}

  openWallet(orgId: string) {
    return this.wallets.createWallet(orgId);
  }

  async lockForBid({ auctionId, orgId, leader }: LockRequest) {
    // Один лот на команду: после резерва нельзя возвращаться к блокировке кошельков.
    if (this.#started) throw new Error("Ledger already used for bidding");
    this.#started = true;
    const accounts = await this.wallets.lockWallets(leader ? [orgId, leader.orgId] : [orgId]);
    const wallet = accounts.get(orgId);
    if (!wallet) throw new Error("Missing wallet");

    const hold = await this.wallets.lockHold(auctionId);

    verifyHold(leader, hold, leader ? accounts.get(leader.orgId) : undefined);
    this.#locked = { auctionId, orgId, wallet, hold };

    return { available: wallet.available };
  }

  #consume(auctionId: string, orgId: string) {
    const locked = this.#locked;

    this.#locked = undefined;
    if (!locked || locked.auctionId !== auctionId || locked.orgId !== orgId)
      throw new Error("FIN-03: missing matching ledger lock");

    return locked;
  }

  async replaceHold({ at, ...input }: Reservation & { at: number }) {
    const { wallet, hold } = this.#consume(input.auctionId, input.orgId);
    const plan = replacement(wallet, hold, input);
    const wallets: WalletChange[] = [];

    if (hold && plan.release) {
      await this.wallets.resolveHold(hold.id, "RELEASED", at);
      wallets.push(...(await this.journal.append(plan.release)).wallets);
    }

    await this.wallets.reserve(input, wallet.id, at);
    wallets.push(...(await this.journal.append(plan.hold)).wallets);

    return { wallets };
  }

  async settle({ at, ...input }: Payment & { at: number }) {
    const { hold } = this.#consume(input.auctionId, input.sellerOrgId);
    const { holdId, posting } = settlement(hold, input);

    await this.wallets.resolveHold(holdId, "CAPTURED", at);

    return this.journal.append(posting);
  }
}
