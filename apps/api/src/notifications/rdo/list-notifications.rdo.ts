import type { components } from '../../../../../libs/contracts/api';
export type ListNotificationsRDO = {
  items: components['schemas']['Notification'][];
  nextCursor: string | null;
};
