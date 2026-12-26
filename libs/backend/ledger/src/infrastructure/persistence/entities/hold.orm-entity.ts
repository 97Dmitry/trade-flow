import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';
import type { HoldStatus } from '../../../domain/hold';

@Entity('holds')
export class HoldEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  auction_id!: string;

  @Column({ type: 'uuid' })
  bid_id!: string;

  @Column({ type: 'uuid' })
  bidder_org_id!: string;

  @Column({ type: 'uuid' })
  wallet_id!: string;

  @Column({ type: 'bigint' })
  amount_minor!: string;

  @Column({ type: 'text', default: 'ACTIVE' })
  status!: HoldStatus;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  resolved_at!: Date | null;
}
