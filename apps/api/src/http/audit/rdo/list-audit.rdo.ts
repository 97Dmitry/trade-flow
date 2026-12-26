import type { components } from '@tradeflow/contracts';
// В audit_log записи без связанной сущности сохраняют оба поля как null.
type Audit = Omit<components['schemas']['Audit'], 'entityType' | 'entityId'> & {
  entityType: string | null;
  entityId: string | null;
};
export type ListAuditRDO = { items: Audit[]; nextCursor: string | null };
