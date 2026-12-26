import { MarketplaceView } from '@/views/marketplace';
import { loadMarketplace } from '@/views/marketplace/server';
import { companyPage, type PageSearch } from '../../../_providers/page-context';

export default function Market({ searchParams }: PageSearch) {
  return companyPage(searchParams, async (api, query, userId) => (
    <MarketplaceView initial={await loadMarketplace(api, query, userId)} query={query} />
  ));
}
