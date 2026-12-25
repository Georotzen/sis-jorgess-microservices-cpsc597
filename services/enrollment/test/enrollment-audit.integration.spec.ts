import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { describe, it, beforeAll, afterAll, expect, jest } from '@jest/globals';

// Use require and loose typing for amqplib in tests to avoid missing
// ambient type declarations in some environments.
declare const require: any;
const amqplib: any = require('amqplib');
const process: any = require('process');
import { AuditEventType, CreateEnrollmentDto, EnrollmentStatus } from '@sis/shared-dtos';
import { EnrollmentAlreadyExistsException } from '@sis/shared-errors';
import { ACTIVE_ENROLLMENT_INDEX, Enrollment } from '../src/enrollment/enrollment.entity';
import { CourseSection } from '../src/course-section/course-section.entity';
import { CourseSectionService } from '../src/course-section/course-section.service';
import { EnrollmentService } from '../src/enrollment/enrollment.service';
import { AuditPublisherService } from '../src/audit/audit-publisher.service';

/**
 * Proves the gap identified during the DB-isolation/audit review is
 * actually closed: EnrollmentService now publishes real audit events
 * to the same `sis.audit` exchange the Audit service consumes from —
 * not just that AuditPublisherService.publish() was called (which a
 * mock would show), but that a message a real subscriber on that
 * exchange actually receives.
 */
describe('EnrollmentService audit publishing (integration)', () => {
  let dataSource: DataSource;
  let service: EnrollmentService;
  let auditPublisher: AuditPublisherService;
  // Use loose typing for AMQP objects in tests to avoid needing
  // ambient amqplib type declarations in the test environment.
  let listenerConnection: any;
  let listenerChannel: any;
  let listenerQueue: string;

  const EXCHANGE = process.env.RABBITMQ_AUDIT_EXCHANGE ?? 'sis.audit';
  const RABBITMQ_URL = process.env.RABBITMQ_URL ?? 'amqp://localhost:5672';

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
          username: process.env.TEST_DATABASE_USER ?? 'enrollment_svc',
          password: process.env.TEST_DATABASE_PASSWORD ?? 'changeme',
          database: process.env.TEST_DATABASE_NAME ?? 'enrollment_test',
          entities: [Enrollment, CourseSection],
          synchronize: true,
          dropSchema: true,
        }),
        TypeOrmModule.forFeature([Enrollment, CourseSection]),
      ],
      providers: [EnrollmentService, AuditPublisherService],
    }).compile();

    dataSource = moduleRef.get(DataSource);
    service = moduleRef.get(EnrollmentService);
    auditPublisher = moduleRef.get(AuditPublisherService);
    await auditPublisher.onModuleInit();

    // Independent listener bound to the real exchange with a temporary
    // exclusive queue — same exchange the real Audit service binds to,
    // just via its own queue rather than `audit.events`.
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

  it('publishes ENROLLMENT_CREATED when a student enrolls', async () => {
    const sectionRepo = dataSource.getRepository(CourseSection);
    const section = await sectionRepo.save(
      sectionRepo.create({
        courseCode: 'CS101',
        title: 'Intro to CS',
        termId: 'fall-2026',
        instructorUserId: 'instructor-1',
        capacity: 30,
        enrolledCount: 0,
      }),
    );

    const dto: CreateEnrollmentDto = {
      studentId: 'student-1',
      courseSectionId: section.id,
      termId: 'fall-2026',
    };

    const [enrollment, message] = await Promise.all([
      service.create(dto),
      nextMessage(),
    ]);

    expect(enrollment.status).toBe(EnrollmentStatus.ENROLLED);
    expect(message.eventType).toBe(AuditEventType.ENROLLMENT_CREATED);
    expect(message.actorUserId).toBe('student-1');
    expect(message.subjectUserId).toBe('student-1');
    expect(message.sourceService).toBe('enrollment');
  }, 10000);

  it('publishes ENROLLMENT_DROPPED when a student drops', async () => {
    const sectionRepo = dataSource.getRepository(CourseSection);
    const section = await sectionRepo.save(
      sectionRepo.create({
        courseCode: 'CS102',
        title: 'Data Structures',
        termId: 'fall-2026',
        instructorUserId: 'instructor-1',
        capacity: 30,
        enrolledCount: 0,
      }),
    );

    const created = await service.create(
      { studentId: 'student-2', courseSectionId: section.id, termId: 'fall-2026' },
    );

    // Drain the ENROLLMENT_CREATED message from the shared listener
    // queue first so it isn't mistaken for the drop event below.
    await nextMessage();

    const [, message] = await Promise.all([
      service.updateStatus(created.id, { status: EnrollmentStatus.DROPPED }, 'student-2'),
      nextMessage(),
    ]);

    expect(message.eventType).toBe(AuditEventType.ENROLLMENT_DROPPED);
    expect(message.actorUserId).toBe('student-2');
    expect(message.subjectUserId).toBe('student-2');
  }, 10000);

  it('does NOT publish an event for a status transition with no corresponding AuditEventType', async () => {
    const sectionRepo = dataSource.getRepository(CourseSection);
    const section = await sectionRepo.save(
      sectionRepo.create({
        courseCode: 'CS103',
        title: 'Algorithms',
        termId: 'fall-2026',
        instructorUserId: 'instructor-1',
        capacity: 30,
        enrolledCount: 0,
      }),
    );

    const created = await service.create(
      { studentId: 'student-3', courseSectionId: section.id, termId: 'fall-2026' },
    
    );
    await nextMessage(); // drain ENROLLMENT_CREATED

    await service.updateStatus(
      created.id,
      { status: EnrollmentStatus.COMPLETED },
      'student-3',
    );

    // No ENROLLMENT_* event exists for COMPLETED, so nothing should
    // arrive; confirm by racing the wait against a short timeout.
    await expect(nextMessage(1500)).rejects.toThrow('Timed out');
  }, 10000);

  it('allows re-enrollment after a drop but rejects another active enrollment', async () => {
    const sectionRepo = dataSource.getRepository(CourseSection);
    const section = await sectionRepo.save(sectionRepo.create({
      courseCode: 'CS104',
      title: 'Databases',
      termId: 'fall-2026',
      instructorUserId: 'instructor-1',
      capacity: 30,
      enrolledCount: 0,
    }));
    const dto = {
      studentId: 'student-history',
      courseSectionId: section.id,
      termId: section.termId,
    };

    const first = await service.create(dto);
    await service.updateStatus(first.id, { status: EnrollmentStatus.DROPPED }, dto.studentId);
    const second = await service.create(dto);

    await expect(service.create(dto)).rejects.toBeInstanceOf(EnrollmentAlreadyExistsException);
    await expect(
      service.updateStatus(first.id, { status: EnrollmentStatus.PENDING }, 'faculty-1'),
    ).rejects.toBeInstanceOf(EnrollmentAlreadyExistsException);
    expect(second.status).toBe(EnrollmentStatus.ENROLLED);
    expect((await sectionRepo.findOneByOrFail({ id: section.id })).enrolledCount).toBe(1);
    expect(await dataSource.getRepository(Enrollment).countBy({
      studentId: dto.studentId,
      courseSectionId: section.id,
    })).toBe(2);
  });

  it('enforces active uniqueness in PostgreSQL while allowing historical records', async () => {
    const repo = dataSource.getRepository(Enrollment);
    const section = await dataSource.getRepository(CourseSection).save({
      courseCode: 'CS105',
      title: 'Networks',
      termId: 'fall-2026',
      instructorUserId: 'instructor-1',
      capacity: 30,
      enrolledCount: 0,
    });
    const record = {
      studentId: 'student-index',
      courseSectionId: section.id,
      termId: section.termId,
    };
    await repo.insert({ ...record, status: EnrollmentStatus.COMPLETED });
    await repo.insert({ ...record, status: EnrollmentStatus.DROPPED });
    await repo.insert({ ...record, status: EnrollmentStatus.WAITLISTED });

    await expect(repo.insert({ ...record, status: EnrollmentStatus.PENDING })).rejects.toMatchObject({
      driverError: { code: '23505', constraint: ACTIVE_ENROLLMENT_INDEX },
    });
  });

  it('rejects one of two concurrent activations of historical records', async () => {
    const section = await dataSource.getRepository(CourseSection).save({
      courseCode: 'CS106',
      title: 'Operating Systems',
      termId: 'fall-2026',
      instructorUserId: 'instructor-1',
      capacity: 30,
      enrolledCount: 0,
    });
    const repo = dataSource.getRepository(Enrollment);
    const records = await repo.save([
      repo.create({
        studentId: 'student-race',
        courseSectionId: section.id,
        termId: section.termId,
        status: EnrollmentStatus.DROPPED,
      }),
      repo.create({
        studentId: 'student-race',
        courseSectionId: section.id,
        termId: section.termId,
        status: EnrollmentStatus.COMPLETED,
      }),
    ]);

    const results = await Promise.allSettled([
      service.updateStatus(records[0].id, { status: EnrollmentStatus.PENDING }, 'faculty-1'),
      service.updateStatus(records[1].id, { status: EnrollmentStatus.WAITLISTED }, 'faculty-1'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((result) => result.status === 'rejected');
    expect(failed?.status === 'rejected' && failed.reason).toBeInstanceOf(
      EnrollmentAlreadyExistsException,
    );
    const saved = await repo.findBy({ studentId: 'student-race', courseSectionId: section.id });
    expect(saved.filter((record) =>
      [EnrollmentStatus.PENDING, EnrollmentStatus.ENROLLED, EnrollmentStatus.WAITLISTED]
        .includes(record.status),
    )).toHaveLength(1);
  });

  it('creates the production index with the migration SQL', async () => {
    const runner = dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(
        `ALTER INDEX "${ACTIVE_ENROLLMENT_INDEX}" RENAME TO "test_existing_active_index"`,
      );
      const sql = readFileSync(
        join(__dirname, '..', 'migrations', '20261224-active-enrollment-unique.sql'),
        'utf8',
      );
      await runner.query(sql);
      const indexes: { indexname: string }[] = await runner.query(
        'SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND indexname = $1',
        [ACTIVE_ENROLLMENT_INDEX],
      );
      expect(indexes).toHaveLength(1);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('preserves the enrollment count when enrollment occurs during a credit update', async () => {
    const sectionRepo = dataSource.getRepository(CourseSection);
    const section = await sectionRepo.save({
      courseCode: 'CS107',
      title: 'Concurrency',
      termId: 'fall-2026',
      instructorUserId: 'instructor-1',
      capacity: 1,
      enrolledCount: 0,
      credits: 3,
    });
    const findOne = sectionRepo.findOne.bind(sectionRepo);
    const findOneSpy = jest.spyOn(sectionRepo, 'findOne').mockImplementation(async (options) => {
      const result = await findOne(options);
      await service.create({
        studentId: 'student-credit-race',
        courseSectionId: section.id,
        termId: section.termId,
      });
      return result;
    });
    try {
      const updated = await new CourseSectionService(sectionRepo).updateCredits(section.id, {
        credits: 3.5,
      });
      expect(updated.credits).toBe(3.5);
    } finally {
      findOneSpy.mockRestore();
    }

    const stored = await sectionRepo.findOneByOrFail({ id: section.id });
    expect(stored.credits).toBe(3.5);
    expect(stored.enrolledCount).toBe(1);
    expect(await dataSource.getRepository(Enrollment).countBy({
      studentId: 'student-credit-race',
      courseSectionId: section.id,
      status: EnrollmentStatus.ENROLLED,
    })).toBe(1);
  });
});
