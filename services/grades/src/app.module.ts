import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HealthController } from './health/health.controller';
import { GradeRecord } from './grades/grade-record.entity';
import { GradesModule } from './grades/grades.module';
import { initializeGradesDataSource } from './grades-data-source';
import { AddGradeRevision1798070400000 } from './migrations/AddGradeRevision1798070400000';
import { InitialGradesSchema1700000000000 } from './migrations/InitialGradesSchema1700000000000';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // Individual DATABASE_HOST/PORT/USER/PASSWORD/NAME vars, matching
    // what infra/docker/docker-compose.yml's `grades` service sets via
    // `environment:` — same convention as every other service (see the
    // note in Student Profile's app.module.ts re: Identity's old
    // DATABASE_URL bug, since fixed).
    TypeOrmModule.forRootAsync({
      useFactory: () => ({
        type: 'postgres',
        host: process.env.DATABASE_HOST ?? 'localhost',
        port: Number(process.env.DATABASE_PORT ?? 5432),
        username: process.env.DATABASE_USER,
        password: process.env.DATABASE_PASSWORD,
        database: process.env.DATABASE_NAME,
        entities: [GradeRecord],
        migrations: [InitialGradesSchema1700000000000, AddGradeRevision1798070400000],
        migrationsRun: true,
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      dataSourceFactory: initializeGradesDataSource,
    }),
    GradesModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
