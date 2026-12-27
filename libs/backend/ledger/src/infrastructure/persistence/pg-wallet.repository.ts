import type { EntityManager } from "typeorm";
import type { WalletRepository } from "../../application/ports";
import type { ActiveHold } from "../../domain/hold";
import { Money } from "../../domain/money";
import type { Reservation } from "../../domain/posting";
import { HoldEntity } from "./entities/hold.orm-entity";
import { WalletEntity } from "./entities/wallet.orm-entity";
import { requireTransaction } from "./transaction";

export class PgWalletRepository implements WalletRepository {
  constructor(private readonly manager: EntityManager) {}

  async createWallet(orgId: string) {
    const m = requireTransaction(this.manager);

    await m.insert(WalletEntity, { org_id: orgId, currency: Money.currency });
    await m.query(
      `
        INSERT INTO ledger_accounts (type, owner_id)
        VALUES
          ('AVAILABLE', $1),
          ('HELD', $1)
      `,
      [orgId],
    );
  }

  async lockWallets(orgIds: string[]) {
    const m = requireTransaction(this.manager);
    const rows = await m.query<
      Pick<WalletEntity, "id" | "org_id" | "available_minor" | "currency">[]
    >(
      `
        SELECT id, org_id, available_minor, currency
        FROM wallets
        WHERE org_id = ANY ($1::uuid[])
        ORDER BY id
        FOR UPDATE
      `,
      [orgIds],
    );
    if (rows.length !== new Set(orgIds).size) throw new Error("Missing wallet");

    return new Map(
      rows.map((row) => [
        row.org_id,
        { id: row.id, available: Money.balance(row.available_minor, row.currency).minor },
      ]),
    );
  }

  async lockHold(auctionId: string) {
    const rows = await requireTransaction(this.manager).query<ActiveHold[]>(
      `
        SELECT
          id,
          bid_id "bidId",
          bidder_org_id "orgId",
          amount_minor "amountMinor",
          wallet_id "walletId"
        FROM holds
        WHERE auction_id = $1
          AND status = 'ACTIVE'
        FOR UPDATE
      `,
      [auctionId],
    );
    if (rows.length > 1) throw new Error("FIN-03: multiple active holds");

    return rows[0] ?? null;
  }

  async reserve(input: Reservation, walletId: string, at: number) {
    const result = await requireTransaction(this.manager).insert(HoldEntity, {
      auction_id: input.auctionId,
      bid_id: input.bidId,
      wallet_id: walletId,
      amount_minor: input.amountMinor,
      bidder_org_id: input.orgId,
      status: "ACTIVE",
      created_at: new Date(at),
    });
    if (result.identifiers.length !== 1) throw new Error("FIN-03: missing new hold");
  }

  async resolveHold(id: string, status: "RELEASED" | "CAPTURED", at: number) {
    const result = await requireTransaction(this.manager).update(
      HoldEntity,
      { id, status: "ACTIVE" },
      { status, resolved_at: new Date(at) },
    );
    if (result.affected !== 1) throw new Error("FIN-03: missing active hold");
  }
}
