import type { createClient } from '@tradeflow/contracts/client';

export type Api = ReturnType<typeof createClient>;
