import { AppDataSource } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import { normalizeEmail, type NewUser, type SessionPayload } from "./application/ports";
import { issue } from "./infrastructure/session-store";
import { insertUser } from "./infrastructure/user-store";

export { hashPassword } from "./infrastructure/password-hasher";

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
