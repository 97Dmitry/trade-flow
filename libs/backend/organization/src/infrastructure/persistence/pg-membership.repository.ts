import type { EntityManager } from "typeorm";
import type { Member, MembershipRole } from "../../domain/membership.policy";

// Строки членства может ещё не быть. Ставки совместимы между собой,
// а INSERT и повторная активация ждут завершения проверок этой пары.
export async function lockMembershipActivation(
  m: EntityManager,
  actorId: string,
  orgId: string,
  mode: "check" | "activate",
) {
  if (!m.queryRunner?.isTransactionActive) throw new Error("Membership transaction required");

  const lock = mode === "check" ? "pg_advisory_xact_lock_shared" : "pg_advisory_xact_lock";

  await m.query(
    `
      SELECT ${lock}(
        hashtextextended('membership:' || $1::uuid::text || ':' || $2::uuid::text, 0)
      )
    `,
    [actorId, orgId],
  );
}

export class PgMembershipRepository {
  constructor(private readonly m: EntityManager) {}

  async createOwnedOrganization(name: string, actorId: string) {
    const [org] = await this.m.query<{ id: string; name: string; status: string }[]>(
      `
        INSERT INTO organizations (name, status)
        VALUES ($1, 'active')
        RETURNING id, name, status
      `,
      [name],
    );

    await this.m.query(
      `
        INSERT INTO memberships (org_id, user_id, role, status)
        VALUES ($1, $2, 'OWNER', 'active')
      `,
      [org.id, actorId],
    );

    return org;
  }

  async lockRole(actorId: string, orgId: string) {
    if (!this.m.queryRunner?.isTransactionActive)
      throw new Error("Membership transaction required");

    const [row] = await this.m.query<{ role: MembershipRole }[]>(
      `
        SELECT m.role
        FROM memberships m
        JOIN organizations o ON o.id = m.org_id
        WHERE m.user_id = $1
          AND m.org_id = $2
          AND m.status = 'active'
          AND o.status = 'active'
        FOR SHARE OF m, o
      `,
      [actorId, orgId],
    );

    return row?.role;
  }

  async lockMember(orgId: string, userId: string) {
    const [member] = await this.m.query<Member[]>(
      `
        SELECT id, user_id "userId", role, status
        FROM memberships
        WHERE org_id = $1
          AND user_id = $2
          AND status = 'active'
        FOR UPDATE
      `,
      [orgId, userId],
    );

    return member;
  }

  async saveMember({ id, role, status }: Member) {
    const [, count] = await this.m.query(
      `
        UPDATE memberships
        SET role = $2,
        status = $3,
        updated_at = clock_timestamp()
        WHERE id = $1
          AND status = 'active'
          AND role <> 'OWNER'
      `,
      [id, role, status],
    );
    if (count !== 1) throw new Error("Locked membership was not updated");
  }

  async activate(orgId: string, actorId: string, role: Exclude<MembershipRole, "OWNER">) {
    await lockMembershipActivation(this.m, actorId, orgId, "activate");
    const [member] = await this.m.query<{ id: string }[]>(
      `
        INSERT INTO memberships (org_id, user_id, role)
        VALUES ($1, $2, $3)
        ON CONFLICT (org_id, user_id) DO UPDATE
        SET role = excluded.role,
        status = 'active',
        updated_at = clock_timestamp()
        WHERE memberships.status = 'revoked'
        RETURNING id
      `,
      [orgId, actorId, role],
    );

    return member?.id;
  }
}
