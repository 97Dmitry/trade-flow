import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity('auction_participants')
export class AuctionParticipantEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  auction_id!: string;

  @Column({ type: 'uuid' })
  org_id!: string;

  @Column({ type: 'int' })
  alias_no!: number;
}
