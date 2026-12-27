import { AuditView } from '@/views/audit';
import { companyPage, type PageSearch } from '../../../_providers/page-context';

export default function Audit({ searchParams }: PageSearch) {
  return companyPage(searchParams, (_, query) => <AuditView query={query} />, ['OWNER']);
}
