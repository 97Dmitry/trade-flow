import { OrganizationError } from "@tradeflow/organization";
import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus } from "@nestjs/common";
import { FastifyReply, FastifyRequest } from "fastify";
import { failure, RetryableTransactionError } from "@tradeflow/platform";
import { AuctionNotFound, AuctionRejection } from "@tradeflow/auction";
import { ReceiptError, QueryError } from "@tradeflow/platform";

interface ErrorResponse {
  code: string;
  message: string;
  requestId: string;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<FastifyReply>();
    const req = ctx.getRequest<FastifyRequest>();

    let statusCode: number;
    let message: string | string[];

    if (exception instanceof RetryableTransactionError)
      exception = new HttpException("Повторите запрос с тем же ключом", 503);

    if (exception instanceof QueryError) {
      const { code, message } = exception;

      exception = new HttpException({ code, message }, code === "EXPORT_TOO_LARGE" ? 422 : 400);
    }

    if (exception instanceof OrganizationError)
      exception = new HttpException(
        exception.message,
        { invalid: 400, forbidden: 403, missing: 404, conflict: 409 }[exception.reason],
      );
    if (exception instanceof AuctionNotFound) exception = new HttpException("Лот не найден", 404);

    if (exception instanceof AuctionRejection || exception instanceof ReceiptError) {
      const { code, message } = exception;

      exception = new HttpException(
        { code, message },
        code === "OWN_AUCTION" ? 403 : code === "IDEMPOTENCY_CONFLICT" ? 409 : 400,
      );
    }

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const response = exception.getResponse() as
        | string
        | { message: string | string[]; error?: string };

      if (typeof response === "string") {
        message = response;
      } else {
        message = response.message ?? exception.message;
      }
    } else {
      statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
      message = "Внутренняя ошибка сервера";
    }

    const codes: Record<number, string> = {
      400: "VALIDATION_ERROR",
      401: "UNAUTHENTICATED",
      403: "FORBIDDEN",
      404: "NOT_FOUND",
      409: "INVALID_TRANSITION",
      429: "RATE_LIMITED",
      503: "RETRYABLE",
    };
    const data = exception instanceof HttpException ? exception.getResponse() : null;
    if (statusCode === 429)
      res.header("Retry-After", String(60 - (Math.floor(Date.now() / 1000) % 60)));

    const body: ErrorResponse = {
      code:
        data && typeof data === "object" && "code" in data
          ? String(data.code)
          : (codes[statusCode] ?? "INTERNAL_ERROR"),
      message: Array.isArray(message) ? message.join("; ") : message,
      ...(data && typeof data === "object" && "details" in data ? { details: data.details } : {}),
      requestId: req.id,
    };

    failure(body.code);
    res.status(statusCode).send(body);
  }
}
