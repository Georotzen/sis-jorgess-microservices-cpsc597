CREATE UNIQUE INDEX "UQ_enrollments_active_student_section"
ON "enrollments" ("student_id", "course_section_id")
WHERE "status" IN ('pending', 'enrolled', 'waitlisted');
