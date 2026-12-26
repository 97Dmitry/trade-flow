import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';

@Entity('journal_entries')
export class JournalEntryEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  @Index()
  transaction_id!: string;

  @Column({ type: 'uuid' })
  account_id!: string;

  @Column({ type: 'bigint' })
  signed_amount_minor!: string;

  @Column({ type: 'int' })
  line_no!: number;
}
