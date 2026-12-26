import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AppDataSource } from '../data-source';
import { cursorFor } from './cursor';

export class PageDTO {
  @IsOptional() @IsString() @MaxLength(1024) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
export class PeriodDTO {
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
}
export class TimedPageDTO extends PageDTO {
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
}
export class EntriesDTO extends TimedPageDTO {
  @IsOptional() @IsIn(['DEMO_CREDIT', 'HOLD', 'RELEASE', 'SETTLE']) kind?: string;
  @IsOptional() @IsUUID() auctionId?: string;
}
export class AuditQueryDTO extends TimedPageDTO {
  @IsOptional() @IsString() @MaxLength(80) action?: string;
}
export class NotificationsDTO extends PageDTO {
  @IsOptional() @IsIn(['true', 'false']) unread?: string;
}
export class LotsDTO extends PageDTO {
  @IsOptional()
  @IsIn(['SCHEDULED', 'LIVE', 'SETTLING', 'DRAFT', 'SOLD', 'UNSOLD', 'CANCELLED'])
  phase?: string;
}
export class ParticipationsDTO extends LotsDTO {
  @IsOptional() @IsIn(['WON', 'LOST', 'LEADING', 'OUTBID']) participation?: string;
}
export function period({ from, to }: PeriodDTO) {
  if (
    [from, to].some((v) => v && !/(?:Z|[+-]\d\d:\d\d)$/.test(v)) ||
    (from && to && Date.parse(from) >= Date.parse(to))
  )
    throw new BadRequestException('Укажите период с часовым поясом и началом раньше конца');
  return [from ?? null, to ?? null];
}

// SQL и порядок параметров задаёт только вызывающий модуль. sort_at остаётся внутри сервиса.
export async function page<T>(
  name: string,
  sql: string,
  params: unknown[],
  query: PageDTO,
  exporting = false,
) {
  if (exporting && (query.limit !== undefined || query.cursor !== undefined))
    throw new BadRequestException('Экспорт поддерживает только фильтры');
  const limit = exporting ? 10000 : (query.limit ?? 25);
  const cursor = cursorFor({ name, params }, query.cursor);
  const n = params.length;
  const rows = await AppDataSource.query<(T & { sort_at: Date; id: string })[]>(
    `
    SELECT * FROM (${sql}) data
    WHERE ($${n + 1}::timestamptz IS NULL OR (date_trunc('milliseconds',sort_at),id)<($${n + 1},$${n + 2}::uuid))
    ORDER BY date_trunc('milliseconds',sort_at) DESC,id DESC LIMIT $${n + 3}`,
    [...params, cursor.value ?? null, cursor.id ?? null, limit + 1],
  );
  if (exporting && rows.length > limit)
    throw new UnprocessableEntityException({
      code: 'EXPORT_TOO_LARGE',
      message: 'Более 10 000 строк. Сузьте период',
    });
  const last = rows[limit - 1];
  return {
    items: rows.slice(0, limit).map(({ sort_at, ...item }) => {
      void sort_at;
      return item as T;
    }),
    nextCursor: rows.length > limit ? cursor.encode(last.sort_at, last.id) : null,
  };
}

export function csv(rows: unknown[][]) {
  return (
    rows
      .map((row) =>
        row
          .map((cell) => {
            const text = cell instanceof Date ? cell.toISOString() : String(cell ?? '');
            const prefix = /^[\s]*[+@=-]/.test(text) && !/^-\d+$/.test(text) ? "'" : '';
            return `"${prefix}${text.replaceAll('"', '""')}"`;
          })
          .join(','),
      )
      .join('\r\n') + '\r\n'
  );
}
