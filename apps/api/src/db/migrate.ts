import type { Kysely } from 'kysely';
import { Migrator, type Migration, type MigrationProvider } from 'kysely/migration';
import * as m0001 from './migrations/0001_audit_log.js';
import * as m0002 from './migrations/0002_users.js';
import * as m0003 from './migrations/0003_customers.js';
import * as m0004 from './migrations/0004_properties.js';
import * as m0005 from './migrations/0005_legal_entities.js';
import * as m0006 from './migrations/0006_jobs.js';
import * as m0007 from './migrations/0007_visits.js';
import * as m0008 from './migrations/0008_price_lists.js';
import * as m0009 from './migrations/0009_visit_billing.js';
import * as m0010 from './migrations/0010_customer_pricing.js';
import * as m0011 from './migrations/0011_invoices.js';
import * as m0012 from './migrations/0012_invoice_cancellation.js';
import * as m0013 from './migrations/0013_review_queue.js';
import * as m0014 from './migrations/0014_outgoing_mail.js';
import * as m0015 from './migrations/0015_visit_mail.js';
import * as m0016 from './migrations/0016_mail_templates.js';
import * as m0017 from './migrations/0017_payments.js';
import * as m0018 from './migrations/0018_dunning.js';
import * as m0019 from './migrations/0019_dunning_mail.js';
import * as m0020 from './migrations/0020_dunning_hold.js';
import * as m0021 from './migrations/0021_accounting_export.js';
import * as m0022 from './migrations/0022_external_revenue.js';
import * as m0023 from './migrations/0023_collective_invoice.js';
import * as m0024 from './migrations/0024_insurance.js';
import * as m0025 from './migrations/0025_visit_progress.js';
import * as m0026 from './migrations/0026_address_register.js';
import * as m0027 from './migrations/0027_start_sites.js';
import * as m0028 from './migrations/0028_visit_routes.js';
import * as m0029 from './migrations/0029_visit_reports.js';
import * as m0030 from './migrations/0030_media_assets.js';
import * as m0031 from './migrations/0031_damage_reports.js';
import * as m0032 from './migrations/0032_media_annotations.js';
import * as m0033 from './migrations/0033_signed_documents.js';
import * as m0034 from './migrations/0034_legal_texts.js';
import * as m0035 from './migrations/0035_videos.js';
import * as m0036 from './migrations/0036_video_shares.js';
import * as m0037 from './migrations/0037_radio.js';
import * as m0038 from './migrations/0038_radio_device_keys.js';

/**
 * Migrations are listed here explicitly so the compiled build does not depend on the file system layout.
 * New migrations: next number, never change or reorder existing ones.
 */
const migrations: Record<string, Migration> = {
  '0001_audit_log': m0001,
  '0002_users': m0002,
  '0003_customers': m0003,
  '0004_properties': m0004,
  '0005_legal_entities': m0005,
  '0006_jobs': m0006,
  '0007_visits': m0007,
  '0008_price_lists': m0008,
  '0009_visit_billing': m0009,
  '0010_customer_pricing': m0010,
  '0011_invoices': m0011,
  '0012_invoice_cancellation': m0012,
  '0013_review_queue': m0013,
  '0014_outgoing_mail': m0014,
  '0015_visit_mail': m0015,
  '0016_mail_templates': m0016,
  '0017_payments': m0017,
  '0018_dunning': m0018,
  '0019_dunning_mail': m0019,
  '0020_dunning_hold': m0020,
  '0021_accounting_export': m0021,
  '0022_external_revenue': m0022,
  '0023_collective_invoice': m0023,
  '0024_insurance': m0024,
  '0025_visit_progress': m0025,
  '0026_address_register': m0026,
  '0027_start_sites': m0027,
  '0028_visit_routes': m0028,
  '0029_visit_reports': m0029,
  '0030_media_assets': m0030,
  '0031_damage_reports': m0031,
  '0032_media_annotations': m0032,
  '0033_signed_documents': m0033,
  '0034_legal_texts': m0034,
  '0035_videos': m0035,
  '0036_video_shares': m0036,
  '0037_radio': m0037,
  '0038_radio_device_keys': m0038,
};

const provider: MigrationProvider = {
  getMigrations: () => Promise.resolve(migrations),
};

/** Applies all pending migrations and returns the names of those applied in this run. */
// Migrations work on any schema state, so the database is typed loosely here.
export async function migrateToLatest(db: Kysely<any>): Promise<string[]> {
  const migrator = new Migrator({ db, provider });
  const { error, results } = await migrator.migrateToLatest();
  if (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
  return (results ?? [])
    .filter((result) => result.status === 'Success')
    .map((result) => result.migrationName);
}
