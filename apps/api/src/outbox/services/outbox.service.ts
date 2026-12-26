import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { AppDataSource } from '../../data-source';
import { TimeService } from '../../core';
import { OutboxEntity } from '../entities/outbox.entity';
import type { OutboxEventInputDTO } from '../dto/outbox.dto';
import { eventContext } from '../../core/telemetry';

@Injectable()
export class OutboxService {
  constructor(private time: TimeService) {}
  async save(m: EntityManager, input: OutboxEventInputDTO) {
    const event = await m.save(OutboxEntity, {
      ...eventContext(),
      stream: input.stream,
      aggregate_id: input.aggregateId,
      version: input.version,
      payload: input.payload,
      occurred_at: input.occurredAt ?? (await this.time.now(m)),
    });
    return { eventId: event.event_id };
  }
  claim() {
    return AppDataSource.query<(OutboxEntity & { lease_token: string })[]>(`WITH candidates AS (
      SELECT event_id FROM outbox WHERE published_at IS NULL AND next_attempt_at<=statement_timestamp()
        AND (lease_until IS NULL OR lease_until<=statement_timestamp())
      ORDER BY next_attempt_at,occurred_at,event_id LIMIT 50 FOR UPDATE SKIP LOCKED
    ), leased AS (
      UPDATE outbox o SET lease_token=gen_random_uuid(),lease_until=statement_timestamp()+interval '30 seconds',
        attempts=attempts+1 FROM candidates c WHERE o.event_id=c.event_id RETURNING o.*
    ) SELECT * FROM leased ORDER BY occurred_at,version`);
  }
  async complete(id: string, token: string, success: boolean) {
    const [, count] = await AppDataSource.query(
      `UPDATE outbox SET
      published_at=CASE WHEN $3 THEN clock_timestamp() END,
      last_error=CASE WHEN NOT $3 THEN 'BROKER_UNAVAILABLE' END,
      next_attempt_at=CASE WHEN $3 THEN next_attempt_at ELSE clock_timestamp()+
        interval '1 second' * (1+random()*least(59,power(2,least(attempts,6)))) END,
      lease_token=NULL,lease_until=NULL
      WHERE event_id=$1 AND lease_token=$2 AND published_at IS NULL AND lease_until>clock_timestamp()`,
      [id, token, success],
    );
    return count === 1;
  }
}
