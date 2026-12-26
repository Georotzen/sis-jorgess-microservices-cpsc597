import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';

export async function assertGradeRevisionSchema(dataSource: DataSource): Promise<void> {
  const runner = dataSource.createQueryRunner();
  try {
    const table = await runner.getTable('grade_records');
    if (table && !table.findColumnByName('revision')) {
      throw new Error(
        'The grades database is missing the revision column; ensure migrations complete before startup.',
      );
    }
  } finally {
    await runner.release();
  }
}

export async function initializeGradesDataSource(options?: DataSourceOptions): Promise<DataSource> {
  if (!options) {
    throw new Error('Grades database options are missing.');
  }

  const dataSource = new DataSource({ ...options, synchronize: false });
  await dataSource.initialize();
  try {
    await assertGradeRevisionSchema(dataSource);
    if (options.synchronize) {
      await dataSource.synchronize();
    }
    return dataSource;
  } catch (error) {
    await dataSource.destroy();
    throw error;
  }
}
