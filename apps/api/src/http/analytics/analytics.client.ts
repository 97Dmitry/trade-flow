import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { SignJWT } from "jose";
import { Ajv } from "ajv";
import addFormats from "ajv-formats";
import type { Schema } from "@tradeflow/contracts";
import type { AuthRequest } from "../access/auth-request";
import { schemas } from "./contract.generated";

const unavailable = () =>
  new ServiceUnavailableException({
    code: "ANALYTICS_UNAVAILABLE",
    message: "Аналитика временно недоступна",
  });
const operations = {
  summary: "AnalyticsSummary",
  turnover: "Turnover",
  activity: "Activity",
  history: "PriceHistory",
} as const;
type Operation = keyof typeof operations;
type Report<T extends Operation> = Schema[(typeof operations)[T]];

@Injectable()
export class AnalyticsClient {
  private readonly ajv = new Ajv({ strict: true });

  constructor() {
    addFormats(this.ajv);
    for (const [key, schema] of Object.entries(schemas)) this.ajv.addSchema(schema, key);
  }

  async read<T extends Operation>(
    req: AuthRequest,
    op: T,
    query: object,
    id?: string,
  ): Promise<Report<T>> {
    const {
      ANALYTICS_ENABLED,
      ANALYTICS_URL,
      ANALYTICS_KEY,
      ANALYTICS_GENERATION: generation,
    } = process.env;
    if (ANALYTICS_ENABLED !== "true" || !ANALYTICS_KEY || !generation || !ANALYTICS_URL)
      throw unavailable();

    const token = await new SignJWT({ org: req.organization!.id, operation: op, generation })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("tradeflow-api")
      .setSubject(req.user!.id)
      .setAudience("analytics")
      .setIssuedAt()
      .setExpirationTime("15s")
      .sign(new TextEncoder().encode(ANALYTICS_KEY));
    const path = op === "history" ? `auctions/${id}/price-history` : op;
    const url = new URL("/analytics/" + path, ANALYTICS_URL);
    for (const [key, value] of Object.entries(query))
      if (value !== undefined) url.searchParams.set(key, String(value));

    try {
      const response = await fetch(url, {
        headers: { authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.any([req.signal, AbortSignal.timeout(4200)]),
      });

      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 404 && op === "history") throw new NotFoundException();
        if (response.status === 400) throw new BadRequestException("Неверный период или фильтры");
        throw unavailable();
      }

      const body: unknown = await response.json();
      // Reject extra properties as well as missing fields. Never forward a raw internal DTO.
      const valid = this.ajv.getSchema<Report<T>>(operations[op]);
      if (!valid || valid(body) !== true) throw unavailable();

      const report = body as Report<T>;
      if (report.meta.generation !== generation) throw unavailable();

      return report;
    } catch (e) {
      if (e instanceof BadRequestException || e instanceof NotFoundException) throw e;
      throw unavailable();
    }
  }
}
