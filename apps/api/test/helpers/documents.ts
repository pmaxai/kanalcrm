import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database } from '../../src/db/schema.js';

/**
 * A signed work report in the CRM, straight in the database: for tests about completion and
 * invoices, where the signing itself does not matter. `signed-documents.test.ts` signs for real.
 */
export async function signedWorkReport(
  db: Kysely<Database>,
  visitId: string,
  at = new Date('2026-12-14T08:00:00Z'),
): Promise<string> {
  const crew = await db
    .selectFrom('visit_crew')
    .select('user_id')
    .where('visit_id', '=', visitId)
    .orderBy('is_lead_technician', 'desc')
    .executeTakeFirstOrThrow();
  const latest = await db
    .selectFrom('signed_document')
    .select(({ fn }) => fn.max('version').as('version'))
    .where('visit_id', '=', visitId)
    .executeTakeFirst();
  const id = randomUUID();
  await db
    .insertInto('signed_document')
    .values({
      id,
      visit_id: visitId,
      kind: 'work_report',
      version: (latest?.version ?? 0) + 1,
      sha256: '0'.repeat(64),
      size_bytes: 1,
      signatures: JSON.stringify({
        technician: { name: 'Anna Technikerin', signedAt: at.toISOString() },
        customer: { name: 'Mia Mieterin', signedAt: at.toISOString() },
      }),
      gross_total_cents: null,
      created_at: at,
      created_by: crew.user_id,
      received_at: at,
    })
    .execute();
  return id;
}
