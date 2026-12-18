import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateToLatest } from '../src/db/migrate.js';
import { createTestDatabase, type TestDatabase } from './helpers/database.js';

describe('database migrations', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase();
  });
  afterAll(async () => {
    await database.drop();
  });

  it('applies every migration once and nothing on the second run', async () => {
    expect(await migrateToLatest(database.db)).toEqual([
      '0001_audit_log',
      '0002_users',
      '0003_customers',
      '0004_properties',
      '0005_legal_entities',
      '0006_jobs',
      '0007_visits',
      '0008_price_lists',
      '0009_visit_billing',
      '0010_customer_pricing',
      '0011_invoices',
      '0012_invoice_cancellation',
      '0013_review_queue',
      '0014_outgoing_mail',
      '0015_visit_mail',
      '0016_mail_templates',
      '0017_payments',
      '0018_dunning',
      '0019_dunning_mail',
      '0020_dunning_hold',
      '0021_accounting_export',
      '0022_external_revenue',
      '0023_collective_invoice',
      '0024_insurance',
      '0025_visit_progress',
      '0026_address_register',
      '0027_start_sites',
      '0028_visit_routes',
      '0029_visit_reports',
      '0030_media_assets',
      '0031_damage_reports',
      '0032_media_annotations',
      '0033_signed_documents',
      '0034_legal_texts',
      '0035_videos',
      '0036_video_shares',
      '0037_radio',
      '0038_radio_device_keys',
    ]);
    expect(await migrateToLatest(database.db)).toEqual([]);
  });

  it('keeps the audit log append-only', async () => {
    const db = database.db;
    const inserted = await db
      .insertInto('audit_log')
      .values({
        actor_subject: 'user-1',
        action: 'create',
        entity_type: 'job',
        entity_id: 'job-1',
        changes: JSON.stringify({ status: 'new' }),
      })
      .returning(['id', 'occurred_at'])
      .executeTakeFirstOrThrow();
    expect(inserted.occurred_at).toBeInstanceOf(Date);

    await expect(
      sql`UPDATE audit_log SET action = 'tampered' WHERE id = ${inserted.id}`.execute(db),
    ).rejects.toThrow(/append-only/);
    await expect(sql`DELETE FROM audit_log WHERE id = ${inserted.id}`.execute(db)).rejects.toThrow(
      /append-only/,
    );
    await expect(sql`TRUNCATE audit_log`.execute(db)).rejects.toThrow(/append-only/);

    const rows = await db.selectFrom('audit_log').select('action').execute();
    expect(rows).toEqual([{ action: 'create' }]);
  });
});
