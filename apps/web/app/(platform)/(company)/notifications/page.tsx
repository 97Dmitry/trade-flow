import { NotificationsView } from '@/views/notifications';
import { companyPage, type PageSearch } from '../../../_providers/page-context';

export default function Notifications({ searchParams }: PageSearch) {
  return companyPage(searchParams, (_, query) => <NotificationsView query={query} />);
}
