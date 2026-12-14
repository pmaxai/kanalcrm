import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import type { Database } from '../db/schema.js';
import { sendProblem, type Problem } from '../problem.js';
import { viennaDate } from '../time.js';
import { parseOrReject, sendInvalid } from '../validation.js';
import { createExport, exportZip, listExports, loadExportSettings, pending } from './accounting.js';

type AccountingExport = components['schemas']['AccountingExport'];
type AccountingExportList = components['schemas']['AccountingExportList'];
type AccountingExportPending = components['schemas']['AccountingExportPending'];
type ExportSettings = components['schemas']['ExportSettings'];

const READ = ['accounting', 'management'] as const;

const month = z
  .string('Bitte einen Monat angeben.')
  .regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/, 'Bitte einen Monat als JJJJ-MM angeben.');
const monthQuery = z.object({ month });
const exportInput = z.object({ month }).strict();
const exportParams = z.object({ exportId: z.uuid() });
const account = z
  .string('Bitte ein Konto angeben.')
  .regex(/^[0-9]{1,10}$/, 'Bitte nur Ziffern, höchstens 10.');
const taxCode = z
  .string('Bitte einen Steuercode angeben.')
  .regex(/^[0-9]{1,3}$/, 'Bitte nur Ziffern, höchstens 3.');
const settingsInput = z
  .object({
    customerAccount: account,
    revenueAccount: account,
    revenueAccountExempt: account,
    bankAccount: account,
    taxCode,
    taxCodeExempt: taxCode,
  })
  .strict();

export function registerExportRoutes(
  app: FastifyInstance,
  deps: { db: Kysely<Database>; clock: () => Date },
): void {
  const { db, clock } = deps;

  app.get<{ Reply: AccountingExportList }>(
    '/accounting-exports',
    { config: { roles: READ } },
    async () => ({ items: await listExports(db) }),
  );

  app.get<{ Reply: AccountingExportPending | Problem }>(
    '/accounting-exports/pending',
    { config: { roles: READ } },
    async (request, reply) => {
      const query = parseOrReject(monthQuery, request.query, reply);
      if (!query) return reply;
      return pending(db, query.month);
    },
  );

  app.post<{ Reply: AccountingExport | Problem }>(
    '/accounting-exports',
    { config: { roles: ['accounting'] } },
    async (request, reply) => {
      const input = parseOrReject(exportInput, request.body, reply);
      if (!input) return reply;
      const now = clock();
      if (input.month > viennaDate(now).slice(0, 7)) {
        return sendInvalid(reply, [
          { pointer: '/month', detail: 'Der Monat darf nicht in der Zukunft liegen.' },
        ]);
      }
      const actor = request.identity?.subject ?? 'unbekannt';
      const created = await db
        .transaction()
        .execute((trx) => createExport(trx, input.month, actor, now));
      if (!created) {
        return sendProblem(
          reply,
          409,
          'Nichts zu übergeben',
          'Alle Rechnungen und Zahlungen bis zu diesem Monat sind schon übergeben.',
        );
      }
      return reply.code(201).send(created);
    },
  );

  app.get<{ Reply: Buffer | Problem }>(
    '/accounting-exports/:exportId/zip',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(exportParams, request.params, reply);
      if (!params) return reply;
      const zip = await exportZip(db, params.exportId);
      if (!zip) return sendProblem(reply, 404, 'Export nicht gefunden');
      return reply
        .header('content-type', 'application/zip')
        .header('content-disposition', `attachment; filename="${zip.name}"`)
        .header('cache-control', 'no-store')
        .send(Buffer.from(zip.content));
    },
  );

  app.get<{ Reply: ExportSettings }>(
    '/export-settings',
    { config: { roles: ['admin'] } },
    async () => loadExportSettings(db),
  );

  app.put<{ Reply: ExportSettings | Problem }>(
    '/export-settings',
    { config: { roles: ['admin'] } },
    async (request, reply) => {
      const input = parseOrReject(settingsInput, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      return db.transaction().execute(async (trx) => {
        const before = await loadExportSettings(trx);
        await trx
          .updateTable('export_settings')
          .set({
            customer_account: input.customerAccount,
            revenue_account: input.revenueAccount,
            revenue_account_exempt: input.revenueAccountExempt,
            bank_account: input.bankAccount,
            tax_code: input.taxCode,
            tax_code_exempt: input.taxCodeExempt,
            updated_at: new Date(),
          })
          .execute();
        const after = await loadExportSettings(trx);
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'export_settings.updated',
          entityType: 'export_settings',
          entityId: 'export_settings',
          changes: { before, after },
        });
        return after;
      });
    },
  );
}
