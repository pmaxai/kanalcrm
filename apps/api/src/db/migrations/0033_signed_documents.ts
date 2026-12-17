import { sql, type Kysely } from 'kysely';

/**
 * Signed documents (issue #101): the PDF as it came about on the iPhone, unchanged, with checksum,
 * signatures and a version per visit and kind. A correction is a new version (rule 4).
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('signed_document')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('visit_id', 'uuid', (col) => col.notNull().references('visit.id'))
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('version', 'integer', (col) => col.notNull())
    .addColumn('sha256', 'text', (col) => col.notNull())
    .addColumn('size_bytes', 'integer', (col) => col.notNull())
    .addColumn('signatures', 'jsonb', (col) => col.notNull())
    .addColumn('gross_total_cents', 'integer')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull())
    .addColumn('created_by', 'uuid', (col) => col.notNull().references('app_user.id'))
    .addColumn('registered_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('received_at', 'timestamptz')
    .addUniqueConstraint('signed_document_version', ['visit_id', 'kind', 'version'])
    .addCheckConstraint('signed_document_kind', sql`kind in ('work_report')`)
    .addCheckConstraint('signed_document_sha256', sql`sha256 ~ '^[0-9a-f]{64}$'`)
    .execute();
  await db.schema
    .createIndex('signed_document_visit')
    .on('signed_document')
    .columns(['visit_id', 'kind'])
    .execute();
  await db.schema
    .alterTable('outgoing_mail')
    .addColumn('document_ids', sql`uuid[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('outgoing_mail').dropColumn('document_ids').execute();
  await db.schema.dropTable('signed_document').execute();
}
