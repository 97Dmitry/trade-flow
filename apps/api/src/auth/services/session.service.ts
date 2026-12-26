import { Injectable } from '@nestjs/common';
import { AppDataSource } from '../../data-source';
import { SessionEntity } from '../entities/session.entity';
import { TimeService } from '../../core';
import { randomBytes, createHash } from 'node:crypto';

export interface SessionPayload {
  sessionId: string;
  userId: string;
  token: string;
  csrfToken: string;
}

interface ActiveSession {
  id: string;
  user_id: string;
  csrf_token: string;
  email_normalized: string;
  display_name: string;
}

function generateCsrfToken(): string {
  return randomBytes(32).toString('hex');
}

@Injectable()
export class SessionService {
  private get repo() {
    return AppDataSource.getRepository(SessionEntity);
  }

  constructor(private readonly time: TimeService) {}

  async create(
    user: { id: string },
    ttlHours: number,
    ipAddress?: string | null,
    userAgent?: string | null,
  ): Promise<SessionPayload> {
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token).digest('hex');

    const now = await this.time.now();
    const expiresAt = new Date(now.getTime() + ttlHours * 60 * 60 * 1000);

    const csrfToken = generateCsrfToken();

    const session = this.repo.create({
      user_id: user.id,
      token_hash: tokenHash,
      expires_at: expiresAt,
      revoked_at: null,
      csrf_token: csrfToken,
      ip_address: ipAddress ?? null,
      user_agent: userAgent ?? null,
    });

    await this.repo.save(session);

    return { sessionId: session.id, userId: user.id, token, csrfToken };
  }

  async validate(token: string): Promise<ActiveSession | null> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const [session] = await AppDataSource.query<ActiveSession[]>(
      `
      SELECT s.id,s.user_id,s.csrf_token,u.email_normalized,u.display_name
      FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.csrf_token IS NOT NULL
        AND s.expires_at>clock_timestamp() AND u.status='active'`,
      [tokenHash],
    );
    return session ?? null;
  }

  async revoke(sessionId: string): Promise<void> {
    await this.repo.update({ id: sessionId }, { revoked_at: () => 'clock_timestamp()' });
  }
}
