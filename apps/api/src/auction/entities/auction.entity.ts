import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { AuctionStatus, AuctionPhase } from '../../common/types';

@Entity('auctions')
export class AuctionEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  seller_org_id!: string;

  @Column({ type: 'uuid' })
  creator_id!: string;

  @Column({ type: 'text' })
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'uuid', nullable: true })
  category_id!: string | null;

  @Column({ type: 'text', nullable: true })
  city!: string | null;

  @Column({ type: 'int', nullable: true })
  quantity!: number | null;

  @Column({ type: 'text', nullable: true })
  unit!: string | null;

  @Column({ type: 'bigint', nullable: true })
  start_minor!: string | null;

  @Column({ type: 'bigint', nullable: true })
  step_minor!: string | null;

  @Column({ type: 'int', nullable: true })
  duration_seconds!: number | null;

  @Column({ type: 'text' })
  status!: AuctionStatus;

  @Column({ type: 'timestamptz', nullable: true })
  published_at!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  starts_at!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  initial_ends_at!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  ends_at!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  hard_ends_at!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  leading_bid_id!: string | null;

  @Column({ type: 'int', default: 0 })
  bid_count!: number;

  @Column({ type: 'int', default: 1 })
  version!: number;

  @Column({ type: 'text', nullable: true })
  cancellation_reason!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  settled_at!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  next_retry_at!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at!: Date;

  static getPhase(
    status: AuctionStatus,
    startsAt: Date | null,
    endsAt: Date | null,
    now: Date,
  ): AuctionPhase {
    if (status === 'DRAFT') return 'DRAFT';
    if (status === 'CANCELLED') return 'CANCELLED';
    if (status === 'SOLD') return 'SOLD';
    if (status === 'UNSOLD') return 'UNSOLD';

    // PUBLISHED: determine phase by time
    const t = now.getTime();
    if (!startsAt || t < startsAt.getTime()) return 'SCHEDULED';
    if (!endsAt || t >= endsAt.getTime()) return 'SETTLING';
    return 'LIVE';
  }
}
