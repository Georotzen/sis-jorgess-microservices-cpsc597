import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as amqplib from 'amqplib';
import { AuditEventDto } from '@sis/shared-dtos';
import { AuditPersistenceService } from './audit-persistence.service';

/**
 * Consumes every message published to the `sis.audit` topic exchange
 * (see identity's AuditPublisherService, and grades'/enrollment's
 * copies of the same publisher) and persists it via
 * AuditPersistenceService. This is the other half of that publisher:
 * without a consumer bound to the exchange, published events would
 * simply have nowhere to go.
 *
 * Binds with routing key `#` (everything) rather than one binding per
 * AuditEventType — this service's job is to be the durable, complete
 * record of every security-relevant event in the platform, so it must
 * never fall behind the publishers' own enum as new event types are
 * added there. A publishing service adding a new AuditEventType value
 * requires zero changes here.
 */
@Injectable()
export class AuditConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuditConsumerService.name);
  private connection: amqplib.ChannelModel | null = null;
  private channel: amqplib.Channel | null = null;
  private consuming = false;
  private connecting: Promise<void> | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  private readonly exchange = process.env.RABBITMQ_AUDIT_EXCHANGE ?? 'sis.audit';
  private readonly queue = process.env.RABBITMQ_AUDIT_QUEUE ?? 'audit.events';
  private readonly dlq = `${this.queue}.dead-letter`;

  constructor(private readonly persistence: AuditPersistenceService) {}

  async onModuleInit(): Promise<void> {
    await this.connect();
  }

  isReady(): boolean {
    return this.consuming && !this.stopping;
  }

  private connect(): Promise<void> {
    if (this.connecting) return this.connecting;
    this.connecting = this.connectOnce().finally(() => {
      this.connecting = null;
      if (!this.isReady() && !this.stopping) this.scheduleRetry();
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
      channel.on('error', (err) => this.logger.error('RabbitMQ consumer channel error', err));
      channel.on('close', () => this.connectionLost(currentConnection));
      await channel.assertExchange(this.exchange, 'topic', { durable: true });

      // Dead-letter queue: a message this service repeatedly fails to
      // process (malformed payload, persistent DB error) goes here
      // instead of being silently dropped or looping forever — an
      // audit gap must be visible/investigable, not invisible.
      await channel.assertExchange(`${this.exchange}.dlx`, 'fanout', { durable: true });
      await channel.assertQueue(this.dlq, { durable: true });
      await channel.bindQueue(this.dlq, `${this.exchange}.dlx`, '');

      await channel.assertQueue(this.queue, {
        durable: true,
        deadLetterExchange: `${this.exchange}.dlx`,
      });
      await channel.bindQueue(this.queue, this.exchange, '#');

      // Process one message at a time per consumer before acking —
      // simple backpressure so a burst of events can't be pulled into
      // memory faster than they're persisted.
      await channel.prefetch(1);

      this.channel = channel;
      await channel.consume(this.queue, (msg) => {
        if (msg) void this.handleMessage(channel, msg);
        else this.connectionLost(currentConnection);
      }, {
        noAck: false,
      });

      if (this.stopping || this.connection !== connection) {
        await connection.close().catch((err: Error) => this.logger.warn(`Failed to close RabbitMQ connection: ${err.message}`));
        return;
      }
      this.consuming = true;
      this.logger.log(`Consuming audit events from '${this.exchange}' -> queue '${this.queue}'`);
    } catch (err) {
      this.logger.error('Failed to initialize RabbitMQ audit consumer', err as Error);
      if (connection) {
        if (this.connection === connection) {
          this.connection = null;
          this.channel = null;
          this.consuming = false;
        }
        await connection.close().catch((closeErr: Error) => this.logger.warn(`Failed to close RabbitMQ connection: ${closeErr.message}`));
      }
    }
  }

  private connectionLost(connection: amqplib.ChannelModel): void {
    if (this.connection !== connection) return;
    this.connection = null;
    this.channel = null;
    this.consuming = false;
    if (!this.stopping) {
      this.logger.warn('RabbitMQ audit consumer disconnected; retrying');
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
    this.consuming = false;
    if (connection) await connection.close();
  }

  private async handleMessage(channel: amqplib.Channel, msg: amqplib.ConsumeMessage): Promise<void> {
    let event: AuditEventDto;
    try {
      event = JSON.parse(msg.content.toString('utf8')) as AuditEventDto;
      this.assertValidShape(event);
    } catch (err) {
      // Malformed payload can never become valid on retry — requeue
      // would just loop forever. Dead-letter it once and move on.
      this.logger.error('Discarding malformed audit message', err as Error);
      this.settle(channel, () => channel.nack(msg, false, false));
      return;
    }

    try {
      const wasNew = await this.persistence.recordIfNew(event);
      this.settle(channel, () => channel.ack(msg));
      if (!wasNew) {
        this.logger.debug(`Ack'd duplicate redelivery of event ${event.eventId}`);
      }
    } catch (err) {
      // A transient DB error (e.g. connection blip) SHOULD be retried,
      // but this consumer doesn't distinguish transient vs. permanent
      // failures — messages here have already passed shape validation,
      // so requeueing once is the pragmatic default; a real deployment
      // would add a bounded retry count via a header, then dead-letter.
      this.logger.error(`Failed to persist audit event ${event.eventId}, will retry once`, err as Error);
      const alreadyRedelivered = msg.fields.redelivered;
      this.settle(channel, () => channel.nack(msg, false, !alreadyRedelivered));
    }
  }

  private settle(channel: amqplib.Channel, action: () => void): void {
    if (this.channel !== channel) return;
    try {
      action();
    } catch (err) {
      this.logger.error('Failed to acknowledge audit message; reconnecting for redelivery', err as Error);
      if (this.connection) this.connectionLost(this.connection);
    }
  }

  private assertValidShape(event: AuditEventDto): void {
    if (!event.eventId || !event.eventType || !event.actorUserId || !event.sourceService || !event.occurredAt) {
      throw new Error('Audit event missing required fields');
    }
  }
}
