import { createHash } from "node:crypto";
import type { EntityManager } from "typeorm";
import type { Invitation, InvitationRole } from "../../domain/invitation.policy";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export class PgInvitationRepository {
  constructor(private readonly m: EntityManager) {}

  async createInvitation(
    orgId: string,
    actorId: string,
    email: string,
    role: InvitationRole,
    token: string,
  ) {
    const [{ id }] = await this.m.query<{ id: string }[]>(
      `
        INSERT INTO invitations (
          org_id,
          email_normalized,
          role,
          creator_id,
          token_hash,
          expires_at
        )
        VALUES ($1, $2, $3, $4, $5, clock_timestamp() + interval '24 hours')
        RETURNING id
      `,
      [orgId, email, role, actorId, digest(token)],
    );

    return id;
  }

  async claimInvitation(token: string, actorId: string) {
    const [invite] = await this.m.query<Invitation[]>(
      `
        SELECT i.id, i.org_id "orgId", i.role, o.name "orgName"
        FROM invitations i
        JOIN users u ON u.id = $2
          AND u.email_normalized = i.email_normalized
          AND u.status = 'active'
        JOIN organizations o ON o.id = i.org_id
          AND o.status = 'active'
        WHERE i.token_hash = $1
          AND i.accepted_at IS NULL
          AND i.revoked_at IS NULL
        FOR UPDATE OF i
      `,
      [digest(token), actorId],
    );
    if (!invite) return;

    // Срок проверяем после ожидания блокировки.
    const [, count] = await this.m.query(
      `
        UPDATE invitations
        SET accepted_at = clock_timestamp()
        WHERE id = $1
          AND expires_at > clock_timestamp()
      `,
      [invite.id],
    );

    return count === 1 ? invite : undefined;
  }

  async revokeInvitation(id: string, orgId: string) {
    const [, count] = await this.m.query(
      `
        UPDATE invitations
        SET revoked_at = clock_timestamp()
        WHERE id = $1
          AND org_id = $2
          AND accepted_at IS NULL
          AND revoked_at IS NULL
      `,
      [id, orgId],
    );

    return count === 1;
  }
}
