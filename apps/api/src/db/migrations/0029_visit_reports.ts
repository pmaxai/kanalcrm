import { sql, type Kysely } from 'kysely';

/**
 * Report of a visit (issue #97): inside or outside, symptoms, causes, measures and result. Chosen
 * causes and methods are kept as text, so a report stays as written when the catalog changes. The
 * catalog (`report_catalog`) holds the choices and text snippets the admin maintains.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('report_catalog')
    .addColumn('id', 'boolean', (col) =>
      col
        .primaryKey()
        .defaultTo(true)
        .check(sql`id`),
    )
    .addColumn('causes', sql`text[]`, (col) => col.notNull())
    .addColumn('methods', sql`text[]`, (col) => col.notNull())
    .addColumn('symptom_snippets', sql`text[]`, (col) => col.notNull())
    .addColumn('measure_snippets', sql`text[]`, (col) => col.notNull())
    .addColumn('result_snippets', sql`text[]`, (col) => col.notNull())
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  // Starting point from the concept; the admin adapts it in the admin portal.
  await db
    .insertInto('report_catalog')
    .values({
      id: true,
      causes: ['Fett', 'Fremdkörper', 'Wurzeleinwuchs', 'Ablagerungen', 'Rohrschaden'],
      methods: ['Spirale', 'Hochdruckspülung', 'Kamerainspektion', 'Absaugen', 'Wurzelfräse'],
      symptom_snippets: [
        'Abfluss läuft nicht ab.',
        'Wasser staut sich zurück.',
        'Geruch aus dem Abfluss.',
        'Gluckern im Abfluss.',
      ],
      measure_snippets: [
        'Leitung mit der Spirale gereinigt.',
        'Leitung mit Hochdruck gespült.',
        'Leitung mit der Kamera untersucht.',
      ],
      result_snippets: [
        'Kamerainspektion der Leitung empfohlen.',
        'Sanierung der Leitung empfohlen.',
        'Regelmäßige Spülung empfohlen.',
      ],
    })
    .execute();

  await db.schema
    .createTable('visit_report')
    .addColumn('visit_id', 'uuid', (col) => col.primaryKey().references('visit.id'))
    .addColumn('side', 'text', (col) => col.notNull())
    .addColumn('symptoms', 'text')
    .addColumn('causes', sql`text[]`, (col) => col.notNull())
    .addColumn('cause_note', 'text')
    .addColumn('methods', sql`text[]`, (col) => col.notNull())
    .addColumn('measures', 'text')
    .addColumn('result', 'text', (col) => col.notNull())
    .addColumn('result_note', 'text')
    .addColumn('version', 'integer', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint('visit_report_side', sql`side in ('inside', 'outside', 'both')`)
    .addCheckConstraint(
      'visit_report_result',
      sql`result in ('resolved', 'not_resolved', 'recommendation')`,
    )
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('visit_report').execute();
  await db.schema.dropTable('report_catalog').execute();
}
