import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'net';
import * as amqplib from 'amqplib';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { AuditEventType, AuthenticatedUser, EnterGradeDto, Role } from '@sis/shared-dtos';
import { GradeRecord } from '../src/grades/grade-record.entity';
import { GradesService } from '../src/grades/grades.service';
import { InstructorVerificationService } from '../src/instructor-verification/instructor-verification.service';
import { AuditPublisherService } from '../src/audit/audit-publisher.service';
import { StudentAcademicDataService } from '../src/grades/student-academic-data.service';
import { assertGradeRevisionSchema, initializeGradesDataSource } from '../src/grades-data-source';
import { AppModule } from '../src/app.module';

/**
 * Same shape as enrollment's own audit-publishing integration test:
 * proves GradesService.enterGrade actually reaches the real `sis.audit`
 * exchange, and that a first entry vs. a correction get distinct
 * event types as documented.
 */
describe('GradesService audit publishing (integration)', () => {
  let dataSource: DataSource;
  let service: GradesService;
  let auditPublisher: AuditPublisherService;
  let listenerConnection: amqplib.ChannelModel;
  let listenerChannel: amqplib.Channel;
  let listenerQueue: string;

  const EXCHANGE = process.env.RABBITMQ_AUDIT_EXCHANGE ?? 'sis.audit';
  const RABBITMQ_URL = process.env.RABBITMQ_URL ?? 'amqp://localhost:5672';

  const administrator: AuthenticatedUser = {
    userId: 'admin-1',
    username: 'admin',
    email: 'admin@example.com',
    roles: [Role.ADMINISTRATOR],
  };

  const nextMessage = async (timeoutMs = 5000): Promise<Record<string, unknown>> => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const msg = await listenerChannel.get(listenerQueue, { noAck: false });
      if (msg) {
        listenerChannel.ack(msg);
        return JSON.parse(msg.content.toString('utf8'));
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Timed out waiting for message');
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'postgres',
          host: process.env.TEST_DATABASE_HOST ?? 'localhost',
          port: Number(process.env.TEST_DATABASE_PORT ?? 5432),
          username: process.env.TEST_DATABASE_USER ?? 'grades_svc',
          password: process.env.TEST_DATABASE_PASSWORD ?? 'changeme',
          database: process.env.TEST_DATABASE_NAME ?? 'grades_test',
          entities: [GradeRecord],
          synchronize: true,
          dropSchema: true,
        }),
        TypeOrmModule.forFeature([GradeRecord]),
      ],
      providers: [
        GradesService,
        {
          provide: InstructorVerificationService,
          useValue: { assertStudentEligible: jest.fn() },
        },
        AuditPublisherService,
        {
          provide: StudentAcademicDataService,
          useValue: { getStudentAcademicData: jest.fn() },
        },
      ],
    }).compile();

    dataSource = moduleRef.get(DataSource);
    service = moduleRef.get(GradesService);
    auditPublisher = moduleRef.get(AuditPublisherService);
    await auditPublisher.onModuleInit();

    listenerConnection = await amqplib.connect(RABBITMQ_URL);
    listenerChannel = await listenerConnection.createChannel();
    await listenerChannel.assertExchange(EXCHANGE, 'topic', { durable: true });
    const { queue } = await listenerChannel.assertQueue('', { exclusive: true });
    listenerQueue = queue;
    await listenerChannel.bindQueue(listenerQueue, EXCHANGE, '#');
  }, 20000);

  afterAll(async () => {
    await listenerChannel.close();
    await listenerConnection.close();
    await auditPublisher.onModuleDestroy();
    await dataSource.destroy();
  }, 20000);

  it('publishes GRADE_ENTERED for a first-time entry', async () => {
    const dto: EnterGradeDto = {
      studentId: 'student-1',
      courseSectionId: 'section-1',
      letterGrade: 'B+',
    };

    const message = await Promise.all([
      service.enterGrade(dto, administrator, undefined),
      nextMessage(),
    ]).then(([, msg]) => msg);

    expect(message.eventType).toBe(AuditEventType.GRADE_ENTERED);
    expect(message.actorUserId).toBe('admin-1');
    expect(message.subjectUserId).toBe('student-1');
    expect(message.sourceService).toBe('grades');
    expect(message.metadata).toEqual({ courseSectionId: 'section-1' });
  }, 10000);

  it('publishes GRADE_MODIFIED for a correction to an existing grade', async () => {
    const dto: EnterGradeDto = {
      studentId: 'student-2',
      courseSectionId: 'section-2',
      letterGrade: 'C',
    };
    await service.enterGrade(dto, administrator, undefined);
    await nextMessage(); // drain the GRADE_ENTERED from the first entry

    const correction: EnterGradeDto = { ...dto, letterGrade: 'B' };
    const message = await Promise.all([
      service.enterGrade(correction, administrator, undefined),
      nextMessage(),
    ]).then(([, msg]) => msg);

    expect(message.eventType).toBe(AuditEventType.GRADE_MODIFIED);
    expect(message.sourceService).toBe('grades');
  }, 10000);

  it('orders corrections by write order even when their timestamps are reversed', async () => {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query('SELECT 1');
      const dto: EnterGradeDto = {
        studentId: 'student-ordered',
        courseSectionId: 'section-ordered',
        letterGrade: 'B',
      };
      const first = await service.enterGrade(dto, administrator, undefined);
      const delayedService = new GradesService(
        runner.manager.getRepository(GradeRecord),
        { assertStudentEligible: jest.fn() } as never,
        auditPublisher,
        {} as never,
      );
      const second = await delayedService.enterGrade(
        { ...dto, letterGrade: 'A' },
        administrator,
        undefined,
      );
      expect(second.previousGrade).toBe('B');
      await runner.query(
        'UPDATE "grade_records" SET "changed_at" = $1 WHERE "id" = $2',
        [new Date(first.changedAt.getTime() - 1000), second.id],
      );
      await runner.commitTransaction();

      expect((await service.getCurrentGrade(dto.studentId, dto.courseSectionId))?.newGrade).toBe('A');
      expect((await service.getCurrentGradesForStudent(dto.studentId)).map((r) => r.newGrade))
        .toEqual(['A']);
      expect((await service.getHistory(dto.studentId, dto.courseSectionId)).map((r) => r.newGrade))
        .toEqual(['B', 'A']);

      const third = await service.enterGrade({ ...dto, letterGrade: 'C' }, administrator, undefined);
      expect(third.previousGrade).toBe('A');
      expect((await service.getHistory(dto.studentId, dto.courseSectionId)).map((r) => r.newGrade))
        .toEqual(['B', 'A', 'C']);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('serializes competing corrections before assigning their revisions', async () => {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    let pending: Promise<GradeRecord> | undefined;
    try {
      const dto: EnterGradeDto = {
        studentId: 'student-concurrent',
        courseSectionId: 'section-concurrent',
        letterGrade: 'B',
      };
      const firstService = new GradesService(
        runner.manager.getRepository(GradeRecord),
        { assertStudentEligible: jest.fn() } as never,
        auditPublisher,
        {} as never,
      );
      await firstService.enterGrade(dto, administrator, undefined);
      pending = service.enterGrade({ ...dto, letterGrade: 'A' }, administrator, undefined);

      let blocked = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const rows: { blocked: boolean }[] = await dataSource.query(
          "SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted) AS blocked",
        );
        if (rows[0].blocked) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(blocked).toBe(true);
      await runner.commitTransaction();
      const second = await pending;
      expect(second.previousGrade).toBe('B');
      expect((await service.getHistory(dto.studentId, dto.courseSectionId)).map((r) => r.newGrade))
        .toEqual(['B', 'A']);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      if (pending) await Promise.allSettled([pending]);
      await runner.release();
    }
  }, 10000);

  it.each([false, true])('backfills the revision migration with empty=%s', async (empty) => {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query('CREATE SCHEMA "grade_revision_migration_test"');
      await runner.query('SET LOCAL search_path TO "grade_revision_migration_test"');
      const preflightDataSource = {
        createQueryRunner: () => ({
          getTable: (name: string) => runner.getTable(`grade_revision_migration_test.${name}`),
          release: async () => undefined,
        }),
      } as never;
      await expect(assertGradeRevisionSchema(preflightDataSource)).resolves.toBeUndefined();
      await runner.query(`
        CREATE TABLE "grade_records" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          "student_id" text NOT NULL DEFAULT 'legacy-student',
          "course_section_id" text NOT NULL DEFAULT 'legacy-section',
          "changed_by_user_id" text NOT NULL DEFAULT 'legacy-admin',
          "previous_grade" text,
          "new_grade" text NOT NULL DEFAULT 'B',
          "comment" text,
          "changed_at" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await expect(assertGradeRevisionSchema(preflightDataSource))
        .rejects.toThrow('20261224-grade-revision.sql');
      if (!empty) {
        await runner.query(`
          INSERT INTO "grade_records" ("id", "changed_at") VALUES
            ('00000000-0000-0000-0000-000000000003', '2026-01-02'),
            ('00000000-0000-0000-0000-000000000002', '2026-01-01'),
            ('00000000-0000-0000-0000-000000000001', '2026-01-01')
        `);
      }
      const migration = readFileSync(
        join(__dirname, '..', 'migrations', '20261224-grade-revision.sql'),
        'utf8',
      );
      await runner.query(migration);
      await expect(assertGradeRevisionSchema(preflightDataSource)).resolves.toBeUndefined();
      const rows: { id: string; revision: string }[] = await runner.query(
        'SELECT "id", "revision" FROM "grade_records" ORDER BY "revision"',
      );
      expect(rows.map((row) => row.id)).toEqual(empty ? [] : [
        '00000000-0000-0000-0000-000000000001',
        '00000000-0000-0000-0000-000000000002',
        '00000000-0000-0000-0000-000000000003',
      ]);
      const inserted: { revision: string }[] = await runner.query(`
        INSERT INTO "grade_records" ("id")
        VALUES ('00000000-0000-0000-0000-000000000004')
        RETURNING "revision"
      `);
      expect(inserted[0].revision).toBe(empty ? '1' : '4');
      await runner.manager.getRepository(GradeRecord).save({
        studentId: 'new-student',
        courseSectionId: 'new-section',
        changedByUserId: 'new-admin',
        newGrade: 'A',
      });
      const newest = await runner.manager.getRepository(GradeRecord).findOne({
        where: { studentId: 'new-student' },
        order: { revision: 'DESC' },
      });
      expect(newest?.newGrade).toBe('A');
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('initializes and synchronizes a current schema without losing grade records', async () => {
    const count = await dataSource.getRepository(GradeRecord).count();
    const initialized = await initializeGradesDataSource({
      ...dataSource.options,
      dropSchema: false,
      synchronize: true,
    });
    try {
      expect(await initialized.getRepository(GradeRecord).count()).toBe(count);
    } finally {
      await initialized.destroy();
    }
  });

  it('starts the grades application with the guarded database configuration', async () => {
    const names = [
      'DATABASE_HOST', 'DATABASE_PORT', 'DATABASE_USER', 'DATABASE_PASSWORD', 'DATABASE_NAME',
      'NODE_ENV',
    ] as const;
    const previous = new Map(names.map((name) => [name, process.env[name]]));
    process.env.DATABASE_HOST = process.env.TEST_DATABASE_HOST ?? 'localhost';
    process.env.DATABASE_PORT = process.env.TEST_DATABASE_PORT ?? '5432';
    process.env.DATABASE_USER = process.env.TEST_DATABASE_USER ?? 'grades_svc';
    process.env.DATABASE_PASSWORD = process.env.TEST_DATABASE_PASSWORD ?? 'changeme';
    process.env.DATABASE_NAME = process.env.TEST_DATABASE_NAME ?? 'grades_test';
    process.env.NODE_ENV = 'test';

    let app: INestApplication | undefined;
    try {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
      app = moduleRef.createNestApplication();
      await app.listen(0, '127.0.0.1');
      const port = (app.getHttpServer().address() as AddressInfo).port;
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok' });
    } finally {
      if (app) await app.close();
      for (const [name, value] of previous) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
