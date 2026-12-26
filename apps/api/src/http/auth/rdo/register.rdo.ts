import type { paths } from '@tradeflow/contracts';

export type RegisterRDO =
  paths['/auth/register']['post']['responses'][201]['content']['application/json'];
