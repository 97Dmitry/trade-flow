import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { FastifyRequest } from 'fastify';

export interface CurrentOrganization {
  id: string;
  name: string;
  role: string;
}

export const CurrentOrganization = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): CurrentOrganization | null => {
    const request = ctx
      .switchToHttp()
      .getRequest<FastifyRequest & { organization?: CurrentOrganization }>();
    return request.organization ?? null;
  },
);
