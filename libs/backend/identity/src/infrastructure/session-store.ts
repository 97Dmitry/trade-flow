import { createHash, randomBytes } from "node:crypto";
import { AppDataSource, UnitOfWork } from "@tradeflow/platform";
import type { EntityManager } from "typeorm";
import type { ActiveSession, SessionContext, SessionPayload, Sessions } from "../application/ports";

function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function issue(
  manager: EntityManager,
  userId: string,
  ttlHours: number,
  context: SessionContext,
): Promise<SessionPayload | null> {
  const token = randomBytes(32).toString("hex");
  const csrfToken = randomBytes(32).toString("hex");
  const [session] = await manager.query<{ id: string }[]>(
    `
      INSERT INTO sessions (
        user_id,
        token_hash,
        expires_at,
        csrf_token,
        ip_address,
        user_agent
      )
      SELECT id, $2, clock_timestamp() + $3::int * interval '1 hour', $4, $5, $6
      FROM users
      WHERE id = $1
        AND status = 'active'
      RETURNING id
    `,
    [
      userId,
      digest(token),
      ttlHours,
      csrfToken,
      context.ipAddress ?? null,
      context.userAgent ?? null,
    ],
  );
  if (!session) return null;

  return { sessionId: session.id, userId, token, csrfToken };
}

export class SessionStore implements Sessions {
  constructor(private readonly unit: UnitOfWork) {}

  rotate(userId: string, ttlHours: number, context: SessionContext) {
    return this.unit.run(async (manager) => {
      const session = await issue(manager, userId, ttlHours, context);

      if (session && context.previousToken) {
        await manager.query(
          `
            UPDATE sessions
            SET revoked_at = clock_timestamp()
            WHERE token_hash = $1
              AND revoked_at IS NULL
              AND expires_at > clock_timestamp()
          `,
          [digest(context.previousToken)],
        );
      }

      return session;
    });
  }

  async resolve(token: string) {
    const [session] = await AppDataSource.query<ActiveSession[]>(
      `
        SELECT
          s.id AS "sessionId",
          s.user_id AS "userId",
          s.csrf_token AS "csrfToken",
          u.email_normalized AS email,
          u.display_name AS "displayName"
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
          AND s.revoked_at IS NULL
          AND s.csrf_token IS NOT NULL
          AND s.expires_at > clock_timestamp()
          AND u.status = 'active'
      `,
      [digest(token)],
    );

    return session ?? null;
  }

  async revoke(sessionId: string) {
    await AppDataSource.query(
      `
        UPDATE sessions
        SET revoked_at = clock_timestamp()
        WHERE id = $1
          AND revoked_at IS NULL
      `,
      [sessionId],
    );
  }
}
