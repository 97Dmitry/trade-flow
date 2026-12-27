import { Body, Controller, HttpCode, HttpException, Post, Req } from "@nestjs/common";
import { createHash } from "node:crypto";
import { jwtVerify } from "jose";
import type { FastifyRequest } from "fastify";
import { validQuery, validResult, type SearchError } from "@tradeflow/contracts/search";
import { FindAuctions } from "../application/find-auctions";

function failure(status: number, code: SearchError["code"]): never {
  throw new HttpException({ code }, status);
}

@Controller("internal/v1/auctions")
export class SearchController {
  constructor(private readonly find: FindAuctions) {}

  @Post("search")
  @HttpCode(200)
  async search(@Body() input: unknown, @Req() req: FastifyRequest) {
    try {
      const { payload } = await jwtVerify(
        req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1] ?? "",
        new TextEncoder().encode(process.env.SEARCH_API_KEY),
        {
          issuer: "tradeflow-api",
          subject: "catalog",
          audience: "search",
          algorithms: ["HS256"],
          requiredClaims: ["iat", "exp"],
          maxTokenAge: "20s",
        },
      );
      if (payload.digest !== createHash("sha256").update(JSON.stringify(input)).digest("hex"))
        throw Error();
    } catch {
      failure(401, "ACCESS_DENIED");
    }

    if (!validQuery(input)) failure(400, "INVALID_SEARCH");

    try {
      const result = await this.find.execute(
        input,
        AbortSignal.any([req.signal, AbortSignal.timeout(1500)]),
      );
      if (!validResult(result)) throw Error("INVALID_RESULT");

      return result;
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      if (code === "SEARCH_CURSOR_EXPIRED" || code === "SEARCH_RESTART_REQUIRED")
        failure(409, code);
      failure(503, code === "SEARCH_STALE" ? code : "SEARCH_UNAVAILABLE");
    }
  }
}
