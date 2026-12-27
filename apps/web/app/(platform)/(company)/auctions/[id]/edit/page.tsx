import { AuctionEditorView } from '@/views/auction-editor';
import { companyPage, type LotPage } from '../../../../../_providers/page-context';

export default function EditAuction({ params, searchParams }: LotPage) {
  return companyPage(searchParams, async () => <AuctionEditorView id={(await params).id} />, [
    'OWNER',
    'MANAGER',
  ]);
}
