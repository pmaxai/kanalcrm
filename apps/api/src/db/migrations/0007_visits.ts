import { sql, type Kysely } from 'kysely';

/** Visits with crew and lead technician, teams as templates, and who created a job. */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  // Technicians may plan follow-ups for jobs they created themselves.
  await db.schema.alterTable('job').addColumn('created_by', 'text').execute();

  await db.schema
    .createTable('team')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('default_lead_technician_id', 'uuid', (col) => col.references('app_user.id'))
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createTable('team_member')
    .addColumn('team_id', 'uuid', (col) => col.notNull().references('team.id').onDelete('cascade'))
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('app_user.id'))
    .addPrimaryKeyConstraint('team_member_pk', ['team_id', 'user_id'])
    .execute();

  await db.schema
    .createTable('visit')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('job_id', 'uuid', (col) => col.notNull().references('job.id'))
    .addColumn('status', 'text', (col) =>
      col.notNull().check(sql`status in ('planned', 'cancelled')`),
    )
    .addColumn('planned_start', 'timestamptz', (col) => col.notNull())
    .addColumn('duration_minutes', 'integer', (col) =>
      col.notNull().check(sql`duration_minutes between 15 and 720 and duration_minutes % 15 = 0`),
    )
    .addColumn('notes', 'text')
    .addColumn('cancellation_reason', 'text')
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema.createIndex('visit_job_idx').on('visit').column('job_id').execute();
  await db.schema.createIndex('visit_start_idx').on('visit').column('planned_start').execute();

  await db.schema
    .createTable('visit_crew')
    .addColumn('visit_id', 'uuid', (col) => col.notNull().references('visit.id'))
    .addColumn('user_id', 'uuid', (col) => col.notNull().references('app_user.id'))
    .addColumn('is_lead_technician', 'boolean', (col) => col.notNull().defaultTo(false))
    .addPrimaryKeyConstraint('visit_crew_pk', ['visit_id', 'user_id'])
    .execute();
  await db.schema.createIndex('visit_crew_user_idx').on('visit_crew').column('user_id').execute();
  // Exactly one lead technician per visit; "at most one" here, "at least one" in the API.
  await sql`create unique index visit_crew_one_lead_technician on visit_crew (visit_id) where is_lead_technician`.execute(
    db,
  );
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('visit_crew').execute();
  await db.schema.dropTable('visit').execute();
  await db.schema.dropTable('team_member').execute();
  await db.schema.dropTable('team').execute();
  await db.schema.alterTable('job').dropColumn('created_by').execute();
}
