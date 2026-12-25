import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as amqplib from 'amqplib';
import { randomUUID } from 'crypto';
import { AuditEventDto, AuditEventType } from '@sis/shared-dtos';

/**
 * Publishes audit events for security-relevant actions in this service
 * (enrollment created, enrollment dropped) to the shared audit
 * exchange, consumed by the Audit & Logging Service. Identical
 * implementation to identity's copy of this file — see that file for
 * the full rationale on the fire-and-forget tradeoff below.
 *
 * Deliberately fire-and-forget with a logged warning on failure rather
 * than throwing: a RabbitMQ outage should not block a student from
 * enrolling or dropping a course. The tradeoff (an audit gap during an
 * outage) is accepted here and should be called out explicitly in the
 * STRIDE threat model under Repudiation, with monitoring/alerting on
 * publish failures as the compensating control.
 */
@Injectable()
export class AuditPublisherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuditPublisherService.name);
  private connection: amqplib.ChannelModel | null = null;
  private channel: amqplib.Channel | null = null;
  private connecting: Promise<void> | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  private readonly exchange = process.env.RABBITMQ_AUDIT_EXCHANGE ?? 'sis.audit';
  private readonly queue = process.env.RABBITMQ_AUDIT_QUEUE ?? 'audit.events';

  async onModuleInit(): Promise<void> {
    await this.connect();
  }

  private connect(): Promise<void> {
    if (this.connecting) return this.connecting;
    this.connecting = this.connectOnce().finally(() => {
      this.connecting = null;
      if (!this.channel && !this.stopping) this.scheduleRetry();
    });
    return this.connecting;
  }

  private scheduleRetry(): void {
    if (this.stopping || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, 5000);
  }

  private async connectOnce(): Promise<void> {
    let connection: amqplib.ChannelModel | null = null;
    try {
      connection = await amqplib.connect(
        process.env.RABBITMQ_URL ?? 'amqp://localhost:5672',
        { timeout: 10000 },
      );
      if (this.stopping) {
        await connection.close();
        return;
      }
      this.connection = connection;
      const currentConnection = connection;
      connection.on('error', (err) => this.logger.error('RabbitMQ connection error', err));
      connection.on('close', () => this.connectionLost(currentConnection));
      const channel = await connection.createChannel();
      channel.on('error', (err) => this.logger.error('RabbitMQ publisher channel error', err));
      channel.on('close', () => this.connectionLost(currentConnection));
      await channel.assertExchange(this.exchange, 'topic', { durable: true });
      await channel.assertExchange(`${this.exchange}.dlx`, 'fanout', { durable: true });
      await channel.assertQueue(`${this.queue}.dead-letter`, { durable: true });
      await channel.bindQueue(`${this.queue}.dead-letter`, `${this.exchange}.dlx`, '');
      await channel.assertQueue(this.queue, {
        durable: true,
        deadLetterExchange: `${this.exchange}.dlx`,
      });
      await channel.bindQueue(this.queue, this.exchange, '#');
      if (this.stopping || this.connection !== connection) {
        await connection.close().catch((err: Error) => this.logger.debug(`RabbitMQ connection already closed: ${err.message}`));
        return;
      }
      this.channel = channel;
    } catch (err) {
      this.logger.error('Failed to connect to RabbitMQ for audit publishing', err as Error);
      if (connection) {
        if (this.connection === connection) this.connection = null;
        await connection.close().catch((closeErr: Error) => this.logger.debug(`RabbitMQ connection already closed: ${closeErr.message}`));
      }
    }
  }

  private connectionLost(connection: amqplib.ChannelModel): void {
    if (this.connection !== connection) return;
    this.connection = null;
    this.channel = null;
    if (!this.stopping) {
      this.logger.warn('RabbitMQ audit publisher disconnected; retrying');
      this.scheduleRetry();
    }
    void connection.close().catch((err: Error) => this.logger.debug(`RabbitMQ connection already closed: ${err.message}`));
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    await this.connecting;
    const connection = this.connection;
    this.connection = null;
    this.channel = null;
    if (connection) await connection.close();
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
      sourceService: 'enrollment',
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
        eventType, // routing key = event type, e.g. "login.success"
        Buffer.from(JSON.stringify(event)),
        { persistent: true, contentType: 'application/json' },
      );
    } catch (err) {
      this.logger.error(`Failed to publish audit event ${eventType}`, err as Error);
    }
  }
}
