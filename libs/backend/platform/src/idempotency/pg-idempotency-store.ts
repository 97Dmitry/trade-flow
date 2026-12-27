import { isUUID } from "class-validator";
import type { EntityManager } from "typeorm";
import {
  ReceiptError,
  type CommandKey,
  type CommandReceipt,
  type StoredResult,
} from "./command-receipt";

/** Вызов только внутри транзакции и после проверки полномочий текущего пользователя. */
export class PgIdempotencyStore {
  async execute<T extends object, F extends object>(
    manager: EntityManager,
    command: CommandKey,
    apply: () => Promise<StoredResult<T>>,
    rejection: (error: unknown) => StoredResult<F> | undefined,
  ): Promise<CommandReceipt<T | F>> {
    if (!manager.queryRunner?.isTransactionActive) throw new Error("Command transaction required");

    const { actorId, orgId, operation, fingerprint, policy } = command;
    const key = command.key?.toLowerCase();

    if (key === undefined) {
      if (policy.required)
        throw new ReceiptError("MISSING_IDEMPOTENCY_KEY", "Нужен Idempotency-Key");

      return { ...(await this.applyCommand(manager, apply, rejection)), replayed: false };
    }

    if (!isUUID(key))
      throw new ReceiptError("INVALID_IDEMPOTENCY_KEY", "Idempotency-Key: ожидается UUID");

    const scope = [orgId, actorId, operation, key];
    const target =
      orgId === null
        ? "(actor_id, operation, key) WHERE org_id IS NULL"
        : "(org_id, actor_id, operation, key)";
    // Конкурирующий INSERT ждёт владельца ключа. Истёкший ключ заменяет ровно один запрос.
    const [claim] = await manager.query<{ id: string }[]>(
      `
        INSERT INTO idempotency_keys (
          org_id,
          actor_id,
          operation,
          key,
          fingerprint,
          http_status,
          expires_at
        )
        VALUES (
          $1,
          $2,
          $3,
          $4,
          $5,
          0,
          CASE
            WHEN $6 THEN 'infinity'::timestamptz
            ELSE clock_timestamp() + interval '24 hours'
          END
        )
        ON CONFLICT ${target} DO UPDATE
        SET
          fingerprint = excluded.fingerprint,
          http_status = 0,
          created_at = clock_timestamp(),
          expires_at = excluded.expires_at
        WHERE NOT $6
          AND idempotency_keys.expires_at <= clock_timestamp()
        RETURNING id
      `,
      [...scope, fingerprint, policy.retention === "permanent"],
    );

    if (!claim) {
      const [saved] = await manager.query<
        { fingerprint: string; http_status: number; result_json: T | F }[]
      >(
        `
          SELECT fingerprint, http_status, result_json
          FROM idempotency_keys
          WHERE org_id IS NOT DISTINCT FROM $1
            AND actor_id = $2
            AND operation = $3
            AND key = $4
        `,
        scope,
      );
      if (!saved?.http_status) throw new Error("Missing command receipt");
      if (saved.fingerprint !== fingerprint)
        throw new ReceiptError("IDEMPOTENCY_CONFLICT", "Ключ уже использован для другой команды");

      return { status: saved.http_status, body: saved.result_json, replayed: true };
    }

    const result = await this.applyCommand(manager, apply, rejection);

    await this.saveResult(manager, claim.id, result.status, result.body);

    return { ...result, replayed: false };
  }

  // Ключ определяет хранение ответа. Откат и формат бизнес-отказа одинаковы и без ключа.
  private async applyCommand<T extends object, F extends object>(
    manager: EntityManager,
    apply: () => Promise<StoredResult<T>>,
    rejection: (error: unknown) => StoredResult<F> | undefined,
  ): Promise<StoredResult<T | F>> {
    await manager.query("SAVEPOINT command_body");

    try {
      return await apply();
    } catch (error) {
      const refusal = rejection(error);
      if (!refusal) throw error;
      await manager.query("ROLLBACK TO SAVEPOINT command_body");

      return refusal;
    }
  }

  async saveResult(manager: EntityManager, id: string, status: number, body: object) {
    const [, count] = await manager.query(
      `
        UPDATE idempotency_keys
        SET http_status = $2, result_json = $3
        WHERE id = $1
          AND http_status = 0
      `,
      [id, status, JSON.stringify(body)],
    );
    if (count !== 1) throw new Error("Command receipt not saved");
  }
}
