import type { ReportPeriod } from '@/entities/report';
import type { Api } from '@/shared/api';

export function exportReport(api: Api, query: ReportPeriod) {
  return api('get', '/reports/summary.csv', { query });
}
