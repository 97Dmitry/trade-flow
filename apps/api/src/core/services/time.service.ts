import { Injectable } from '@nestjs/common';
import { AppDataSource } from '../../data-source';

@Injectable()
export class TimeService {
  async now(manager = AppDataSource.manager): Promise<Date> {
    const result = await manager.query<{ now: Date }[]>(
      "SELECT date_trunc('milliseconds', clock_timestamp()) AS now",
    );
    return result[0].now;
  }
}
