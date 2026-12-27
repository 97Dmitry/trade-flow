import { invitationTerms, type InvitationRole } from "../domain/invitation.policy";
import { OrganizationError } from "../domain/membership.policy";
import { lockMembership } from "./lock-membership";
import type { OrganizationTransaction } from "./ports";

export async function inviteMember(
  tx: OrganizationTransaction,
  orgId: string,
  email: string,
  role: InvitationRole,
  actorId: string,
  issueToken: () => string,
  key?: string,
) {
  await lockMembership(tx, actorId, orgId, ["OWNER"]);
  const body = invitationTerms(email, role);
  // Открытый токен не попадает ни в fingerprint, ни в квитанцию.
  let token: string | undefined;
  const receipt = await tx.execute(
    { operation: "CREATE_INVITATION", actorId, orgId, key, body },
    async () => {
      token = issueToken();
      const invitationId = await tx.createInvitation(orgId, actorId, body.email, role, token);

      await tx.audit({
        actorId,
        orgId,
        action: "INVITATION_CREATED",
        entityType: "invitation",
        entityId: invitationId,
        changes: { role },
      });

      return { invitationId };
    },
  );
  if (receipt.replayed || !token || !receipt.body.invitationId)
    throw new OrganizationError("conflict", "Ссылка уже выдана. Для замены отзовите приглашение.");

  return {
    invitationId: receipt.body.invitationId,
    token,
    message: "Передайте ссылку получателю.",
  };
}
