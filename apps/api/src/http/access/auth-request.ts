import type { FastifyRequest } from 'fastify';
import type { MembershipRole } from '@tradeflow/organization';

export interface AuthRequest extends FastifyRequest {
  user?: { id: string; email: string; displayName: string };
  sessionId?: string;
  csrfToken?: string;
  organization?: { id: string; name: string; role: MembershipRole };
}
