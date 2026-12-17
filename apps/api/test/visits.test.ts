import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };

describe('teams and visits', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let tech: { technician: string; anna: string; ben: string; dispatcher: string };
  let jobBody: Record<string, unknown>;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    database = await createMigratedDatabase();
    await addStaff(database.db);
    await database.db
      .insertInto('app_user')
      .values([
        { subject: 'sub-anna', username: 'anna', name: 'Anna Technikerin', roles: ['technician'] },
        { subject: 'sub-ben', username: 'ben', name: 'Ben Techniker', roles: ['technician'] },
      ])
      .execute();
    const users = await database.db.selectFrom('app_user').select(['id', 'username']).execute();
    const id = (username: string) => users.find((user) => user.username === username)?.id ?? '';
    tech = {
      technician: id('techniker'),
      anna: id('anna'),
      ben: id('ben'),
      dispatcher: id('disponentin'),
    };

    app = buildApp({ db: database.db, verifyToken: signer.verifier });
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
    ).json() as {
      id: string;
    };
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

  const newJob = async (who: 'dispatcher' | 'technician' = 'dispatcher') =>
    ((await as(who, 'POST', '/jobs', jobBody)).json() as { id: string }).id;
  const visit = (patch: object = {}) => ({
    plannedStart: '2026-12-14T07:00:00Z',
    durationMinutes: 90,
    crewIds: [tech.anna, tech.ben],
    leadTechnicianId: tech.ben,
    notes: 'Schlüssel beim Hausbesorger',
    ...patch,
  });
  const plan = (
    jobId: string,
    body: object = visit(),
    who: 'dispatcher' | 'technician' = 'dispatcher',
  ) => as(who, 'POST', `/jobs/${jobId}/visits`, body);
  const pointers = (response: { json: () => unknown }) =>
    (response.json() as { errors: { pointer: string }[] }).errors.map((error) => error.pointer);
  const jobStatus = async (jobId: string) =>
    ((await as('dispatcher', 'GET', `/jobs/${jobId}`)).json() as { status: string }).status;

  describe('Teams', () => {
    it('listet Techniker und legt ein Team mit Standard-Einsatzleiter an', async () => {
      const technicians = await as('dispatcher', 'GET', '/technicians');
      expectMatchesContract('/technicians', 'get', technicians);
      expect(
        (technicians.json() as { items: { displayName: string }[] }).items.map(
          (t) => t.displayName,
        ),
      ).toEqual(['Anna Technikerin', 'Ben Techniker', 'techniker']);

      const response = await as('admin', 'POST', '/teams', {
        name: 'Team Nord',
        memberIds: [tech.ben, tech.anna],
        defaultLeadTechnicianId: tech.ben,
      });
      expect(response.statusCode).toBe(201);
      expectMatchesContract('/teams', 'post', response);
      expect(response.json()).toMatchObject({
        name: 'Team Nord',
        members: [{ displayName: 'Anna Technikerin' }, { displayName: 'Ben Techniker' }],
        defaultLeadTechnician: { id: tech.ben },
      });

      const list = await as('dispatcher', 'GET', '/teams');
      expectMatchesContract('/teams', 'get', list);
      expect((list.json() as { items: unknown[] }).items).toHaveLength(1);
    });

    it.each([
      [
        'Mitglied ohne Rolle Techniker',
        () => ({ name: 'X', memberIds: [tech.anna, tech.dispatcher] }),
        '/memberIds/1',
      ],
      [
        'Einsatzleiter außerhalb des Teams',
        () => ({ name: 'X', memberIds: [tech.anna], defaultLeadTechnicianId: tech.ben }),
        '/defaultLeadTechnicianId',
      ],
      ['kein Mitglied', () => ({ name: 'X', memberIds: [] }), '/memberIds'],
    ])('lehnt %s ab', async (_, body, pointer) => {
      const response = await as('admin', 'POST', '/teams', body());
      expect(response.statusCode).toBe(400);
      expect(pointers(response)).toContain(pointer);
    });

    it('ändert mit Version, löscht und lässt nur Admins schreiben', async () => {
      const team = (
        await as('admin', 'POST', '/teams', { name: 'Team Nord', memberIds: [tech.anna] })
      ).json() as {
        id: string;
      };
      expect(
        (await as('dispatcher', 'POST', '/teams', { name: 'Y', memberIds: [tech.anna] }))
          .statusCode,
      ).toBe(403);

      const updated = await as('admin', 'PUT', `/teams/${team.id}`, {
        name: 'Team Süd',
        memberIds: [tech.anna, tech.ben],
        version: 1,
      });
      expectMatchesContract('/teams/{teamId}', 'put', updated);
      expect(updated.json()).toMatchObject({ name: 'Team Süd', version: 2 });
      expect(
        (
          await as('admin', 'PUT', `/teams/${team.id}`, {
            name: 'Alt',
            memberIds: [tech.anna],
            version: 1,
          })
        ).statusCode,
      ).toBe(409);

      expect((await as('dispatcher', 'DELETE', `/teams/${team.id}`)).statusCode).toBe(403);
      expect((await as('admin', 'DELETE', `/teams/${team.id}`)).statusCode).toBe(204);
      expect((await as('admin', 'DELETE', `/teams/${team.id}`)).statusCode).toBe(404);
    });
  });

  describe('Einsätze planen', () => {
    it('plant einen Einsatz mit Besetzung und setzt den Auftrag auf „Geplant“', async () => {
      const jobId = await newJob();

      const response = await plan(jobId);

      expect(response.statusCode).toBe(201);
      expectMatchesContract('/jobs/{jobId}/visits', 'post', response);
      expect(response.json()).toMatchObject({
        jobId,
        status: 'planned',
        plannedStart: '2026-12-14T07:00:00.000Z',
        plannedEnd: '2026-12-14T08:30:00.000Z',
        durationMinutes: 90,
        leadTechnician: { id: tech.ben },
        crew: [{ id: tech.ben }, { id: tech.anna }],
        conflicts: [],
      });
      expect(await jobStatus(jobId)).toBe('scheduled');
    });

    it.each([
      ['Beginn außerhalb des Rasters', { plannedStart: '2026-12-14T07:10:00Z' }, '/plannedStart'],
      ['Dauer außerhalb des Rasters', { durationMinutes: 20 }, '/durationMinutes'],
      [
        'Einsatzleiter außerhalb der Besetzung',
        { crewIds: [() => tech.anna], leadTechnicianId: () => tech.ben },
        '/leadTechnicianId',
      ],
      [
        'Besetzung ohne Rolle Techniker',
        { crewIds: [() => tech.dispatcher], leadTechnicianId: () => tech.dispatcher },
        '/crewIds/0',
      ],
    ])('lehnt %s ab', async (_, patch, pointer) => {
      const resolved = JSON.parse(
        JSON.stringify(patch, (_key, value: unknown) =>
          typeof value === 'function' ? (value as () => string)() : value,
        ),
      ) as object;
      const response = await plan(await newJob(), visit(resolved));
      expect(response.statusCode).toBe(400);
      expectMatchesContract('/jobs/{jobId}/visits', 'post', response);
      expect(pointers(response)).toContain(pointer);
    });

    it('warnt bei Überschneidungen, speichert aber trotzdem', async () => {
      const first = (await plan(await newJob())).json() as { id: string };
      const secondJob = await newJob();

      const overlap = await plan(
        secondJob,
        visit({
          plannedStart: '2026-12-14T08:00:00Z',
          crewIds: [tech.anna],
          leadTechnicianId: tech.anna,
        }),
      );
      const adjacent = await plan(
        await newJob(),
        visit({
          plannedStart: '2026-12-14T08:30:00Z',
          crewIds: [tech.ben],
          leadTechnicianId: tech.ben,
        }),
      );

      expect(overlap.statusCode).toBe(201);
      expect(overlap.json()).toMatchObject({
        conflicts: [
          {
            visitId: first.id,
            technician: { id: tech.anna },
            plannedStart: '2026-12-14T07:00:00.000Z',
          },
        ],
      });
      expect(adjacent.json()).toMatchObject({ conflicts: [] });
      const list = await as('accounting', 'GET', `/jobs/${secondJob}/visits`);
      expectMatchesContract('/jobs/{jobId}/visits', 'get', list);
    });

    it('verschiebt mit Version und meldet danach keine Überschneidung mehr', async () => {
      const a = (await plan(await newJob())).json() as { id: string };
      const b = (await plan(await newJob())).json() as { id: string; version: number };

      const moved = await as('dispatcher', 'PUT', `/visits/${b.id}`, {
        ...visit({ plannedStart: '2026-12-14T09:00:00Z' }),
        version: b.version,
      });
      expect(moved.statusCode).toBe(200);
      expectMatchesContract('/visits/{visitId}', 'put', moved);
      expect(moved.json()).toMatchObject({ conflicts: [], version: 2 });
      expect(
        (await as('dispatcher', 'PUT', `/visits/${b.id}`, { ...visit(), version: 1 })).statusCode,
      ).toBe(409);
      expect(a.id).not.toBe(b.id);
    });

    it('sagt ab, ohne zu löschen, und setzt den Auftrag zurück, wenn nichts mehr geplant ist', async () => {
      const jobId = await newJob();
      const first = (await plan(jobId)).json() as { id: string };
      const second = (
        await plan(jobId, visit({ plannedStart: '2026-12-15T07:00:00Z' }))
      ).json() as { id: string };

      const cancelled = await as('dispatcher', 'POST', `/visits/${first.id}/cancel`, {
        reason: 'Kunde nicht da',
      });
      expectMatchesContract('/visits/{visitId}/cancel', 'post', cancelled);
      expect(cancelled.json()).toMatchObject({
        status: 'cancelled',
        cancellationReason: 'Kunde nicht da',
        conflicts: [],
      });
      expect(await jobStatus(jobId)).toBe('scheduled');

      await as('dispatcher', 'POST', `/visits/${second.id}/cancel`, {});
      expect(await jobStatus(jobId)).toBe('open');
      expect(
        (await as('dispatcher', 'PUT', `/visits/${first.id}`, { ...visit(), version: 2 }))
          .statusCode,
      ).toBe(409);

      const visits = (await as('dispatcher', 'GET', `/jobs/${jobId}/visits`)).json() as {
        items: { status: string }[];
      };
      expect(visits.items.map((v) => v.status)).toEqual(['cancelled', 'cancelled']);
    });

    it('plant keine Einsätze für erledigte Aufträge', async () => {
      const jobId = await newJob();
      await as('dispatcher', 'POST', `/jobs/${jobId}/status`, { status: 'done' });
      const response = await plan(jobId);
      expect(response.statusCode).toBe(409);
      expectMatchesContract('/jobs/{jobId}/visits', 'post', response);
    });

    it('zeigt Planung und Absage im Verlauf des Auftrags', async () => {
      const jobId = await newJob();
      const planned = (await plan(jobId)).json() as { id: string; version: number };
      await as('dispatcher', 'PUT', `/visits/${planned.id}`, {
        ...visit({ plannedStart: '2026-12-14T08:00:00Z' }),
        version: planned.version,
      });
      await as('dispatcher', 'POST', `/visits/${planned.id}/cancel`, { reason: 'Verschoben' });

      const history = await as('management', 'GET', `/jobs/${jobId}/history`);
      expectMatchesContract('/jobs/{jobId}/history', 'get', history);
      expect((history.json() as { items: unknown[] }).items).toMatchObject([
        { action: 'created' },
        { action: 'status_changed', toStatus: 'scheduled', reason: 'Einsatz geplant' },
        { action: 'visit_planned', visitStart: '2026-12-14T07:00:00.000Z' },
        {
          action: 'visit_changed',
          visitStart: '2026-12-14T08:00:00.000Z',
          fields: ['plannedStart'],
        },
        { action: 'visit_cancelled', reason: 'Verschoben' },
        { action: 'status_changed', toStatus: 'open' },
      ]);
    });
  });

  describe('Folgetermine von Technikern', () => {
    const own = () => visit({ crewIds: [tech.technician], leadTechnicianId: tech.technician });

    it('erlaubt einen Einsatz für einen selbst angelegten Auftrag', async () => {
      const jobId = await newJob('technician');
      expect((await plan(jobId, own(), 'technician')).statusCode).toBe(201);
    });

    it('erlaubt einen Folgetermin nach einem eigenen Einsatz', async () => {
      const jobId = await newJob();
      expect((await plan(jobId, own(), 'technician')).statusCode).toBe(403);
      await plan(jobId, own());
      expect(
        (await plan(jobId, visit({ ...own(), plannedStart: '2026-12-16T07:00:00Z' }), 'technician'))
          .statusCode,
      ).toBe(201);
    });

    it('verlangt, dass der Techniker selbst dabei ist', async () => {
      const jobId = await newJob('technician');
      const response = await plan(
        jobId,
        visit({ crewIds: [tech.anna], leadTechnicianId: tech.anna }),
        'technician',
      );
      expect(response.statusCode).toBe(403);
      expectMatchesContract('/jobs/{jobId}/visits', 'post', response);
    });

    it('lässt Techniker Einsätze weder ansehen noch ändern oder absagen', async () => {
      const jobId = await newJob('technician');
      const created = (await plan(jobId, own(), 'technician')).json() as { id: string };
      expect((await as('technician', 'GET', `/jobs/${jobId}/visits`)).statusCode).toBe(403);
      expect(
        (await as('technician', 'PUT', `/visits/${created.id}`, { ...own(), version: 1 }))
          .statusCode,
      ).toBe(403);
      expect((await as('technician', 'POST', `/visits/${created.id}/cancel`, {})).statusCode).toBe(
        403,
      );
    });
  });

  describe('Dispositionsplan', () => {
    const schedule = (from: string, to: string, who: 'dispatcher' | 'accounting' = 'dispatcher') =>
      as(who, 'GET', `/visits?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    type Entry = {
      visit: { id: string; plannedStart: string; conflicts: unknown[] };
      job: { id: string; number: string; urgency: string; property: { displayName: string } };
    };

    it('zeigt geplante Einsätze im Zeitraum mit Auftrag und Überschneidungen', async () => {
      const first = await newJob();
      const second = await newJob();
      // Reicht von der Nacht davor in den Tag hinein.
      await plan(
        first,
        visit({
          plannedStart: '2026-12-13T21:00:00Z',
          durationMinutes: 240,
          crewIds: [tech.ben],
          leadTechnicianId: tech.ben,
        }),
      );
      const a = (await plan(first, visit({ plannedStart: '2026-12-14T08:00:00Z' }))).json() as {
        id: string;
      };
      await plan(
        second,
        visit({
          plannedStart: '2026-12-14T08:30:00Z',
          crewIds: [tech.anna],
          leadTechnicianId: tech.anna,
        }),
      );
      const cancelled = (
        await plan(second, visit({ plannedStart: '2026-12-14T12:00:00Z' }))
      ).json() as { id: string };
      await as('dispatcher', 'POST', `/visits/${cancelled.id}/cancel`, {});
      await plan(second, visit({ plannedStart: '2026-12-15T08:00:00Z' }));

      const response = await schedule('2026-12-13T23:00:00Z', '2026-12-14T23:00:00Z');
      expect(response.statusCode).toBe(200);
      expectMatchesContract('/visits', 'get', response);
      const items = (response.json() as { items: Entry[] }).items;
      expect(items.map((item) => item.visit.plannedStart)).toEqual([
        '2026-12-13T21:00:00.000Z',
        '2026-12-14T08:00:00.000Z',
        '2026-12-14T08:30:00.000Z',
      ]);
      const own = items.find((item) => item.visit.id === a.id);
      expect(own?.job).toMatchObject({ id: first, urgency: 'normal' });
      expect(own?.job.property.displayName).toContain('Testgasse 12');
      expect(own?.visit.conflicts).toHaveLength(1);
    });

    it('ist für Buchhaltung lesbar, für Techniker nicht', async () => {
      expect(
        (await schedule('2026-12-14T00:00:00Z', '2026-12-15T00:00:00Z', 'accounting')).statusCode,
      ).toBe(200);
      expect(
        (await as('technician', 'GET', '/visits?from=2026-12-14T00:00:00Z&to=2026-12-15T00:00:00Z'))
          .statusCode,
      ).toBe(403);
    });

    it('verlangt einen gültigen Zeitraum von höchstens 15 Tagen', async () => {
      const reversed = await schedule('2026-12-15T00:00:00Z', '2026-12-14T00:00:00Z');
      expect(reversed.statusCode).toBe(400);
      expect(pointers(reversed)).toEqual(['/to']);
      expect((await schedule('2026-12-01T00:00:00Z', '2026-12-17T00:00:00Z')).statusCode).toBe(400);
      expect((await schedule('2026-12-01T00:00:00Z', '2026-12-16T00:00:00Z')).statusCode).toBe(200);
      expect((await as('dispatcher', 'GET', '/visits')).statusCode).toBe(400);
    });

    it('findet Aufträge ohne geplanten Einsatz', async () => {
      const planned = await newJob();
      const cancelledOnly = await newJob();
      const untouched = await newJob();
      await plan(planned);
      const gone = (await plan(cancelledOnly)).json() as { id: string };
      await as('dispatcher', 'POST', `/visits/${gone.id}/cancel`, {});

      const response = await as('dispatcher', 'GET', '/jobs?unplanned=true');
      expect(response.statusCode).toBe(200);
      expectMatchesContract('/jobs', 'get', response);
      const ids = (response.json() as { items: { id: string }[] }).items.map((item) => item.id);
      expect(ids).toEqual(expect.arrayContaining([cancelledOnly, untouched]));
      expect(ids).not.toContain(planned);
      const all = (await as('dispatcher', 'GET', '/jobs?unplanned=false')).json() as {
        items: unknown[];
      };
      expect(all.items).toHaveLength(3);
    });
  });

  describe('Meine Einsätze (Techniker-App)', () => {
    const mine = (from: string, to: string, who: 'technician' | 'dispatcher' = 'technician') =>
      as(who, 'GET', `/my-visits?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    type MyVisit = {
      id: string;
      plannedStart: string;
      plannedEnd: string;
      crew: { displayName: string }[];
      leadTechnician: { id: string };
      notes?: string;
      job: Record<string, unknown> & {
        id: string;
        number: string;
        property: { displayName: string; accessNotes?: string; address: { street: string } };
        unit?: { displayName: string };
        siteContact?: { name: string; phone?: string; email?: string };
      };
    };
    const items = async (from: string, to: string) =>
      ((await mine(from, to)).json() as { items: MyVisit[] }).items;

    it('zeigt dem Techniker nur seine geplanten Einsätze mit allem für vor Ort', async () => {
      const property = (
        await as('dispatcher', 'POST', '/properties', {
          address: { ...address, street: 'Probeweg 7' },
          accessNotes: 'Schlüssel liegt beim Hausbesorger, Top 1',
          notes: 'Intern: Verwaltung zahlt spät',
          units: [{ staircase: '2', door: '5' }],
        })
      ).json() as { id: string; units: { id: string }[] };
      const withSite = (
        await as('dispatcher', 'POST', '/jobs', {
          ...jobBody,
          propertyId: property.id,
          unitId: property.units[0]?.id,
          siteContact: {
            name: 'Frau Testerin',
            phone: '+436641234567',
            email: 'testerin@example.test',
          },
          urgency: 'emergency',
          notes: 'Intern: Kunde zahlt bar',
        })
      ).json() as { id: string; number: string };
      const plain = await newJob();
      const othersOnly = await newJob();
      const cancelledJob = await newJob();

      const own = { crewIds: [tech.technician, tech.anna], leadTechnicianId: tech.anna };
      const late = (
        await plan(withSite.id, visit({ ...own, plannedStart: '2026-12-14T13:00:00Z' }))
      ).json() as { id: string };
      const early = (
        await plan(plain, visit({ ...own, plannedStart: '2026-12-14T07:00:00Z', notes: undefined }))
      ).json() as { id: string };
      await plan(othersOnly, visit({ plannedStart: '2026-12-14T09:00:00Z' }));
      const called = (
        await plan(plain, visit({ ...own, plannedStart: '2026-12-14T10:00:00Z' }))
      ).json() as { id: string };
      await as('dispatcher', 'POST', `/visits/${called.id}/cancel`, {});
      await plan(cancelledJob, visit({ ...own, plannedStart: '2026-12-14T11:00:00Z' }));
      await as('dispatcher', 'POST', `/jobs/${cancelledJob}/status`, {
        status: 'cancelled',
        reason: 'Kunde hat abgesagt',
      });
      await plan(plain, visit({ ...own, plannedStart: '2026-12-16T07:00:00Z' }));

      const response = await mine('2026-12-13T23:00:00Z', '2026-12-14T23:00:00Z');
      expect(response.statusCode).toBe(200);
      expectMatchesContract('/my-visits', 'get', response);
      const list = (response.json() as { items: MyVisit[] }).items;
      expect(list.map((item) => item.id)).toEqual([early.id, late.id]);

      const site = list[1];
      expect(site?.plannedEnd).toBe('2026-12-14T14:30:00.000Z');
      expect(site?.crew.map((member) => member.displayName)).toEqual([
        'Anna Technikerin',
        'techniker',
      ]);
      expect(site?.leadTechnician.id).toBe(tech.anna);
      expect(site?.notes).toBe('Schlüssel beim Hausbesorger');
      expect(site?.job).toMatchObject({
        id: withSite.id,
        number: withSite.number,
        status: 'scheduled',
        problemArea: 'kitchen',
        description: 'Abfluss verstopft',
        urgency: 'emergency',
        property: {
          id: property.id,
          address: { street: 'Probeweg 7', postalCode: '2485', city: 'Testdorf', country: 'AT' },
          accessNotes: 'Schlüssel liegt beim Hausbesorger, Top 1',
        },
        unit: { id: property.units[0]?.id, displayName: 'Stiege 2, Top 5' },
        siteContact: { name: 'Frau Testerin', phone: '+436641234567' },
        // Für den Kopf des Arbeitsberichts: nur Name und Kontakt des Rechtsträgers.
        legalEntity: {
          name: 'Beispiel Kanalservice e.U.',
          address: { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' },
        },
      });
      // Nur was vor Ort gebraucht wird: keine Kunden, keine internen Notizen, keine E-Mail-Adresse.
      for (const key of ['client', 'billTo', 'notes', 'channel', 'purchaseOrderNumber']) {
        expect(site?.job).not.toHaveProperty(key);
      }
      expect(site?.job.property).not.toHaveProperty('notes');
      expect(JSON.stringify(response.json())).not.toContain('Intern:');
      expect(site?.job.siteContact?.email).toBeUndefined();
      expect(list[0]?.notes).toBeUndefined();
    });

    it('liefert die Preise des Einsatzes, damit die App ohne Netz Auskunft gibt', async () => {
      const own = { crewIds: [tech.technician], leadTechnicianId: tech.technician };
      const range = ['2026-12-13T23:00:00Z', '2026-12-16T23:00:00Z'] as const;
      const plain = await newJob();
      const first = (
        await plan(plain, visit({ ...own, plannedStart: '2026-12-14T07:00:00Z' }))
      ).json() as { id: string };
      // Ohne Preisliste gibt es nichts zu nennen.
      expect((await items(...range))[0]).not.toHaveProperty('prices');

      const period = {
        validFrom: '2026-01-01',
        flatRateCents: 18500,
        includedMinutes: 30,
        includedKilometers: 20,
        noSuccessCents: 7500,
        extraQuarterHourCents: 3450,
        perKilometerCents: 280,
        surchargePercent: 70,
        nightStart: '18:00',
        nightEnd: '07:00',
      };
      expect(
        (
          await as('admin', 'POST', '/price-lists', {
            name: 'Website',
            isDefault: true,
            periods: [period, { ...period, validFrom: '2027-01-01', flatRateCents: 19500 }],
          })
        ).statusCode,
      ).toBe(201);
      const created = await as('dispatcher', 'POST', '/customers', {
        type: 'property_manager',
        companyName: 'Hausverwaltung Probe GmbH',
        billingAddress: address,
        phones: [],
        collectiveInvoice: false,
        purchaseOrderRequired: false,
        contacts: [],
        discountPercent: 10,
      });
      expect(created.statusCode).toBe(201);
      const discounted = created.json() as { id: string };
      const framework = (
        (
          await as('dispatcher', 'POST', '/jobs', { ...jobBody, billToId: discounted.id })
        ).json() as {
          id: string;
        }
      ).id;
      const second = (
        await plan(framework, visit({ ...own, plannedStart: '2026-12-16T08:00:00Z' }))
      ).json() as { id: string };
      // Der Preisstand richtet sich nach dem Tag der Auftragsanlage.
      await sql`update job set created_at = ${new Date('2026-12-10T09:00:00Z')}`.execute(
        database.db,
      );
      // Ab 16.12. Regelbesteuerung: maßgeblich ist der geplante Tag.
      const entity = await database.db
        .selectFrom('legal_entity')
        .select('id')
        .executeTakeFirstOrThrow();
      await database.db
        .insertInto('vat_period')
        .values({ legal_entity_id: entity.id, valid_from: '2026-12-16', status: 'standard' })
        .execute();

      const response = await mine(...range);
      expectMatchesContract('/my-visits', 'get', response);
      const list = (response.json() as { items: (MyVisit & { prices?: unknown })[] }).items;
      expect(list.find((item) => item.id === first.id)?.prices).toEqual({
        priceListName: 'Website',
        period,
        vat: {
          status: 'small_business',
          ratePercent: 0,
          note: 'Umsatzsteuerbefreit – Kleinunternehmer gem. § 6 Abs. 1 Z 27 UStG',
        },
      });
      expect(list.find((item) => item.id === second.id)?.prices).toEqual({
        priceListName: 'Website',
        period,
        discountPercent: 10,
        vat: { status: 'standard', ratePercent: 20 },
      });
    });

    it('liefert die erfasste Abrechnung, einen Kilometervorschlag und die Prüfregel', async () => {
      const period = {
        validFrom: '2026-01-01',
        flatRateCents: 18500,
        includedMinutes: 30,
        includedKilometers: 20,
        noSuccessCents: 7500,
        extraQuarterHourCents: 3450,
        perKilometerCents: 280,
        surchargePercent: 70,
        nightStart: '18:00',
        nightEnd: '07:00',
      };
      await as('admin', 'POST', '/price-lists', {
        name: 'Website',
        isDefault: true,
        periods: [period],
      });
      const own = { crewIds: [tech.technician], leadTechnicianId: tech.technician };
      const earlierJob = await newJob();
      const earlier = (
        await plan(earlierJob, visit({ ...own, plannedStart: '2026-12-10T08:00:00Z' }))
      ).json() as { id: string; version: number };
      const recorded = await as('technician', 'PUT', `/visits/${earlier.id}/billing`, {
        workStartedAt: '2026-12-10T08:00:00Z',
        workEndedAt: '2026-12-10T08:45:00Z',
        outcome: 'success',
        distanceKm: 27,
        customItems: [{ description: 'Rohrstück DN 100', quantity: 1, unitPriceCents: 1290 }],
        version: earlier.version,
      });
      expect(recorded.statusCode).toBe(200);
      const later = (
        await plan(await newJob(), visit({ ...own, plannedStart: '2026-12-14T08:00:00Z' }))
      ).json() as { id: string };

      type Billed = MyVisit & {
        billing?: Record<string, unknown>;
        suggestedDistanceKm?: number;
        customItemsReviewed: boolean;
      };
      const load = async () => {
        const response = await mine('2026-12-09T23:00:00Z', '2026-12-14T23:00:00Z');
        expectMatchesContract('/my-visits', 'get', response);
        const list = (response.json() as { items: Billed[] }).items;
        return {
          first: list.find((item) => item.id === earlier.id),
          second: list.find((item) => item.id === later.id),
        };
      };
      const { first, second } = await load();
      expect(first?.billing).toEqual({
        workStartedAt: '2026-12-10T08:00:00.000Z',
        workEndedAt: '2026-12-10T08:45:00.000Z',
        outcome: 'success',
        distanceKm: 27,
        customItems: [{ description: 'Rohrstück DN 100', quantity: 1, unitPriceCents: 1290 }],
        lineItems: [
          expect.objectContaining({ kind: 'flat_rate', amountCents: 18500 }),
          expect.objectContaining({ kind: 'extra_quarter_hours', quantity: 1, amountCents: 3450 }),
          expect.objectContaining({ kind: 'mileage', quantity: 7, amountCents: 1960 }),
          expect.objectContaining({ kind: 'custom', amountCents: 1290 }),
        ],
        netTotalCents: 25200,
        locked: false,
      });
      // Vorschlag aus dem letzten abgerechneten Einsatz am selben Objekt.
      expect(first).not.toHaveProperty('suggestedDistanceKm');
      expect(second).not.toHaveProperty('billing');
      expect(second?.suggestedDistanceKm).toBe(27);
      expect(second?.customItemsReviewed).toBe(true);

      await sql`update job set status = 'invoiced' where id = ${earlierJob}`.execute(database.db);
      await database.db
        .updateTable('review_rule')
        .set({ enabled: false })
        .where('key', '=', 'custom_items')
        .execute();
      const after = await load();
      expect(after.first?.billing?.locked).toBe(true);
      expect(after.second?.customItemsReviewed).toBe(false);
    });

    it('nimmt Einsätze mit, die in den Zeitraum hineinreichen', async () => {
      const job = await newJob();
      const night = (
        await plan(
          job,
          visit({
            plannedStart: '2026-12-13T22:00:00Z',
            durationMinutes: 120,
            crewIds: [tech.technician],
            leadTechnicianId: tech.technician,
          }),
        )
      ).json() as { id: string };
      expect(
        (await items('2026-12-13T23:00:00Z', '2026-12-14T23:00:00Z')).map((v) => v.id),
      ).toEqual([night.id]);
      expect(await items('2026-12-14T00:00:00Z', '2026-12-14T23:00:00Z')).toEqual([]);
    });

    it('ist nur für Techniker und verlangt einen Zeitraum von höchstens 15 Tagen', async () => {
      expect(
        (await mine('2026-12-14T00:00:00Z', '2026-12-15T00:00:00Z', 'dispatcher')).statusCode,
      ).toBe(403);
      expect(
        (
          await as(
            'accounting',
            'GET',
            '/my-visits?from=2026-12-14T00:00:00Z&to=2026-12-15T00:00:00Z',
          )
        ).statusCode,
      ).toBe(403);
      const reversed = await mine('2026-12-15T00:00:00Z', '2026-12-14T00:00:00Z');
      expect(reversed.statusCode).toBe(400);
      expect(pointers(reversed)).toEqual(['/to']);
      expect((await mine('2026-12-01T00:00:00Z', '2026-12-17T00:00:00Z')).statusCode).toBe(400);
      expect((await mine('2026-12-01T00:00:00Z', '2026-12-16T00:00:00Z')).statusCode).toBe(200);
      expect((await as('technician', 'GET', '/my-visits')).statusCode).toBe(400);
    });
  });
});
