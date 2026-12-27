import { AuctionRejection } from "../domain";
import type { AuctionFields } from "./auction-fields";
import { createAuction } from "./create-auction/create-auction.handler";
import { editAuction } from "./edit-auction/edit-auction.handler";
import { AuctionNotFound, AuctionTransactions } from "./ports/auction-transaction.port";
import { project } from "./queries/auction-card";

type SellerCommand =
  | { kind: "CREATE_AUCTION"; body: AuctionFields & { title: string } }
  | { kind: "EDIT_AUCTION"; id: string; body: AuctionFields & { expectedVersion: number } }
  | { kind: "PUBLISH_AUCTION"; id: string; body: { expectedVersion: number } }
  | { kind: "CANCEL_AUCTION"; id: string; body: { expectedVersion: number; reason: string } };

export class AuctionCommands {
  constructor(private readonly transactions: AuctionTransactions) {}

  execute(actorId: string, orgId: string, key: string | undefined, command: SellerCommand) {
    const auctionId = command.kind === "CREATE_AUCTION" ? undefined : command.id.toLowerCase();

    return this.transactions.execute(
      { actorId, orgId, key, operation: command.kind, body: command.body, auctionId },
      async (tx) => {
        const previous = auctionId ? await tx.auctions.lock(auctionId) : null;
        if (auctionId && previous?.state.sellerOrgId !== orgId) throw new AuctionNotFound();

        const now = await tx.clock.now();
        const auction = (() => {
          if (command.kind === "CREATE_AUCTION")
            return createAuction(tx.newId(), orgId, actorId, command.body);
          if (!previous) throw new AuctionNotFound();

          switch (command.kind) {
            case "EDIT_AUCTION":
              return editAuction(previous, command.body);
            case "PUBLISH_AUCTION":
              return previous.publish(command.body.expectedVersion, now);
            case "CANCEL_AUCTION":
              return previous.cancel(command.body.expectedVersion, command.body.reason, now);
          }
        })();
        const { categoryId } = auction.state;
        if (
          categoryId &&
          categoryId !== previous?.state.categoryId &&
          !(await tx.auctions.hasCategory(categoryId))
        )
          throw new AuctionRejection("INVALID_FIELDS", "Категория не найдена");
        await tx.auctions.save(auction);
        await tx.audit.append({
          actorId,
          orgId,
          requestId: null,
          action: command.kind,
          entityId: auction.id,
          changes: { ...command.body },
        });

        if (auction.event) {
          await tx.outbox.append(auction.event);
          await tx.integration.append(auction);
        }

        return project(auction.state, new Date(now));
      },
    );
  }
}
