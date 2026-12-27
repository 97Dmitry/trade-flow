import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";

@Entity("users")
export class UserEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ type: "text", unique: true })
  @Index({ unique: true })
  email_normalized!: string;

  @Column({ type: "text", select: false })
  password_hash!: string;

  @Column({ type: "text" })
  display_name!: string;

  @Column({ type: "text", default: "active" })
  status!: string;

  @CreateDateColumn({ type: "timestamptz" })
  created_at!: Date;

  @UpdateDateColumn({ type: "timestamptz" })
  updated_at!: Date;
}
