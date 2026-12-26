import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { AuctionEntity } from '../entities/auction.entity';
import { IdempotencyService } from '../../core';
import { lockMembership } from '../../organization';
import { PublishAuctionDTO } from '../dto/publish-auction.dto';
import { CancelAuctionDTO } from '../dto/cancel-auction.dto';
import { EditAuctionDTO } from '../dto/edit-auction.dto';
import { CreateAuctionDTO } from '../dto/create-auction.dto';
import { AuditService } from '../../audit';
import { TimeService } from '../../core';
import { MAX_PRICE_MINOR } from '../../common/constants';

import { Trading, lockedAuction } from './trading';
import { conflict, validatePrice } from './auction-errors';
import { project } from '../rdo/project';
@Injectable()
export class AuctionService {
  constructor(
    private commands: IdempotencyService,
    private audit: AuditService,
    private time: TimeService,
    private trading: Trading,
  ) {}
  execute(
    actorId: string,
    orgId: string,
    key: string | undefined,
    cmd:
      | { kind: 'CREATE_AUCTION'; body: CreateAuctionDTO }
      | { kind: 'EDIT_AUCTION'; id: string; body: EditAuctionDTO }
      | { kind: 'PUBLISH_AUCTION'; id: string; body: PublishAuctionDTO }
      | { kind: 'CANCEL_AUCTION'; id: string; body: CancelAuctionDTO },
  ) {
    const id = cmd.kind === 'CREATE_AUCTION' ? '' : cmd.id.toLowerCase();
    const suffix =
      cmd.kind === 'PUBLISH_AUCTION' ? '/publish' : cmd.kind === 'CANCEL_AUCTION' ? '/cancel' : '';
    return this.commands.execute(
      {
        actorId,
        orgId,
        key,
        operation: cmd.kind,
        body: cmd.body,
        method: cmd.kind === 'EDIT_AUCTION' ? 'PATCH' : 'POST',
        status: id ? 200 : 201,
        path: id ? '/auctions/' + id + suffix : '/auctions',
        authorize: (m) => lockMembership(m, actorId, orgId, ['OWNER', 'MANAGER']),
      },
      async (m) => {
        const a = id
          ? await lockedAuction(m, id)
          : m.create(AuctionEntity, {
              seller_org_id: orgId,
              creator_id: actorId,
              status: 'DRAFT',
              version: 1,
              bid_count: 0,
            });
        if (a.seller_org_id !== orgId) throw new NotFoundException();
        if (cmd.kind !== 'CREATE_AUCTION' && a.version !== cmd.body.expectedVersion)
          conflict('VERSION_CONFLICT', 'Версия лота изменилась', { version: a.version });
        const t = await this.time.now(m);
        if (cmd.kind === 'CANCEL_AUCTION') {
          if (!['DRAFT', 'PUBLISHED'].includes(a.status))
            conflict('INVALID_TRANSITION', 'Лот уже закрыт');
          if (a.ends_at && t >= a.ends_at) conflict('BIDDING_CLOSED', 'Торги закончились');
          if (a.bid_count) conflict('HAS_BIDS', 'Есть принятые ставки');
          a.status = 'CANCELLED';
          a.cancellation_reason = cmd.body.reason;
        } else {
          if (a.status !== 'DRAFT')
            conflict('INVALID_TRANSITION', 'Лот уже опубликован или отменён');
          if (cmd.kind === 'PUBLISH_AUCTION') this.publish(a, t);
          else await this.fill(m, a, cmd.body);
        }
        if (id) a.version++;
        const saved = await m.save(AuctionEntity, a);
        await this.audit.log(
          {
            actorId,
            orgId,
            requestId: null,
            action: cmd.kind,
            entityType: 'auction',
            entityId: saved.id,
            changes: { ...cmd.body },
          },
          m,
        );
        if (saved.published_at && (saved.status === 'PUBLISHED' || saved.status === 'CANCELLED'))
          await this.trading.changed(m, saved, saved.status, t);
        return project(saved, t);
      },
    );
  }
  private async fill(m: EntityManager, a: AuctionEntity, b: CreateAuctionDTO | EditAuctionDTO) {
    if (
      b.categoryId &&
      !(await m.query('SELECT id FROM categories WHERE id=$1', [b.categoryId])).length
    )
      throw new BadRequestException('Категория не найдена');
    if (b.startMinor !== undefined) validatePrice(b.startMinor);
    if (b.stepMinor !== undefined) validatePrice(b.stepMinor);
    a.title = b.title ?? a.title;
    a.description = b.description ?? a.description ?? null;
    a.category_id = b.categoryId ?? a.category_id ?? null;
    a.unit = b.unit ?? a.unit ?? null;
    a.city = b.city ?? a.city ?? null;
    a.quantity = b.quantity ?? a.quantity ?? null;
    a.start_minor = b.startMinor ?? a.start_minor ?? null;
    a.step_minor = b.stepMinor ?? a.step_minor ?? null;
    a.duration_seconds = b.durationSeconds ?? a.duration_seconds ?? null;
    if (b.startsAt !== undefined) a.starts_at = b.startsAt === 'now' ? null : new Date(b.startsAt);
  }
  private publish(a: AuctionEntity, t: Date) {
    if (
      !a.description ||
      !a.category_id ||
      !a.city ||
      !a.unit ||
      !a.quantity ||
      !a.start_minor ||
      !a.step_minor ||
      !a.duration_seconds
    )
      conflict('INVALID_TRANSITION', 'Заполните все поля лота');
    if (BigInt(a.start_minor) + BigInt(a.step_minor) > MAX_PRICE_MINOR)
      conflict('PRICE_LIMIT_REACHED', 'Цена с шагом превышает лимит');
    const start = a.starts_at ?? t;
    if (start < t || +start > +t + 30 * 86400000)
      throw new UnprocessableEntityException({
        code: 'INVALID_SCHEDULE',
        message: 'Укажите начало в ближайшие 30 суток',
      });
    a.status = 'PUBLISHED';
    a.published_at = t;
    a.starts_at = start;
    a.initial_ends_at = a.ends_at = new Date(+start + a.duration_seconds * 1000);
    a.hard_ends_at = new Date(+a.ends_at + 600000);
  }
}
