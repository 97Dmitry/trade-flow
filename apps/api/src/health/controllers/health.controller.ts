import { Controller, Get } from '@nestjs/common';
import { HealthService } from '../services/health.service';
import type { LiveRDO } from '../rdo/live.rdo';
import type { ReadyRDO } from '../rdo/ready.rdo';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('live')
  async live(): Promise<LiveRDO> {
    return this.health.live();
  }

  @Get('ready')
  async ready(): Promise<ReadyRDO> {
    return this.health.ready();
  }
}
