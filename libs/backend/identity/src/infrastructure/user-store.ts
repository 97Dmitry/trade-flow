import { AppDataSource } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import { type NewUser, type UserProfile, type Users } from "../application/ports";

const profile = `id, email_normalized AS email, display_name AS "displayName", status`;

export async function insertUser(
  manager: EntityManager,
  input: NewUser,
): Promise<UserProfile | null> {
  const [user] = await manager.query<UserProfile[]>(
    `
      INSERT INTO users (id, email_normalized, password_hash, display_name)
      VALUES (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4)
      ON CONFLICT (email_normalized) DO NOTHING
      RETURNING ${profile}
    `,
    [input.id ?? null, input.email, input.passwordHash, input.displayName],
  );

  return user ?? null;
}

export const users: Users = {
  insert: (input) => insertUser(AppDataSource.manager, input),
  async credentials(email) {
    const [user] = await AppDataSource.query<(UserProfile & { passwordHash: string })[]>(
      `
        SELECT ${profile}, password_hash AS "passwordHash"
        FROM users
        WHERE email_normalized = $1
      `,
      [email],
    );

    return user ?? null;
  },
};
