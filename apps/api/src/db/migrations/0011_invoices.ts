import { sql, type Kysely } from 'kysely';

/**
 * Invoices. Everything an invoice shows is copied into it when it is created (CLAUDE.md, rule 6).
 * Once it has a number it is immutable (rule 1): triggers refuse any change but the status going
 * from issued to cancelled, and any change to its lines.
 */
// Migrations run against any schema state, so they use an untyped database.
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('invoice')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('kind', 'text', (col) =>
      col.notNull().check(sql`kind in ('invoice', 'cancellation')`),
    )
    .addColumn('status', 'text', (col) =>
      col.notNull().check(sql`status in ('draft', 'issued', 'cancelled')`),
    )
    .addColumn('legal_entity_id', 'uuid', (col) => col.notNull().references('legal_entity.id'))
    .addColumn('number', 'text')
    .addColumn('issued_at', 'timestamptz')
    .addColumn('issue_date', 'date')
    .addColumn('due_date', 'date')
    .addColumn('payment_term_days', 'integer')
    .addColumn('job_id', 'uuid', (col) => col.notNull().references('job.id'))
    .addColumn('visit_id', 'uuid', (col) => col.notNull().references('visit.id'))
    .addColumn('cancels_invoice_id', 'uuid', (col) => col.references('invoice.id'))
    .addColumn('job_number', 'text', (col) => col.notNull())
    .addColumn('purchase_order_number', 'text')
    .addColumn('service_date', 'date', (col) => col.notNull())
    .addColumn('seller', 'jsonb', (col) => col.notNull())
    .addColumn('bank_account', 'jsonb')
    .addColumn('recipient', 'jsonb', (col) => col.notNull())
    .addColumn('client', 'jsonb')
    .addColumn('service_location', 'jsonb', (col) => col.notNull())
    .addColumn('vat', 'jsonb', (col) => col.notNull())
    .addColumn('net_total_cents', 'integer', (col) => col.notNull())
    .addColumn('vat_cents', 'integer', (col) => col.notNull())
    .addColumn('gross_total_cents', 'integer', (col) => col.notNull())
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addCheckConstraint(
      'invoice_issued_has_number',
      sql`(status = 'draft') = (number is null) and (number is null) = (issue_date is null)`,
    )
    .execute();
  await sql`create unique index invoice_number_per_legal_entity on invoice (legal_entity_id, number) where number is not null`.execute(
    db,
  );
  // At most one valid invoice per visit; a cancelled one makes room for the next.
  await sql`create unique index invoice_one_per_visit on invoice (visit_id) where kind = 'invoice' and status in ('draft', 'issued')`.execute(
    db,
  );
  await sql`create index invoice_job on invoice (job_id)`.execute(db);

  await db.schema
    .createTable('invoice_line')
    .addColumn('invoice_id', 'uuid', (col) =>
      col.notNull().references('invoice.id').onDelete('cascade'),
    )
    .addColumn('position', 'integer', (col) => col.notNull())
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('description', 'text', (col) => col.notNull())
    .addColumn('quantity', 'integer', (col) => col.notNull())
    .addColumn('unit_price_cents', 'integer', (col) => col.notNull())
    .addColumn('amount_cents', 'integer', (col) => col.notNull())
    .addPrimaryKeyConstraint('invoice_line_pk', ['invoice_id', 'position'])
    .execute();

  await sql`
    create function invoice_immutable() returns trigger language plpgsql as $$
    begin
      if old.number is null then
        return case when tg_op = 'DELETE' then old else new end;
      end if;
      if tg_op = 'DELETE' then
        raise exception 'Rechnung % ist ausgestellt und unveränderlich', old.number;
      end if;
      if (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at')
         or (new.status <> old.status and not (old.status = 'issued' and new.status = 'cancelled')) then
        raise exception 'Rechnung % ist ausgestellt und unveränderlich', old.number;
      end if;
      return new;
    end $$`.execute(db);
  await sql`create trigger invoice_immutable before update or delete on invoice for each row execute function invoice_immutable()`.execute(
    db,
  );
  await sql`
    create function invoice_line_immutable() returns trigger language plpgsql as $$
    declare
      issued text;
    begin
      select number into issued from invoice
        where id = case when tg_op = 'INSERT' then new.invoice_id else old.invoice_id end;
      if issued is not null then
        raise exception 'Rechnung % ist ausgestellt und unveränderlich', issued;
      end if;
      return case when tg_op = 'DELETE' then old else new end;
    end $$`.execute(db);
  await sql`create trigger invoice_line_immutable before insert or update or delete on invoice_line for each row execute function invoice_line_immutable()`.execute(
    db,
  );
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('invoice_line').execute();
  await db.schema.dropTable('invoice').execute();
  await sql`drop function invoice_line_immutable`.execute(db);
  await sql`drop function invoice_immutable`.execute(db);
}
