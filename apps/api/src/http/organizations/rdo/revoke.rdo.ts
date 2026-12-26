import type { paths } from '@tradeflow/contracts';

export type RevokeRDO =
  paths['/members/{userId}']['delete']['responses'][200]['content']['application/json'];
