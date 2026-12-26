import type { paths } from '@tradeflow/contracts';

export type RevokeInvitationRDO =
  paths['/invitations/{id}']['delete']['responses'][200]['content']['application/json'];
