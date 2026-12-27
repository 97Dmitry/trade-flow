import { Controller, Get, Header, Headers, NotFoundException } from "@nestjs/common";
import { metrics } from "@tradeflow/platform";

@Controller("metrics")
export class MetricsController {
  @Get()
  @Header("Content-Type", "text/plain; version=0.0.4")
  getMetrics(@Headers("authorization") auth?: string) {
    if (!process.env.METRICS_TOKEN || auth !== `Bearer ${process.env.METRICS_TOKEN}`)
      throw new NotFoundException();

    return metrics.registry.metrics();
  }
}
