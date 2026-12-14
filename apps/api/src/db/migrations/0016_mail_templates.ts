import { sql, type Kysely } from 'kysely';

/**
 * Mail texts the admin changed. A kind without a row uses the standard text from the code, so an
 * improved standard reaches everyone who kept it.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('mail_template')
    .addColumn('kind', 'text', (col) => col.primaryKey())
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('body', 'text', (col) => col.notNull())
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('mail_template').execute();
}
