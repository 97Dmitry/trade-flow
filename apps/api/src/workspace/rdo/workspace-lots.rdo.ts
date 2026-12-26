import type { components } from '../../../../../libs/contracts/api';
export type DealRDO = components['schemas']['Deal'];
export type WorkspaceResultRDO = {
  items: components['schemas']['WorkspaceLot'][];
  nextCursor: string | null;
};
