import { BadRequestException, ConflictException, HttpException, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { createHash, randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { UnitOfWork } from './unit-of-work';
import { current } from '../telemetry';

export interface Command {
  actorId: string;
  orgId: string | null;
  key?: string;
  requestId?: string;
  operation: string;
  method: 'POST' | 'PATCH';
  path: string;
  body: object;
  status: number;
  authorize?: (manager: EntityManager) => Promise<void>;
}

function fingerprint(command: Command) {
  const { method, path, body } = command;
  const canonical = JSON.stringify([method, path, body], (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, value[k]]),
        )
      : value,
  );
  return createHash('sha256').update(canonical).digest('hex');
}

@Injectable()
export class IdempotencyService {
  constructor(private readonly unit: UnitOfWork) {}

  execute<T extends object>(command: Command, apply: (manager: EntityManager) => Promise<T>) {
    const { actorId, orgId, operation, status } = command;
    const key = command.key?.toLowerCase();
    if (key !== undefined && !isUUID(key))
      throw new BadRequestException('Idempotency-Key: ожидается UUID');
    if (
      !key &&
      ['PLACE_BID', 'CREATE_AUCTION', 'PUBLISH_AUCTION', 'CANCEL_AUCTION'].includes(operation)
    ) {
      throw new BadRequestException({
        code: 'MISSING_IDEMPOTENCY_KEY',
        message: 'Нужен Idempotency-Key',
      });
    }
    const hash = fingerprint(command);
    return this.unit.run(async (manager) => {
      await command.authorize?.(manager);
      if (!key) return { status, body: await apply(manager), replayed: false };

      const scope = [orgId, actorId, operation, key];
      // Под уникальным индексом только один запрос получит право выполнить команду.
      const target =
        orgId === null
          ? '(actor_id,operation,key) WHERE org_id IS NULL'
          : '(org_id,actor_id,operation,key)';
      const [claim] = await manager.query<{ id: string }[]>(
        `
        INSERT INTO idempotency_keys(org_id,actor_id,operation,key,fingerprint,http_status,expires_at)
        VALUES ($1,$2,$3,$4,$5,0,CASE WHEN $3='PLACE_BID' THEN 'infinity'::timestamptz ELSE clock_timestamp()+interval '24 hours' END)
        ON CONFLICT ${target} DO UPDATE SET fingerprint=excluded.fingerprint, http_status=0,
          created_at=clock_timestamp(),expires_at=excluded.expires_at
        WHERE idempotency_keys.expires_at<=clock_timestamp() AND idempotency_keys.operation<>'PLACE_BID'
        RETURNING id`,
        [...scope, hash],
      );
      if (!claim) {
        const [saved] = await manager.query<
          { fingerprint: string; http_status: number; result_json: T }[]
        >(
          `SELECT fingerprint,http_status,result_json FROM idempotency_keys
           WHERE org_id IS NOT DISTINCT FROM $1 AND actor_id=$2 AND operation=$3 AND key=$4`,
          scope,
        );
        if (!saved?.http_status) throw new Error('Missing command receipt');
        if (saved.fingerprint !== hash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'Ключ уже использован для другой команды',
          });
        }
        return { status: saved.http_status, body: saved.result_json, replayed: true };
      }

      await manager.query('SAVEPOINT command_body');
      let result;
      try {
        result = { status, body: await apply(manager), replayed: false };
      } catch (error) {
        if (!(error instanceof HttpException) || ![409, 422].includes(error.getStatus()))
          throw error;
        await manager.query('ROLLBACK TO SAVEPOINT command_body');
        const response = error.getResponse();
        const body = {
          code: 'INVALID_TRANSITION',
          message: error.message,
          ...(typeof response === 'object' ? response : {}),
          requestId: command.requestId ?? current.getStore()?.requestId ?? randomUUID(),
        };
        result = { status: error.getStatus(), body, replayed: false };
      }
      await this.saveResult(manager, claim.id, result.status, result.body);
      return result;
    });
  }

  async saveResult(manager: EntityManager, id: string, status: number, body: object) {
    const [, count] = await manager.query(
      'UPDATE idempotency_keys SET http_status=$2,result_json=$3 WHERE id=$1 AND http_status=0',
      [id, status, JSON.stringify(body)],
    );
    if (count !== 1) throw new Error('Command receipt not saved');
  }
}
