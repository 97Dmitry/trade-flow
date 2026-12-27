import { AuctionParticipantEntity } from "./infrastructure/persistence/entities/auction-participant.orm-entity";
import { AuctionEntity } from "./infrastructure/persistence/entities/auction.orm-entity";
import { BidEntity } from "./infrastructure/persistence/entities/bid.orm-entity";
import { CategoryEntity } from "./infrastructure/persistence/entities/category.orm-entity";
import { DealEntity } from "./infrastructure/persistence/entities/deal.orm-entity";

export const auctionEntities = [
  AuctionParticipantEntity,
  AuctionEntity,
  BidEntity,
  CategoryEntity,
  DealEntity,
];
