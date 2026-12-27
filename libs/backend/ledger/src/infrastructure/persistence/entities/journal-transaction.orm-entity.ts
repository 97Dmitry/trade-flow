import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from "typeorm";
import type { JournalKind } from "../../../domain/posting";

@Entity("journal_transactions")
export class JournalTransactionEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ type: "text" })
  kind!: JournalKind;

  @Column({ type: "text" })
  business_ref!: string;

  @Column({ type: "uuid", nullable: true })
  @Index()
  auction_id!: string | null;

  @CreateDateColumn({ type: "timestamptz" })
  created_at!: Date;
}
