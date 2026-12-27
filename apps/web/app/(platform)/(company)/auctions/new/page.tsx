import { AuctionEditorView } from '@/views/auction-editor';
import { companyPage, type PageSearch } from '../../../../_providers/page-context';

export default function CreateAuction({ searchParams }: PageSearch) {
  return companyPage(searchParams, () => <AuctionEditorView />, ['OWNER', 'MANAGER']);
}
