import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as amqplib from 'amqplib';
import { randomUUID } from 'crypto';
import { AuditEventDto, AuditEventType } from '@sis/shared-dtos';

@Injectable()
export class AuditPublisherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuditPublisherService.name);
  private connection: amqplib.ChannelModel | null = null;
  private channel: amqplib.Channel | null = null;
  private readonly exchange = process.env.RABBITMQ_AUDIT_EXCHANGE ?? 'sis.audit';

  async onModuleInit(): Promise<void> {
    try {
      this.connection = await amqplib.connect(
        process.env.RABBITMQ_URL ?? 'amqp://localhost:5672',
      );
      this.channel = await this.connection.createChannel();
      await this.channel.assertExchange(this.exchange, 'topic', {
        durable: true,
      });
    } catch (err) {
      this.logger.error('Failed to connect to RabbitMQ for audit publishing', err as Error);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
  }

  async publish(
    eventType: AuditEventType,
    fields: {
      actorUserId: string;
      subjectUserId?: string;
      metadata?: Record<string, string | number | boolean>;
      correlationId?: string;
    },
  ): Promise<void> {
    const event: AuditEventDto = {
      eventId: randomUUID(),
      eventType,
      actorUserId: fields.actorUserId,
      subjectUserId: fields.subjectUserId,
      sourceService: 'grades',
      metadata: fields.metadata,
      correlationId: fields.correlationId ?? randomUUID(),
      occurredAt: new Date().toISOString(),
    };

    if (!this.channel) {
      this.logger.warn(
        `Audit channel unavailable — dropped event ${eventType} (${event.eventId})`,
      );
      return;
    }

    try {
      this.channel.publish(
        this.exchange,
        eventType,
        Buffer.from(JSON.stringify(event)),
        { persistent: true, contentType: 'application/json' },
      );
    } catch (err) {
      this.logger.error(`Failed to publish audit event ${eventType}`, err as Error);
    }
  }
}
