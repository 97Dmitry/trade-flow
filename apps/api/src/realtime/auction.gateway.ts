import { Injectable } from '@nestjs/common';
import type { Server, Socket } from 'socket.io';
import { isUUID } from 'class-validator';
import { SessionService, sessionToken } from '../auth';
import { RealtimeAccess, type Access } from './realtime-access';
import { AuctionQueries } from '../auction';
import type { EventPublisher } from '../outbox';

type Subscription = { organizationId: string; auctionId?: string };
type Ack = (result: { ok: boolean; code?: string }) => void;

@Injectable()
export class AuctionGateway implements EventPublisher {
  private io?: Server;
  private timer?: NodeJS.Timeout;
  private clients = new Map<Socket, Subscription | undefined>();
  constructor(
    private sessions: SessionService,
    private access: RealtimeAccess,
    private auctions: AuctionQueries,
  ) {}

  setIo(io: Server) {
    this.io = io;
    io.use(async (socket, next) => {
      try {
        const token = sessionToken(socket.handshake.headers.cookie);
        const session = token && (await this.sessions.validate(token));
        if (session) {
          socket.data.userId = session.user_id;
          socket.data.sessionId = session.id;
          return next();
        }
      } catch {
        /* Отказ при недоступной БД. */
      }
      next(new Error('UNAUTHENTICATED'));
    });
    io.on('connection', (socket) => {
      this.clients.set(socket, undefined);
      socket.on('disconnect', () => this.clients.delete(socket));
      let revision = 0;
      socket.on('auction.unsubscribe', () => {
        revision++;
        if (socket.connected) this.clients.set(socket, undefined);
      });
      for (const event of ['auction.subscribe', 'org.subscribe']) {
        socket.on(event, async (input: Subscription, ack?: Ack) => {
          const reply = typeof ack === 'function' ? ack : () => {};
          try {
            if (
              !isUUID(input?.organizationId) ||
              (event === 'auction.subscribe' && !isUUID(input?.auctionId))
            )
              return reply({ ok: false, code: 'VALIDATION_ERROR' });
            const attempt = ++revision;
            const target: Subscription = { organizationId: input.organizationId.toLowerCase() };
            if (event === 'auction.subscribe') {
              const auction = await this.auctions.getAuction(input.auctionId!);
              if (!auction?.published_at) return reply({ ok: false, code: 'NOT_FOUND' });
              target.auctionId = auction.id;
            }
            const roles = await this.access.check([
              { sessionId: socket.data.sessionId, organizationId: target.organizationId },
            ]);
            if (!roles.has(0) || !socket.connected || attempt !== revision)
              return reply({ ok: false, code: 'FORBIDDEN' });
            this.clients.set(socket, target);
            reply({ ok: true });
          } catch {
            reply({ ok: false, code: 'RETRYABLE' });
          }
        });
      }
    });
    this.timer = setInterval(
      () =>
        this.send(
          () => true,
          () => {},
        ),
      5000,
    );
  }
  onModuleDestroy() {
    clearInterval(this.timer);
    this.io?.disconnectSockets(true);
  }
  private async send(
    matches: (sub: Subscription | undefined, socket: Socket) => boolean,
    deliver: (s: Socket, role: Access) => void,
  ) {
    const selected = [...this.clients].filter(([socket, sub]) => matches(sub, socket));
    if (!selected.length) return;
    const roles = await this.access
      .check(
        selected.map(([socket, sub]) => ({
          sessionId: socket.data.sessionId,
          organizationId: sub?.organizationId,
        })),
      )
      .catch(() => new Map<number, Access>());
    selected.forEach(([socket, sub], i) => {
      if (!socket.connected || this.clients.get(socket) !== sub) return;
      const role = roles.get(i);
      if (!role) socket.disconnect(true);
      else deliver(socket, role);
    });
  }
  publishToAuctionRoom(id: string, event: string, data: Record<string, unknown>) {
    const { eventId, version, reason, amountMinor, bidCount, endsAt, status, occurredAt } = data;
    this.send(
      (sub) => sub?.auctionId === id,
      (s) =>
        s.emit(event, {
          eventId,
          auctionId: id,
          version,
          reason,
          amountMinor,
          bidCount,
          endsAt,
          status,
          occurredAt,
        }),
    );
  }
  publishToOrgRoom(id: string, event: string, data: Record<string, unknown>) {
    this.send(
      (sub) => sub?.organizationId === id,
      (s, role) => {
        if (event === 'wallet.changed' && ['OWNER', 'TRADER'].includes(role))
          s.emit(event, { eventId: data.eventId, version: data.version });
      },
    );
  }
  publishToUser(id: string, event: string, data: Record<string, unknown>) {
    this.send(
      (sub, s) => !!sub && sub.organizationId === data.orgId && s.data.userId === id,
      (s) => s.emit(event, { eventId: data.eventId }),
    );
  }
}
