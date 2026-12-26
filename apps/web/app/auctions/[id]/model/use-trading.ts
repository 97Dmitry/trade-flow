import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/shared/api';
import { useSession } from '@/shared/auth';
import { mergeSnapshot, remaining, type Snapshot } from './snapshot';

export function useTrading(id: string) {
  const { api, org, user } = useSession(),
    cache = useQueryClient();
  const [snapshot, setSnapshot] = useState<Snapshot>(),
    [error, fail] = useState<unknown>();
  const [connection, change] = useState<'connecting' | 'live' | 'polling' | 'offline'>(
    'connecting',
  );
  const [now, tick] = useState(() => performance.now());
  const refresh = useRef(() => {});
  useEffect(() => {
    const controller = new AbortController(),
      { signal } = controller;
    const socket = io({
      transports: ['websocket'],
      autoConnect: false,
      reconnectionDelayMax: 2000,
    });
    const walletAllowed = org.role === 'OWNER' || org.role === 'TRADER';
    let active: Snapshot | undefined,
      target = 0,
      balance = 0n,
      reading = false,
      dirty = false,
      subscribed = false,
      ready = false;
    let timer: number | undefined, ackTimer: number | undefined, reconnectTimer: number | undefined;
    function schedule(ms: number) {
      window.clearTimeout(timer);
      if (!signal.aborted) timer = window.setTimeout(read, ms);
    }
    async function read() {
      if (signal.aborted || !navigator.onLine || !ready) return;
      if (reading) {
        dirty = true;
        return;
      }
      reading = true;
      let wait = subscribed ? 15000 : 3000;
      try {
        const start = performance.now();
        const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
        const [card, wallet] = await Promise.all([
          api('get', '/auctions/{id}', { params: { id }, signal: requestSignal }),
          walletAllowed ? api('get', '/wallet', { signal: requestSignal }) : undefined,
        ]);
        if (signal.aborted) return;
        active = mergeSnapshot(active, {
          card,
          wallet,
          synchronizedAt: (start + performance.now()) / 2,
        });
        tick(performance.now());
        setSnapshot(active);
        fail(undefined);
        // После принудительного закрытия сервером Socket.IO отключает автоповтор.
        // Возобновляем соединение только после успешной проверки прав через REST.
        if (!socket.active && !socket.connected && reconnectTimer === undefined) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = undefined;
            if (navigator.onLine && !socket.active) socket.connect();
          }, 1000);
        }
        const left = remaining(active, performance.now());
        if (left !== null) wait = Math.min(wait, left * 1000 + 100);
        if (
          card.version < target ||
          (wallet && BigInt(wallet.version) < balance) ||
          card.phase === 'SETTLING'
        )
          wait = 1000;
      } catch (e) {
        if (signal.aborted) return;
        fail(e);
        wait = 3000;
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
          setSnapshot(undefined);
          active = undefined;
          void cache.invalidateQueries({ queryKey: ['session'] });
        }
      } finally {
        reading = false;
        schedule(dirty ? 50 : wait);
        dirty = false;
      }
    }
    function synchronize() {
      if (signal.aborted) return;
      void cache.invalidateQueries({ queryKey: ['notifications', org.id, user.id] });
      schedule(0);
    }
    function fallback() {
      if (signal.aborted) return;
      ready = true;
      subscribed = false;
      change(navigator.onLine ? 'polling' : 'offline');
      schedule(0);
    }
    socket.on('auction.changed', ({ version, auctionId }) => {
      if (id === auctionId && version > (active?.card.version ?? 0)) {
        target = Math.max(target, version);
        if (ready) schedule(50);
      }
    });
    socket.on('wallet.changed', ({ version }) => {
      if (!walletAllowed || !/^\d+$/.test(version)) return;
      if (BigInt(version) > balance) balance = BigInt(version);
      if (ready && balance > BigInt(active?.wallet?.version ?? 0)) schedule(50);
    });
    socket.on('notifications.changed', synchronize);
    socket.on('connect', () => {
      window.clearTimeout(ackTimer);
      socket
        .timeout(1800)
        .emit(
          'auction.subscribe',
          { auctionId: id, organizationId: org.id },
          (err: Error | null, reply?: { ok: boolean }) => {
            if (signal.aborted) return;
            if (err || !reply?.ok) return fallback();
            ready = subscribed = true;
            change('live');
            synchronize();
          },
        );
    });
    socket.on('disconnect', fallback).on('connect_error', fallback);
    function offline() {
      socket.disconnect();
      fallback();
    }
    function online() {
      fallback();
      socket.connect();
      synchronize();
    }
    refresh.current = synchronize;
    window.addEventListener('focus', synchronize);
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    const interval = window.setInterval(() => tick(performance.now()), 500);
    ackTimer = window.setTimeout(fallback, 2000);
    if (navigator.onLine) socket.connect();
    else offline();
    return () => {
      controller.abort();
      socket.disconnect();
      window.clearInterval(interval);
      window.clearTimeout(timer);
      window.clearTimeout(ackTimer);
      window.clearTimeout(reconnectTimer);
      window.removeEventListener('focus', synchronize);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
    };
  }, [id, org.id, org.role, user.id, api, cache]);
  const seconds = snapshot ? remaining(snapshot, now) : null;
  useEffect(() => {
    if (seconds === 0) refresh.current();
  }, [seconds]);
  return { snapshot, error, connection, seconds, refresh: () => refresh.current() };
}
