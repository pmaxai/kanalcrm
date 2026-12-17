import { signedWorkReport } from './helpers/documents.js';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };
/** "Now" for the server: 14.12.2026, 19:00 in Vienna. */
const NOW = new Date('2026-12-14T18:00:00Z');

type Progress = {
  state: string;
  enRoute?: { at: string; reportedBy: { displayName: string } };
  onSite?: { at: string; reportedBy: { displayName: string } };
  completed?: { at: string; reportedBy: { displayName: string } };
};

describe('Statusmeldungen der Techniker', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let tech: { technician: string; anna: string };
  let jobBody: Record<string, unknown>;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    database = await createMigratedDatabase();
    await addStaff(database.db);
    await database.db
      .insertInto('app_user')
      .values({
        subject: 'sub-anna',
        username: 'anna',
        name: 'Anna Technikerin',
        roles: ['technician'],
      })
      .execute();
    const users = await database.db.selectFrom('app_user').select(['id', 'username']).execute();
    const id = (username: string) => users.find((user) => user.username === username)?.id ?? '';
    tech = { technician: id('techniker'), anna: id('anna') };

    app = buildApp({ db: database.db, verifyToken: signer.verifier, clock: () => NOW });
    as = requestAs(app, signer);
    await as('admin', 'POST', '/legal-entities', {
      name: 'Beispiel Kanalservice e.U.',
      legalForm: 'sole_proprietorship',
      address,
      defaultPaymentTermDays: 14,
      isDefault: true,
      vatPeriods: [{ validFrom: '2026-01-01', status: 'small_business' }],
      bankAccounts: [],
    });
    const customer = (
      await as('dispatcher', 'POST', '/customers', {
        type: 'private',
        lastName: 'Mieterin',
        billingAddress: address,
        phones: [],
        collectiveInvoice: false,
        purchaseOrderRequired: false,
        contacts: [],
      })
    ).json() as { id: string };
    const property = (
      await as('dispatcher', 'POST', '/properties', { address, units: [] })
    ).json() as { id: string };
    jobBody = {
      clientId: customer.id,
      billToId: customer.id,
      propertyId: property.id,
      problemArea: 'kitchen',
      description: 'Abfluss verstopft',
      urgency: 'normal',
      channel: 'phone',
    };
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
  });

  const newJob = async () =>
    ((await as('dispatcher', 'POST', '/jobs', jobBody)).json() as { id: string }).id;
  const plan = async (jobId: string, patch: object = {}) =>
    (
      (
        await as('dispatcher', 'POST', `/jobs/${jobId}/visits`, {
          plannedStart: '2026-12-14T07:00:00Z',
          durationMinutes: 90,
          crewIds: [tech.technician, tech.anna],
          leadTechnicianId: tech.anna,
          ...patch,
        })
      ).json() as { id: string }
    ).id;
  const report = (
    visitId: string,
    step: string,
    at: string,
    who: 'technician' | 'dispatcher' = 'technician',
  ) => as(who, 'POST', `/visits/${visitId}/progress`, { step, at });
  const jobStatus = async (jobId: string) =>
    ((await as('dispatcher', 'GET', `/jobs/${jobId}`)).json() as { status: string }).status;
  const workTimes = async (visitId: string) =>
    database.db
      .selectFrom('visit')
      .select(['work_started_at', 'work_ended_at'])
      .where('id', '=', visitId)
      .executeTakeFirstOrThrow();
  /**
   * Report and billing as the app records them before completing (directly in the database: no
   * price list here).
   */
  const recordBilling = async (visitId: string, start: string, end: string) => {
    await signedWorkReport(database.db, visitId);
    await database.db
      .insertInto('visit_report')
      .values({
        visit_id: visitId,
        side: 'inside',
        causes: ['Fett'],
        methods: ['Spirale'],
        result: 'resolved',
        version: 2,
      })
      .onConflict((oc) => oc.column('visit_id').doNothing())
      .execute();
    await database.db
      .updateTable('visit')
      .set({
        work_started_at: new Date(start),
        work_ended_at: new Date(end),
        outcome: 'success',
        distance_km: 12,
      })
      .where('id', '=', visitId)
      .execute();
  };
  const pointers = (response: { json: () => unknown }) =>
    (response.json() as { errors: { pointer: string }[] }).errors.map((error) => error.pointer);

  it('meldet unterwegs, vor Ort und abgeschlossen; Arbeitszeit und Auftrag folgen', async () => {
    const jobId = await newJob();
    const visitId = await plan(jobId);
    expect(await jobStatus(jobId)).toBe('scheduled');

    const enRoute = await report(visitId, 'en_route', '2026-12-14T06:40:00Z');
    expect(enRoute.statusCode).toBe(200);
    expectMatchesContract('/visits/{visitId}/progress', 'post', enRoute);
    const progress = (enRoute.json() as { progress: Progress }).progress;
    expect(progress).toEqual({
      state: 'en_route',
      enRoute: {
        at: '2026-12-14T06:40:00.000Z',
        reportedBy: { id: tech.technician, displayName: 'techniker' },
      },
    });
    expect(await jobStatus(jobId)).toBe('scheduled');

    expect((await report(visitId, 'on_site', '2026-12-14T07:05:00Z')).statusCode).toBe(200);
    expect(await jobStatus(jobId)).toBe('in_progress');
    expect((await workTimes(visitId)).work_started_at?.toISOString()).toBe(
      '2026-12-14T07:05:00.000Z',
    );

    // Abschließen geht nur mit Abrechnung; deren Arbeitsende gilt.
    await recordBilling(visitId, '2026-12-14T07:05:00Z', '2026-12-14T08:10:00Z');
    expect((await report(visitId, 'completed', '2026-12-14T08:10:00Z')).statusCode).toBe(200);
    expect(await jobStatus(jobId)).toBe('done');
    expect((await workTimes(visitId)).work_ended_at?.toISOString()).toBe(
      '2026-12-14T08:10:00.000Z',
    );

    // Das Büro sieht den Fortschritt am Auftrag und im Dispositionsplan.
    const visits = await as('dispatcher', 'GET', `/jobs/${jobId}/visits`);
    expectMatchesContract('/jobs/{jobId}/visits', 'get', visits);
    const listed = (visits.json() as { items: { progress: Progress }[] }).items[0]?.progress;
    expect(listed?.state).toBe('completed');
    expect(listed?.onSite?.at).toBe('2026-12-14T07:05:00.000Z');
    const schedule = await as(
      'dispatcher',
      'GET',
      '/visits?from=2026-12-13T23:00:00Z&to=2026-12-14T23:00:00Z',
    );
    expectMatchesContract('/visits', 'get', schedule);
    expect(
      (schedule.json() as { items: { visit: { progress: Progress } }[] }).items[0]?.visit.progress
        .state,
    ).toBe('completed');

    const history = await as('dispatcher', 'GET', `/jobs/${jobId}/history`);
    expectMatchesContract('/jobs/{jobId}/history', 'get', history);
    const entries = (
      history.json() as {
        items: { action: string; actor: string; progressStep?: string; progressAt?: string }[];
      }
    ).items.filter((entry) => entry.action === 'visit_progress');
    expect(entries.map((entry) => [entry.actor, entry.progressStep, entry.progressAt])).toEqual([
      ['techniker', 'en_route', '2026-12-14T06:40:00.000Z'],
      ['techniker', 'on_site', '2026-12-14T07:05:00.000Z'],
      ['techniker', 'completed', '2026-12-14T08:10:00.000Z'],
    ]);
  });

  it('nimmt dieselbe Meldung noch einmal an, ohne etwas zu ändern', async () => {
    const visitId = await plan(await newJob());
    await report(visitId, 'on_site', '2026-12-14T07:05:00Z');
    const again = await report(visitId, 'on_site', '2026-12-14T07:30:00Z');
    expect(again.statusCode).toBe(200);
    expect((again.json() as { progress: Progress }).progress.onSite?.at).toBe(
      '2026-12-14T07:05:00.000Z',
    );
    const rows = await database.db
      .selectFrom('audit_log')
      .select('id')
      .where('action', '=', 'visit.progress_reported')
      .execute();
    expect(rows).toHaveLength(1);
  });

  it('lässt Schritte aus, aber geht nie zurück und nicht vor die vorige Meldung', async () => {
    const visitId = await plan(await newJob());
    expect((await report(visitId, 'on_site', '2026-12-14T07:05:00Z')).statusCode).toBe(200);

    const back = await report(visitId, 'en_route', '2026-12-14T07:10:00Z');
    expect(back.statusCode).toBe(409);
    expect((back.json() as { detail: string }).detail).toBe(
      'Der Einsatz ist schon „vor Ort“ gemeldet.',
    );

    const before = await report(visitId, 'completed', '2026-12-14T07:00:00Z');
    expect(before.statusCode).toBe(400);
    expect(pointers(before)).toEqual(['/at']);

    const future = await report(visitId, 'completed', '2026-12-14T18:06:00Z');
    expect(future.statusCode).toBe(400);
    expect(pointers(future)).toEqual(['/at']);
    await recordBilling(visitId, '2026-12-14T07:05:00Z', '2026-12-14T18:00:00Z');
    expect((await report(visitId, 'completed', '2026-12-14T18:04:00Z')).statusCode).toBe(200);

    const invalid = await as('technician', 'POST', `/visits/${visitId}/progress`, {
      step: 'started',
      at: 'gestern',
    });
    expect(invalid.statusCode).toBe(400);
    expect(pointers(invalid).sort()).toEqual(['/at', '/step']);
  });

  it('behält eine schon erfasste Arbeitszeit', async () => {
    const visitId = await plan(await newJob());
    await recordBilling(visitId, '2026-12-14T07:15:00Z', '2026-12-14T08:00:00Z');
    await report(visitId, 'on_site', '2026-12-14T07:05:00Z');
    expect((await report(visitId, 'completed', '2026-12-14T08:30:00Z')).statusCode).toBe(200);
    const times = await workTimes(visitId);
    expect(times.work_started_at?.toISOString()).toBe('2026-12-14T07:15:00.000Z');
    expect(times.work_ended_at?.toISOString()).toBe('2026-12-14T08:00:00.000Z');
  });

  it('lässt den Auftrag in Arbeit, solange ein weiterer Einsatz offen ist', async () => {
    const jobId = await newJob();
    const first = await plan(jobId);
    const second = await plan(jobId, { plannedStart: '2026-12-15T07:00:00Z' });

    await recordBilling(first, '2026-12-14T07:05:00Z', '2026-12-14T08:30:00Z');
    await recordBilling(second, '2026-12-14T16:00:00Z', '2026-12-14T17:00:00Z');
    expect((await report(first, 'completed', '2026-12-14T08:30:00Z')).statusCode).toBe(200);
    expect(await jobStatus(jobId)).toBe('in_progress');
    expect((await report(second, 'completed', '2026-12-14T17:00:00Z')).statusCode).toBe(200);
    expect(await jobStatus(jobId)).toBe('done');
  });

  it('gilt nur für die Besetzung und nicht für abgesagte Einsätze oder stornierte Aufträge', async () => {
    const jobId = await newJob();
    const othersOnly = await plan(jobId, { crewIds: [tech.anna], leadTechnicianId: tech.anna });
    const notMine = await report(othersOnly, 'en_route', '2026-12-14T06:40:00Z');
    expect(notMine.statusCode).toBe(403);
    expect(
      (await report(othersOnly, 'en_route', '2026-12-14T06:40:00Z', 'dispatcher')).statusCode,
    ).toBe(403);
    expect(
      (await report('00000000-0000-4000-8000-000000000000', 'en_route', '2026-12-14T06:40:00Z'))
        .statusCode,
    ).toBe(404);

    const called = await plan(jobId);
    await as('dispatcher', 'POST', `/visits/${called}/cancel`, {});
    const onCalled = await report(called, 'en_route', '2026-12-14T06:40:00Z');
    expect(onCalled.statusCode).toBe(409);
    expect((onCalled.json() as { title: string }).title).toBe('Einsatz abgesagt');

    const cancelledJob = await newJob();
    const onCancelled = await plan(cancelledJob);
    await as('dispatcher', 'POST', `/jobs/${cancelledJob}/status`, {
      status: 'cancelled',
      reason: 'Kunde hat abgesagt',
    });
    const response = await report(onCancelled, 'en_route', '2026-12-14T06:40:00Z');
    expect(response.statusCode).toBe(409);
    expect((response.json() as { title: string }).title).toBe('Auftrag storniert');
  });

  it('zeigt den Fortschritt auch unter „Meine Einsätze“', async () => {
    const visitId = await plan(await newJob());
    await report(visitId, 'en_route', '2026-12-14T06:40:00Z');
    const mine = await as(
      'technician',
      'GET',
      '/my-visits?from=2026-12-13T23:00:00Z&to=2026-12-14T23:00:00Z',
    );
    expectMatchesContract('/my-visits', 'get', mine);
    expect((mine.json() as { items: { progress: Progress }[] }).items[0]?.progress.state).toBe(
      'en_route',
    );
  });
});
