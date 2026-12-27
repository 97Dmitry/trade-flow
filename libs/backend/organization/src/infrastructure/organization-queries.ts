import { AppDataSource, page, type Page } from "@tradeflow/platform";
import { listOrganizations } from "../application/queries/list-organizations";
import { listMembers } from "../application/queries/list-members";
import { listInvitations } from "../application/queries/list-invitations";
import type {
  OrganizationReader,
  ActiveMembership,
  MyOrganization,
  MembershipView,
  PendingInvitation,
} from "../application/read-models";

const reader: OrganizationReader = {
  async getMembership(userId, orgId) {
    const [membership] = await AppDataSource.query<ActiveMembership[]>(
      `
        SELECT m.org_id "orgId", m.role, o.name
        FROM memberships m
        JOIN organizations o ON o.id = m.org_id
        WHERE m.user_id = $1
          AND m.org_id = $2
          AND m.status = 'active'
          AND o.status = 'active'
      `,
      [userId, orgId],
    );

    return membership ?? null;
  },
  organizations: (userId, q) =>
    page<MyOrganization>(
      "mine",
      `
        SELECT o.id, o.name, m.role, m.status, m.created_at sort_at
        FROM memberships m
        JOIN organizations o ON o.id = m.org_id
        WHERE m.user_id = $1
          AND m.status = 'active'
          AND o.status = 'active'
      `,
      [userId],
      q,
    ),
  members: (orgId, q) =>
    page<MembershipView>(
      "members",
      `
        SELECT
          m.id,
          m.org_id "orgId",
          o.name "orgName",
          m.user_id "userId",
          u.email_normalized "userEmail",
          u.display_name "userDisplayName",
          m.role,
          m.status,
          m.created_at sort_at
        FROM memberships m
        JOIN users u ON u.id = m.user_id
        JOIN organizations o ON o.id = m.org_id
        WHERE m.org_id = $1
      `,
      [orgId],
      q,
    ),
  invitations: (orgId, q) =>
    page<PendingInvitation>(
      "pending-invitations",
      `
        SELECT id, email_normalized email, role, expires_at "expiresAt", expires_at sort_at
        FROM invitations
        WHERE org_id = $1
          AND accepted_at IS NULL
          AND revoked_at IS NULL
          AND expires_at > statement_timestamp()
      `,
      [orgId],
      q,
    ),
};

export class OrganizationQueries {
  getMembership(userId: string, orgId: string) {
    return reader.getMembership(userId, orgId);
  }

  listOrganizations(userId: string, q: Page) {
    return listOrganizations(reader, userId, q);
  }

  listMembers(orgId: string, actorId: string, q: Page) {
    return listMembers(reader, orgId, actorId, q);
  }

  listInvitations(orgId: string, actorId: string, q: Page) {
    return listInvitations(reader, orgId, actorId, q);
  }
}
