import { Entity, PrimaryGeneratedColumn, Column, Index } from 'typeorm';
import type { InvitationRole } from '../../domain/invitation.policy';

@Entity('invitations')
export class InvitationEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  @Index()
  org_id!: string;

  @Column({ type: 'text' })
  email_normalized!: string;

  @Column({ type: 'text' })
  role!: InvitationRole;

  @Column({ type: 'text', unique: true })
  @Index({ unique: true })
  token_hash!: string;

  @Column({ type: 'timestamptz' })
  expires_at!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  accepted_at!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revoked_at!: Date | null;

  @Column({ type: 'uuid' })
  creator_id!: string;
}
