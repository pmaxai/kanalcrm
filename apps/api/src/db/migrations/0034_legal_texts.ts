import { sql, type Kysely } from 'kysely';

/**
 * Texts for the order with price info and the assignment (issue #109): every change is a new
 * version, released by the admin. Signed documents of both kinds name the version they show.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('legal_text')
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('version', 'integer', (col) => col.notNull())
    .addColumn('title', 'text', (col) => col.notNull())
    .addColumn('body', 'text', (col) => col.notNull())
    .addColumn('confirmations', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('created_by', 'uuid', (col) => col.notNull().references('app_user.id'))
    .addColumn('released_at', 'timestamptz')
    .addColumn('released_by', 'uuid', (col) => col.references('app_user.id'))
    .addPrimaryKeyConstraint('legal_text_pk', ['kind', 'version'])
    .addCheckConstraint('legal_text_kind', sql`kind in ('order', 'assignment')`)
    .execute();

  await sql`alter table signed_document drop constraint signed_document_kind`.execute(db);
  await sql`alter table signed_document add constraint signed_document_kind
    check (kind in ('work_report', 'order', 'assignment'))`.execute(db);
  await db.schema
    .alterTable('signed_document')
    .addColumn('legal_text_version', 'integer')
    .addColumn('confirmations', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .execute();
  await sql`alter table signed_document add constraint signed_document_legal_text
    check ((kind = 'work_report') = (legal_text_version is null))`.execute(db);

  await db.schema
    .alterTable('insurance_claim')
    .addColumn('direct_settlement', 'boolean', (col) => col.notNull().defaultTo(false))
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable('insurance_claim').dropColumn('direct_settlement').execute();
  await sql`alter table signed_document drop constraint signed_document_legal_text`.execute(db);
  await db.schema
    .alterTable('signed_document')
    .dropColumn('confirmations')
    .dropColumn('legal_text_version')
    .execute();
  await sql`alter table signed_document drop constraint signed_document_kind`.execute(db);
  await sql`alter table signed_document add constraint signed_document_kind
    check (kind in ('work_report'))`.execute(db);
  await db.schema.dropTable('legal_text').execute();
}
