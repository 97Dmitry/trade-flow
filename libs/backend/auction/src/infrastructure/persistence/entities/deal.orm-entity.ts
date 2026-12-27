import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from "typeorm";

@Entity("deals")
export class DealEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ type: "uuid" })
  auction_id!: string;

  @Column({ type: "uuid" })
  winning_bid_id!: string;

  @Column({ type: "uuid" })
  seller_org_id!: string;

  @Column({ type: "uuid" })
  buyer_org_id!: string;

  @Column({ type: "bigint" })
  amount_minor!: string;

  @Column({ type: "uuid" })
  journal_transaction_id!: string;

  @Column({ type: "timestamptz" })
  settled_at!: Date;

  @CreateDateColumn({ type: "timestamptz" })
  created_at!: Date;
}
