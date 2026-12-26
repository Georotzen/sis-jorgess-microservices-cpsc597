import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HealthController } from './health/health.controller';
import { CourseSection } from './course-section/course-section.entity';
import { CourseSectionModule } from './course-section/course-section.module';
import { Enrollment } from './enrollment/enrollment.entity';
import { EnrollmentModule } from './enrollment/enrollment.module';
import { AddActiveEnrollmentUniqueIndex1798070400000 } from './migrations/AddActiveEnrollmentUniqueIndex1798070400000';
import { InitialEnrollmentSchema1700000000000 } from './migrations/InitialEnrollmentSchema1700000000000';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // Individual DATABASE_HOST/PORT/USER/PASSWORD/NAME vars, matching
    // what infra/docker/docker-compose.yml's `enrollment` service sets
    // via `environment:` — same reasoning as Student Profile's
    // app.module.ts (see the note there re: Identity's DATABASE_URL bug).
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.DATABASE_HOST ?? 'localhost',
      port: Number(process.env.DATABASE_PORT ?? 5432),
      username: process.env.DATABASE_USER,
      password: process.env.DATABASE_PASSWORD,
      database: process.env.DATABASE_NAME,
      entities: [CourseSection, Enrollment],
      migrations: [
        InitialEnrollmentSchema1700000000000,
        AddActiveEnrollmentUniqueIndex1798070400000,
      ],
      migrationsRun: true,
      synchronize: process.env.NODE_ENV !== 'production',
    }),
    CourseSectionModule,
    EnrollmentModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
