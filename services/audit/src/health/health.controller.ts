import { Controller, Get, Logger, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditConsumerService } from '../audit/audit-consumer.service';

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    private readonly consumer: AuditConsumerService,
    private readonly dataSource: DataSource,
  ) {}

  @Get()
  check() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    if (!this.consumer.isReady()) {
      throw new ServiceUnavailableException('Audit consumer is not connected');
    }
    try {
      await this.dataSource.query('SELECT 1');
    } catch (err) {
      this.logger.error('Audit readiness database check failed', err as Error);
      throw new ServiceUnavailableException('Audit database is unavailable');
    }
    return { status: 'ok' };
  }
}
