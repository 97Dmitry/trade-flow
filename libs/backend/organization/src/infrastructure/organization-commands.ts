import { randomBytes } from "node:crypto";
import type { EntityManager } from "typeorm";
import type { AuditService } from "@tradeflow/audit";
import type { LedgerWriter } from "@tradeflow/ledger";
import {
  fingerprint,
  type UnitOfWork,
  type PgIdempotencyStore,
  type OutboxService,
} from "@tradeflow/platform";
import type { MembershipRole } from "../domain/membership.policy";
import type { InvitationRole } from "../domain/invitation.policy";
import { createOrganization } from "../application/create-organization";
import { lockMembership as authorize } from "../application/lock-membership";
import { changeRole } from "../application/change-role";
import { revokeMembership } from "../application/revoke-membership";
import { inviteMember } from "../application/invite-member";
import { acceptInvitation } from "../application/accept-invitation";
import { revokeInvitation } from "../application/revoke-invitation";
import type { Creation, OrganizationTransaction } from "../application/ports";
import { PgInvitationRepository } from "./persistence/pg-invitation.repository";
import { PgMembershipRepository } from "./persistence/pg-membership.repository";

export async function lockActiveMember(m: EntityManager, actorId: string, orgId: string) {
  return (await new PgMembershipRepository(m).lockRole(actorId, orgId)) !== undefined;
}

export function lockMembership(
  m: EntityManager,
  actorId: string,
  orgId: string,
  roles: readonly MembershipRole[],
) {
  return authorize(new PgMembershipRepository(m), actorId, orgId, roles);
}

export function provisioning(
  m: EntityManager,
  ledger: LedgerWriter,
  members: PgMembershipRepository,
) {
  if (!m.queryRunner?.isTransactionActive) throw new Error("Organization transaction required");

  return {
    createOwnedOrganization: members.createOwnedOrganization.bind(members),
    openWallet: (id: string) => ledger.inTransaction(m).openWallet(id),
  };
}

export class OrganizationCommands {
  constructor(
    private readonly unit: UnitOfWork,
    private readonly store: PgIdempotencyStore,
    private readonly ledger: LedgerWriter,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  private run<T>(work: (tx: OrganizationTransaction) => Promise<T>) {
    return this.unit.run((m) => {
      const members = new PgMembershipRepository(m);
      const invitations = new PgInvitationRepository(m);

      return work({
        ...provisioning(m, this.ledger, members),
        lockRole: members.lockRole.bind(members),
        lockMember: members.lockMember.bind(members),
        saveMember: members.saveMember.bind(members),
        activate: members.activate.bind(members),
        createInvitation: invitations.createInvitation.bind(invitations),
        claimInvitation: invitations.claimInvitation.bind(invitations),
        revokeInvitation: invitations.revokeInvitation.bind(invitations),
        execute: <R extends object>(
          { actorId, orgId, operation, key, body }: Creation,
          apply: () => Promise<R>,
        ) => {
          const path = operation === "CREATE_ORGANIZATION" ? "/organizations" : "/invitations";

          return this.store.execute<R, never>(
            m,
            {
              actorId,
              orgId,
              operation,
              key,
              fingerprint: fingerprint("POST", path, body),
              policy: { required: false, retention: "day" },
            },
            async () => ({ status: 201, body: await apply() }),
            () => undefined,
          );
        },
        audit: (entry) => this.audit.log({ ...entry, requestId: null }, m),
        signalMembership: async (aggregateId) => {
          await this.outbox.save(m, { stream: "membership", aggregateId, version: 1, payload: {} });
        },
      });
    });
  }

  createOrganization(name: string, actorId: string, key?: string) {
    return this.run((tx) => createOrganization(tx, name, actorId, key));
  }

  changeRole(orgId: string, userId: string, role: MembershipRole, actorId: string) {
    return this.run((tx) => changeRole(tx, orgId, userId, role, actorId));
  }

  revokeMembership(orgId: string, userId: string, actorId: string) {
    return this.run((tx) => revokeMembership(tx, orgId, userId, actorId));
  }

  inviteMember(orgId: string, email: string, role: InvitationRole, actorId: string, key?: string) {
    return this.run((tx) =>
      inviteMember(tx, orgId, email, role, actorId, () => randomBytes(32).toString("hex"), key),
    );
  }

  acceptInvitation(token: string, actorId: string) {
    return this.run((tx) => acceptInvitation(tx, token, actorId));
  }

  revokeInvitation(id: string, actorId: string, orgId: string) {
    return this.run((tx) => revokeInvitation(tx, id, actorId, orgId));
  }
}
