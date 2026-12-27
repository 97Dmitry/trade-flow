import { ReportsView } from '@/views/reports';
import { companyPage, type PageSearch } from '../../../_providers/page-context';

export default function Reports({ searchParams }: PageSearch) {
  return companyPage(searchParams, (_, query) => <ReportsView query={query} />, ['OWNER']);
}
