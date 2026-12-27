import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { AuthRequest } from "./auth-request";

export type CurrentOrganization = NonNullable<AuthRequest["organization"]>;

export const CurrentOrganization = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): CurrentOrganization | null => {
    const request = ctx.switchToHttp().getRequest<AuthRequest>();

    return request.organization ?? null;
  },
);
