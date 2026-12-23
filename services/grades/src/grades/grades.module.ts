import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GradeRecord } from './grade-record.entity';
import { GradesService } from './grades.service';
import { GradesController } from './grades.controller';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { InstructorVerificationModule } from '../instructor-verification/instructor-verification.module';
import { StudentAcademicDataService } from './student-academic-data.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([GradeRecord]),
    AuthModule,
    AuditModule,
    InstructorVerificationModule,
  ],
  controllers: [GradesController],
  providers: [GradesService, StudentAcademicDataService],
})
export class GradesModule {}
