'use client';
import { createContext, useContext } from 'react';
import type { createClient, Schema } from '../api';

type Account = {
  api: ReturnType<typeof createClient>;
  user: Schema['Session'];
  org?: Schema['Organization'];
  select: (id: string) => void;
};
export const Session = createContext<Account | null>(null);
export function useAccount() {
  const account = useContext(Session);
  if (!account) throw Error('Нет сессии');
  return account;
}
export function useSession() {
  const account = useAccount();
  if (!account.org) throw Error('Организация не выбрана');
  return { ...account, org: account.org };
}
