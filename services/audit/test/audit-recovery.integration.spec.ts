import 'reflect-metadata';
import { randomUUID } from 'crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { ServiceUnavailableException } from '@nestjs/common';
import * as amqplib from 'amqplib';
import { DataSource } from 'typeorm';
import { AuditEventDto, AuditEventType } from '@sis/shared-dtos';
import { AuditConsumerService } from '../src/audit/audit-consumer.service';
import { AuditPersistenceService } from '../src/audit/audit-persistence.service';
import { HealthController } from '../src/health/health.controller';
import { AuditPublisherService as IdentityPublisher } from '../../identity/src/audit/audit-publisher.service';
import { AuditPublisherService as EnrollmentPublisher } from '../../enrollment/src/audit/audit-publisher.service';
import { AuditPublisherService as GradesPublisher } from '../../grades/src/audit/audit-publisher.service';

describe('Audit RabbitMQ recovery', () => {
  const originalEnv = {
    url: process.env.RABBITMQ_URL,
    exchange: process.env.RABBITMQ_AUDIT_EXCHANGE,
    queue: process.env.RABBITMQ_AUDIT_QUEUE,
  };
  const received: AuditEventDto[] = [];
  const recordIfNew = jest.fn<(event: AuditEventDto) => Promise<boolean>>(async (event) => {
    received.push(event);
    return true;
  });
  const query = jest.fn<() => Promise<unknown>>(async () => [{ '?column?': 1 }]);
  let consumer: AuditConsumerService;
  let health: HealthController;
  let connection: amqplib.ChannelModel;
  let channel: amqplib.Channel;
  let publishers: {
    instance: IdentityPublisher | EnrollmentPublisher | GradesPublisher;
    getChannel: () => amqplib.Channel | null;
    getConnection: () => amqplib.ChannelModel | null;
  }[];
  let exchange: string;
  let queue: string;

  const waitUntil = async (predicate: () => boolean | Promise<boolean>, timeout = 12000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Condition not met within timeout');
  };

  beforeAll(async () => {
    const suffix = randomUUID();
    exchange = `audit.recovery.${suffix}`;
    queue = `audit.recovery.${suffix}`;
    process.env.RABBITMQ_AUDIT_EXCHANGE = exchange;
    process.env.RABBITMQ_AUDIT_QUEUE = queue;

    // Construct publishers after setting the isolated topology names.
    const identity = new IdentityPublisher();
    const enrollment = new EnrollmentPublisher();
    const grades = new GradesPublisher();
    publishers = [
      { instance: identity, getChannel: () => identity['channel'], getConnection: () => identity['connection'] },
      { instance: enrollment, getChannel: () => enrollment['channel'], getConnection: () => enrollment['connection'] },
      { instance: grades, getChannel: () => grades['channel'], getConnection: () => grades['connection'] },
    ];
    const moduleRef = await Test.createTestingModule({
      providers: [
        AuditConsumerService,
        HealthController,
        { provide: AuditPersistenceService, useValue: { recordIfNew } },
        { provide: DataSource, useValue: { query } },
      ],
    }).compile();
    consumer = moduleRef.get(AuditConsumerService);
    health = moduleRef.get(HealthController);
    connection = await amqplib.connect(originalEnv.url ?? 'amqp://localhost:5672');
    channel = await connection.createChannel();
  });

  afterAll(async () => {
    await Promise.all(publishers.map(({ instance }) => instance.onModuleDestroy()));
    await consumer.onModuleDestroy();
    await channel.close();
    await connection.close();
    for (const [key, value] of Object.entries({
      RABBITMQ_URL: originalEnv.url,
      RABBITMQ_AUDIT_EXCHANGE: originalEnv.exchange,
      RABBITMQ_AUDIT_QUEUE: originalEnv.queue,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('retries initial failures, buffers events before the consumer starts, and recovers closed channels', async () => {
    const brokerUrl = originalEnv.url ?? 'amqp://localhost:5672';
    process.env.RABBITMQ_URL = 'amqp://127.0.0.1:1';
    await Promise.all([consumer.onModuleInit(), ...publishers.map(({ instance }) => instance.onModuleInit())]);
    expect(consumer.isReady()).toBe(false);
    await expect(health.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
    await consumer.onModuleDestroy();

    process.env.RABBITMQ_URL = brokerUrl;
    await waitUntil(() => publishers.every(({ getChannel }) => getChannel() !== null));
    for (const { instance } of publishers) {
      await instance.publish(AuditEventType.LOGIN_SUCCESS, { actorUserId: 'before-consumer' });
    }
    await waitUntil(async () => (await channel.checkQueue(queue)).messageCount === 3);
    const moduleRef = await Test.createTestingModule({
      providers: [
        AuditConsumerService,
        HealthController,
        { provide: AuditPersistenceService, useValue: { recordIfNew } },
        { provide: DataSource, useValue: { query } },
      ],
    }).compile();
    consumer = moduleRef.get(AuditConsumerService);
    health = moduleRef.get(HealthController);
    process.env.RABBITMQ_URL = 'amqp://127.0.0.1:1';
    await consumer.onModuleInit();
    await expect(health.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
    process.env.RABBITMQ_URL = brokerUrl;
    await waitUntil(() => consumer.isReady() && received.length === 3);
    await expect(health.ready()).resolves.toEqual({ status: 'ok' });

    await consumer['channel']!.close();
    expect(consumer.isReady()).toBe(false);
    await waitUntil(() => consumer.isReady());

    for (const [index, { instance, getChannel, getConnection }] of publishers.entries()) {
      if (index === 0) await getConnection()!.close();
      else await getChannel()!.close();
      await waitUntil(() => getChannel() !== null);
      await instance.publish(AuditEventType.LOGIN_SUCCESS, { actorUserId: 'after-recovery' });
    }
    await waitUntil(() => received.length === 6);
    expect(received.filter((event) => event.actorUserId === 'after-recovery')).toHaveLength(3);

    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    recordIfNew.mockImplementationOnce(async (event) => {
      await blocked;
      received.push(event);
      return true;
    });
    await publishers[0].instance.publish(AuditEventType.LOGIN_SUCCESS, { actorUserId: 'in-flight' });
    await waitUntil(() => recordIfNew.mock.calls.some(([event]) => event.actorUserId === 'in-flight'));
    await consumer['connection']!.close();
    await waitUntil(() => consumer.isReady() && received.some((event) => event.actorUserId === 'in-flight'));
    release();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(consumer.isReady()).toBe(true);
    await publishers[0].instance.publish(AuditEventType.LOGIN_SUCCESS, { actorUserId: 'after-in-flight' });
    await waitUntil(() => received.some((event) => event.actorUserId === 'after-in-flight'));
  }, 60000);

  it('reports database failures as not ready', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        HealthController,
        { provide: AuditConsumerService, useValue: consumer },
        { provide: DataSource, useValue: { query } },
      ],
    }).compile();
    health = moduleRef.get(HealthController);
    query.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(health.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(health.ready()).resolves.toEqual({ status: 'ok' });
  });
});
