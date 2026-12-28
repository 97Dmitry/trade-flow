import { AppDataSource } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import { normalizeEmail, type NewUser, type SessionPayload } from "./application";
import { issue, insertUser } from "./infrastructure";

export { hashPassword } from "./infrastructure";

// Отзыв сессии и подтверждение выдачи упорядочиваются той же транзакцией.
export async function lockDemoSession(m: EntityManager, sessionId: string, actorId: string) {
  if (!m.queryRunner?.isTransactionActive) throw new Error("Demo transaction required");

  const [active] = await m.query<{ id: string }[]>(
    `
      SELECT s.id
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND u.id = $2
        AND s.revoked_at IS NULL AND s.csrf_token IS NOT NULL
        AND s.expires_at > clock_timestamp() AND u.status = 'active'
      FOR SHARE OF s
    `,
    [sessionId, actorId],
  );
  if (!active) throw new Error("Inactive demo session");
}

export async function createDemoSession(
  userId: string,
  ttlHours = 1,
  manager: EntityManager = AppDataSource.manager,
): Promise<SessionPayload> {
  if (!Number.isInteger(ttlHours) || ttlHours < 1 || ttlHours > 12) {
    throw new RangeError("Invalid session lifetime");
  }

  const session = await issue(manager, userId, ttlHours, {});
  if (!session) throw new Error("Inactive or missing demo user");

  return session;
}

export async function createDemoUser(manager: EntityManager, input: NewUser): Promise<string> {
  const user = await insertUser(manager, { ...input, email: normalizeEmail(input.email) });
  if (!user) throw new Error("Demo identity collision");

  return user.id;
}

export async function findUserIdByEmail(
  manager: EntityManager,
  email: string,
): Promise<string | null> {
  const [user] = await manager.query<{ id: string }[]>(
    "SELECT id FROM users WHERE email_normalized = $1",
    [normalizeEmail(email)],
  );

  return user?.id ?? null;
}
