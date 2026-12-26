import { useQuery } from '@tanstack/react-query';
import type { Api } from '@/shared/api';

type AuditFilters = { from?: string; to?: string; action?: string; cursor?: string };

export function useAudit(api: Api, userId: string, orgId: string, query: AuditFilters) {
  return useQuery({
    queryKey: ['audit', userId, orgId, query],
    queryFn: ({ signal }) => api('get', '/audit', { query, signal }),
  });
}
