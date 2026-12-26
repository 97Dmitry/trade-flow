import type { Api } from '@/shared/api';

export function revokeMembership(api: Api, userId: string) {
  return api('delete', '/members/{userId}', { params: { userId } });
}
