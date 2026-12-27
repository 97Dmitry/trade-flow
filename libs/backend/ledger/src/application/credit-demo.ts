import { Posting } from "../domain/posting";
import type { Journal, WalletRepository } from "./ports";

export class DemoCredits {
  constructor(
    private readonly wallets: WalletRepository,
    private readonly journal: Journal,
  ) {}

  async credit(orgId: string, issuance: string, amountMinor: string) {
    const posting = Posting.issue(orgId, issuance, amountMinor);

    await this.wallets.lockWallets([orgId]);

    return this.journal.append(posting);
  }
}
