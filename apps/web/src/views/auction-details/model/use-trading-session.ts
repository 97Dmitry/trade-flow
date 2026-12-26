import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { readAuction, remaining } from '@/entities/auction';
import { useSession } from '@/entities/session';
import { ApiError, type Schema } from '@/shared/api';
import { subscribe, type Connection } from '@/shared/realtime';
import { mergeSnapshot, type Snapshot } from './merge-snapshot';
import { createRefreshScheduler } from './refresh-scheduler';
import { walletAccess } from './wallet-access';

export type AuctionProps = { id: string; initial?: { card: Schema['Card'] } };

export function useTradingSession({ id, initial }: AuctionProps) {
  const { api, org, user } = useSession();
  const cache = useQueryClient();
  const [snapshot, setSnapshot] = useState<Snapshot | undefined>(() =>
    initial ? { ...initial, synchronizedAt: 0 } : undefined,
  );
  const [now, tick] = useState(0);
  const [readStarted, setReadStarted] = useState(0);
  const [error, fail] = useState<unknown>();
  const [connection, change] = useState<Connection | 'connecting'>('connecting');
  const refresh = useRef(() => {});
  const current = useRef(snapshot);
  useEffect(() => {
    if (current.current?.synchronizedAt === 0) {
      current.current = { ...current.current, synchronizedAt: performance.now() };
      setSnapshot(current.current);
      tick(performance.now());
    }
    const walletAllowed = org.role === 'OWNER' || org.role === 'TRADER';
    const access = walletAccess(user.id, org.id, id, () => sessionStorage);
    function denyWallet(error: ApiError) {
      current.current = undefined;
      setSnapshot(undefined);
      fail(error);
      scheduler.stop();
      subscription.stop();
    }
    function notifications() {
      void cache.invalidateQueries({ queryKey: ['notifications', user.id, org.id] });
    }
    const scheduler = createRefreshScheduler(
      window,
      async (signal) => {
        const start = performance.now();
        const pair = new AbortController();
        const request = AbortSignal.any([signal, pair.signal, AbortSignal.timeout(8000)]);
        const [card, wallet] = await Promise.all([
          readAuction(api, id, request),
          walletAllowed
            ? access.read(api, request, denyWallet, () => location.reload())
            : undefined,
        ]).catch((error: unknown) => {
          // Не оставляем вторую половину снимка за пределами цикла чтения.
          pair.abort();
          throw error;
        });
        if (signal.aborted) throw signal.reason;
        access.verified();
        const end = performance.now();
        const active = mergeSnapshot(current.current, {
          card,
          wallet,
          synchronizedAt: (start + end) / 2,
        });
        current.current = active;
        setReadStarted(start);
        setSnapshot(active);
        tick(end);
        fail(undefined);
        subscription.verified(active.card.status === 'PUBLISHED');
        const left = remaining(active, end);
        return {
          auction: active.card.version,
          wallet: active.wallet?.version,
          nextMs:
            active.card.phase === 'SETTLING' ? 1000 : left === null ? undefined : left * 1000 + 100,
        };
      },
      (e) => {
        fail(e);
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
          current.current = undefined;
          setSnapshot(undefined);
        }
      },
    );
    function synchronize() {
      notifications();
      void scheduler.refresh();
    }
    const subscription = subscribe(id, org.id, {
      connection(mode) {
        change(mode);
        if (mode !== 'offline') notifications();
        scheduler.connect(mode);
      },
      auction: scheduler.auctionChanged,
      wallet(version) {
        if (walletAllowed) scheduler.walletChanged(version);
      },
      notifications,
      focus: synchronize,
    });
    refresh.current = synchronize;
    const interval = window.setInterval(() => tick(performance.now()), 500);
    return () => {
      refresh.current = () => {};
      scheduler.stop();
      subscription.stop();
      window.clearInterval(interval);
    };
  }, [id, org.id, org.role, user.id, api, cache]);
  const seconds = snapshot ? remaining(snapshot, now) : null;
  useEffect(() => {
    if (seconds === 0) refresh.current();
  }, [seconds]);
  return { snapshot, error, connection, seconds, readStarted, refresh: () => refresh.current() };
}
