import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity('bids')
export class BidEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  auction_id!: string;

  @Column({ type: 'uuid' })
  bidder_org_id!: string;

  @Column({ type: 'uuid' })
  actor_id!: string;

  @Column({ type: 'bigint' })
  amount_minor!: string;

  @Column({ type: 'int' })
  ordinal!: number;

  @Column({ type: 'timestamptz' })
  accepted_at!: Date;

  @Column({ type: 'timestamptz' })
  previous_ends_at!: Date;

  @Column({ type: 'timestamptz' })
  new_ends_at!: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}
