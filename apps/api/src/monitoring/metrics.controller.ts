import { Controller, Get, Header, Headers, NotFoundException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../auth/decorators';
import { MetricsService } from './metrics.service';
import { metricsAccessAllowed } from './metrics-access.util';

@ApiExcludeController()
@Public()
@Controller('metrics')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async getMetrics(
    @Headers('authorization') authorization?: string,
    @Headers('x-forwarded-for') forwardedFor?: string,
    @Headers('x-real-ip') realIp?: string,
  ): Promise<string> {
    const allowed = metricsAccessAllowed({
      expectedToken: process.env.METRICS_BEARER_TOKEN,
      authorization,
      forwardedFor,
      realIp,
    });
    // 404, а не 401: снаружи не подсказываем, что здесь что-то есть
    if (!allowed) throw new NotFoundException();
    return this.metrics.register.metrics();
  }
}
