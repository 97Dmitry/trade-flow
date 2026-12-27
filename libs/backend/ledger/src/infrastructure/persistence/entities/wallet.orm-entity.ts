import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from "typeorm";
import type { Money } from "../../../domain/money";

@Entity("wallets")
export class WalletEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ type: "uuid", unique: true })
  @Index({ unique: true })
  org_id!: string;

  @Column({ type: "text", default: "RUB" })
  currency!: Money["currency"];

  @Column({ type: "bigint", default: 0 })
  available_minor!: string;

  @Column({ type: "bigint", default: 0 })
  held_minor!: string;

  @Column({ type: "bigint", default: 0 })
  version!: string;

  @CreateDateColumn({ type: "timestamptz" })
  created_at!: Date;

  @UpdateDateColumn({ type: "timestamptz" })
  updated_at!: Date;
}
