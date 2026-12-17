import type { FastifyInstance, FastifyReply } from 'fastify';
import { sql, type Kysely, type Selectable, type Transaction } from 'kysely';
import { z } from 'zod';
import type { components } from '@kanalcrm/contracts';
import { writeAudit } from '../audit.js';
import { updateDamageReportsOfJob } from '../damage-reports/versions.js';
import type { Database, InsurerTable } from '../db/schema.js';
import { address, email, localDate, optionalPhone, optionalText, requiredText } from '../fields.js';
import { sendProblem, type Problem } from '../problem.js';
import { differences, present } from '../records.js';
import { parseOrReject, sendInvalid } from '../validation.js';

type Insurer = components['schemas']['Insurer'];
type InsurerList = components['schemas']['InsurerList'];
type InsuranceClaim = components['schemas']['InsuranceClaim'];
type InvoiceInsurance = components['schemas']['InvoiceInsurance'];
type Db = Kysely<Database> | Transaction<Database>;

const READ = ['dispatcher', 'accounting', 'management'] as const;
/** Decision of the product owner: whoever takes the job can add an insurer right away. */
const WRITE = ['dispatcher', 'accounting'] as const;

const insurerInput = z
  .object({
    name: requiredText(200),
    phone: optionalPhone,
    email,
    claimsEmail: email,
    address: address.optional(),
    reportRequirements: optionalText(2000),
  })
  .strict();
const insurerUpdate = insurerInput.extend({ version: z.number().int().min(1) }).strict();
const insurerParams = z.object({ insurerId: z.uuid() });
const jobParams = z.object({ jobId: z.uuid() });
const claimInput = z
  .object({
    insurerId: z.uuid('Bitte einen Versicherer wählen.'),
    policyNumber: optionalText(100),
    claimNumber: optionalText(100),
    damageDate: localDate.optional(),
    policyholderId: z.uuid('Bitte den Versicherungsnehmer wählen.'),
    directSettlement: z.boolean().optional(),
  })
  .strict();

function toInsurer(row: Selectable<InsurerTable>): Insurer {
  return present({
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    claimsEmail: row.claims_email,
    address:
      row.street && row.postal_code && row.city && row.country
        ? { street: row.street, postalCode: row.postal_code, city: row.city, country: row.country }
        : undefined,
    reportRequirements: row.report_requirements,
    version: row.version,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }) as Insurer;
}

function insurerColumns(input: z.infer<typeof insurerInput>) {
  return {
    name: input.name,
    phone: input.phone ?? null,
    email: input.email ?? null,
    claims_email: input.claimsEmail ?? null,
    street: input.address?.street ?? null,
    postal_code: input.address?.postalCode ?? null,
    city: input.address?.city ?? null,
    country: input.address?.country ?? null,
    report_requirements: input.reportRequirements ?? null,
  };
}

async function nameTaken(db: Db, name: string, except?: string): Promise<boolean> {
  let select = db
    .selectFrom('insurer')
    .select('id')
    .where(sql<string>`lower(name)`, '=', name.toLowerCase());
  if (except) select = select.where('id', '<>', except);
  return (await select.executeTakeFirst()) !== undefined;
}

/** The insurance claim of a job, if it has one. */
export async function loadInsuranceClaim(
  db: Db,
  jobId: string,
): Promise<InsuranceClaim | undefined> {
  const row = await db
    .selectFrom('insurance_claim as ic')
    .innerJoin('insurer as i', 'i.id', 'ic.insurer_id')
    .innerJoin('customer as c', 'c.id', 'ic.policyholder_id')
    .select([
      'ic.policy_number',
      'ic.claim_number',
      'ic.damage_date',
      'ic.direct_settlement',
      'ic.updated_at',
      'i.id as insurer_id',
      'i.name as insurer_name',
      'c.id as customer_id',
      'c.number as customer_number',
      'c.display_name as customer_name',
    ])
    .where('ic.job_id', '=', jobId)
    .executeTakeFirst();
  if (!row) return undefined;
  return present({
    insurer: { id: row.insurer_id, name: row.insurer_name },
    policyNumber: row.policy_number,
    claimNumber: row.claim_number,
    damageDate: row.damage_date,
    policyholder: {
      id: row.customer_id,
      number: row.customer_number,
      displayName: row.customer_name,
    },
    directSettlement: row.direct_settlement || undefined,
    updatedAt: row.updated_at.toISOString(),
  }) as InsuranceClaim;
}

/** What an invoice copies of the claim when issued (CLAUDE.md, rule 6). */
export async function insuranceForInvoice(
  db: Db,
  jobId: string,
): Promise<InvoiceInsurance | undefined> {
  const claim = await loadInsuranceClaim(db, jobId);
  return (
    claim &&
    (present({
      insurerName: claim.insurer.name,
      policyNumber: claim.policyNumber,
      claimNumber: claim.claimNumber,
      damageDate: claim.damageDate,
      policyholderName: claim.policyholder.displayName,
    }) as InvoiceInsurance)
  );
}

export function registerInsurerRoutes(app: FastifyInstance, deps: { db: Kysely<Database> }): void {
  const { db } = deps;
  const duplicate = (reply: FastifyReply) =>
    sendProblem(
      reply,
      409,
      'Versicherer gibt es schon',
      'Einen Versicherer mit diesem Namen gibt es schon.',
    );

  app.get<{ Reply: InsurerList }>('/insurers', { config: { roles: READ } }, async () => {
    const rows = await db
      .selectFrom('insurer')
      .selectAll()
      .orderBy(sql`lower(name)`)
      .execute();
    return { items: rows.map(toInsurer) };
  });

  app.get<{ Reply: Insurer | Problem }>(
    '/insurers/:insurerId',
    { config: { roles: READ } },
    async (request, reply) => {
      const params = parseOrReject(insurerParams, request.params, reply);
      if (!params) return reply;
      const row = await db
        .selectFrom('insurer')
        .selectAll()
        .where('id', '=', params.insurerId)
        .executeTakeFirst();
      if (!row) return sendProblem(reply, 404, 'Versicherer nicht gefunden');
      return toInsurer(row);
    },
  );

  app.post<{ Reply: Insurer | Problem }>(
    '/insurers',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const input = parseOrReject(insurerInput, request.body, reply);
      if (!input) return reply;
      if (await nameTaken(db, input.name)) return duplicate(reply);
      const actor = request.identity?.subject ?? 'unbekannt';
      const created = await db.transaction().execute(async (trx) => {
        const row = await trx
          .insertInto('insurer')
          .values(insurerColumns(input))
          .returningAll()
          .executeTakeFirstOrThrow();
        const insurer = toInsurer(row);
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'insurer.created',
          entityType: 'insurer',
          entityId: row.id,
          changes: insurer,
        });
        return insurer;
      });
      return reply.code(201).send(created);
    },
  );

  app.put<{ Reply: Insurer | Problem }>(
    '/insurers/:insurerId',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const params = parseOrReject(insurerParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(insurerUpdate, request.body, reply);
      if (!input) return reply;
      if (await nameTaken(db, input.name, params.insurerId)) return duplicate(reply);
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db.transaction().execute(async (trx) => {
        const row = await trx
          .selectFrom('insurer')
          .selectAll()
          .where('id', '=', params.insurerId)
          .forUpdate()
          .executeTakeFirst();
        if (!row) return 'not-found' as const;
        if (row.version !== input.version) return 'stale' as const;
        const updated = await trx
          .updateTable('insurer')
          .set({ ...insurerColumns(input), version: row.version + 1, updated_at: new Date() })
          .where('id', '=', row.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        const before = toInsurer(row);
        const after = toInsurer(updated);
        const changes = differences(before, after);
        if (Object.keys(changes).length > 0) {
          await writeAudit(trx, {
            actorSubject: actor,
            action: 'insurer.updated',
            entityType: 'insurer',
            entityId: row.id,
            changes,
          });
        }
        return after;
      });
      if (result === 'not-found') return sendProblem(reply, 404, 'Versicherer nicht gefunden');
      if (result === 'stale') {
        return sendProblem(
          reply,
          409,
          'Inzwischen geändert',
          'Der Versicherer wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
        );
      }
      return result;
    },
  );

  app.put<{ Reply: InsuranceClaim | Problem }>(
    '/jobs/:jobId/insurance-claim',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const params = parseOrReject(jobParams, request.params, reply);
      if (!params) return reply;
      const input = parseOrReject(claimInput, request.body, reply);
      if (!input) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db.transaction().execute(async (trx) => {
        const job = await trx
          .selectFrom('job')
          .select(['id', 'status'])
          .where('id', '=', params.jobId)
          .forUpdate()
          .executeTakeFirst();
        if (!job) return 'not-found' as const;
        if (job.status === 'cancelled') return 'cancelled' as const;
        const insurer = await trx
          .selectFrom('insurer')
          .select('id')
          .where('id', '=', input.insurerId)
          .executeTakeFirst();
        const policyholder = await trx
          .selectFrom('customer')
          .select('id')
          .where('id', '=', input.policyholderId)
          .executeTakeFirst();
        const errors = [
          ...(insurer
            ? []
            : [{ pointer: '/insurerId', detail: 'Diesen Versicherer gibt es nicht.' }]),
          ...(policyholder
            ? []
            : [{ pointer: '/policyholderId', detail: 'Diesen Kunden gibt es nicht.' }]),
        ];
        if (errors.length > 0) return { errors };

        const before = await loadInsuranceClaim(trx, job.id);
        const values = {
          insurer_id: input.insurerId,
          policy_number: input.policyNumber ?? null,
          claim_number: input.claimNumber ?? null,
          damage_date: input.damageDate ?? null,
          policyholder_id: input.policyholderId,
          direct_settlement: input.directSettlement ?? false,
          updated_at: new Date(),
        };
        await trx
          .insertInto('insurance_claim')
          .values({ job_id: job.id, ...values })
          .onConflict((conflict) => conflict.column('job_id').doUpdateSet(values))
          .execute();
        const after = (await loadInsuranceClaim(trx, job.id)) as InsuranceClaim;
        const { updatedAt: _before, ...was } = before ?? ({} as InsuranceClaim);
        const { updatedAt: _after, ...now } = after;
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'job.insurance_claim_set',
          entityType: 'job',
          entityId: job.id,
          changes: before ? differences(was, now) : now,
        });
        // Insurer and claim number are part of the damage report.
        await updateDamageReportsOfJob(trx, job.id, { actor, now: new Date() });
        return after;
      });
      if (result === 'not-found') return sendProblem(reply, 404, 'Auftrag nicht gefunden');
      if (result === 'cancelled') {
        return sendProblem(
          reply,
          409,
          'Auftrag storniert',
          'Ein stornierter Auftrag bekommt keinen Versicherungsfall.',
        );
      }
      if ('errors' in result) {
        return sendInvalid(reply, result.errors);
      }
      return result;
    },
  );

  app.delete<{ Reply: Problem | null }>(
    '/jobs/:jobId/insurance-claim',
    { config: { roles: WRITE } },
    async (request, reply) => {
      const params = parseOrReject(jobParams, request.params, reply);
      if (!params) return reply;
      const actor = request.identity?.subject ?? 'unbekannt';
      const result = await db.transaction().execute(async (trx) => {
        const job = await trx
          .selectFrom('job')
          .select(['id', 'status'])
          .where('id', '=', params.jobId)
          .forUpdate()
          .executeTakeFirst();
        if (!job) return 'not-found' as const;
        const before = await loadInsuranceClaim(trx, job.id);
        if (!before) return 'none' as const;
        await trx.deleteFrom('insurance_claim').where('job_id', '=', job.id).execute();
        const { updatedAt: _ignored, ...removed } = before;
        await writeAudit(trx, {
          actorSubject: actor,
          action: 'job.insurance_claim_removed',
          entityType: 'job',
          entityId: job.id,
          changes: removed,
        });
        await updateDamageReportsOfJob(trx, job.id, { actor, now: new Date() });
        return 'removed' as const;
      });
      if (result === 'not-found') return sendProblem(reply, 404, 'Auftrag nicht gefunden');
      if (result === 'none') return sendProblem(reply, 404, 'Kein Versicherungsfall');
      return reply.code(204).send(null);
    },
  );
}
