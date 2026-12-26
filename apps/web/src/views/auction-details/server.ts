import 'server-only';
import { readAuction } from '@/entities/auction';
import type { Api } from '@/shared/api';

export async function loadAuction(api: Api, id: string) {
  return { card: await readAuction(api, id) };
}
