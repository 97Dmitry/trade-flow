import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';
import type { LedgerAccountType } from '../../../domain/posting';

@Entity('ledger_accounts')
export class LedgerAccountEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'text' })
  type!: LedgerAccountType;

  @Column({ type: 'text', default: 'RUB' })
  currency!: string;

  @Column({ type: 'uuid', nullable: true })
  @Index()
  owner_id!: string | null;
}
