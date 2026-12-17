import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { extractText } from 'unpdf';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { GraphConfig } from '../src/config.js';
import {
  createGraphTransport,
  type MailTransport,
  type OutgoingMessage,
  type SendResult,
} from '../src/mail/graph.js';
import { greeting, signature, unknownPlaceholders } from '../src/mail/templates.js';
import {
  MAX_ATTEMPTS,
  retryDelayMs,
  sendDueMails,
  sendNextMail,
  type WorkerLog,
} from '../src/mail/worker.js';
import { expectMatchesContract } from './helpers/contract.js';
import { createMigratedDatabase, type TestDatabase } from './helpers/database.js';
import { addStaff, requestAs } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only; the IBAN is the common example IBAN, not a real account. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };
const entity = {
  name: 'Beispiel Kanalservice GmbH',
  legalForm: 'limited_company',
  address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  phone: '0664 1234567',
  email: 'office@example.test',
  website: 'https://www.example.test',
  vatId: 'ATU12345678',
  companyRegisterNumber: 'FN 123456a',
  companyRegisterCourt: 'Landesgericht Testdorf',
  defaultPaymentTermDays: 14,
  isDefault: true,
  vatPeriods: [{ validFrom: '2026-01-01', status: 'small_business' }],
  bankAccounts: [{ validFrom: '2026-01-01', iban: 'AT61 1904 3002 3457 3201', bic: 'BKAUCAAUXXX' }],
};
const website = {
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
const mia = {
  type: 'private',
  salutation: 'ms',
  title: 'Mag.',
  firstName: 'Mia',
  lastName: 'Mieterin',
  billingAddress: address,
  phones: [],
  email: 'mia@example.test',
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  contacts: [],
};
/** Montag, 14.12.2026, 08:05 bis 09:10 in Wien, 28 km: 310,90 € */
const billing = (patch: object = {}) => ({
  workStartedAt: '2026-12-14T07:05:00Z',
  workEndedAt: '2026-12-14T08:10:00Z',
  outcome: 'success',
  distanceKm: 28,
  customItems: [],
  version: 1,
  ...patch,
});
const SENDER = 'buero@example.test';
const NOW = new Date('2026-12-14T10:00:00Z');

type Mail = {
  id: string;
  kind: string;
  status: string;
  recipient: string;
  subject: string;
  body: string;
  jobId: string;
  invoiceId?: string;
  attempts: number;
  nextAttemptAt?: string;
  lastError?: string;
  sentAt?: string;
};

const quietLog: WorkerLog = { info: () => {}, warn: () => {}, error: () => {} };

/** Stand-in for Microsoft 365 that keeps what it was given and answers as told. */
function fakeTransport(answers: SendResult[] = []) {
  const sent: OutgoingMessage[] = [];
  const transport: MailTransport = {
    send: (message) => {
      sent.push(message);
      return Promise.resolve(answers.shift() ?? { ok: true });
    },
  };
  return { sent, transport };
}

describe('Mailversand', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let technician: string;
  let customerId: string;
  let propertyId: string;
  let now: Date;

  beforeAll(async () => {
    signer = await createTestSigner();
  });

  async function start(sender: string | undefined) {
    app = buildApp({
      db: database.db,
      verifyToken: signer.verifier,
      clock: () => now,
      mail: { sender },
    });
    as = requestAs(app, signer);
  }

  beforeEach(async () => {
    now = NOW;
    database = await createMigratedDatabase();
    await addStaff(database.db);
    technician = (
      await database.db
        .selectFrom('app_user')
        .select('id')
        .where('username', '=', 'techniker')
        .executeTakeFirstOrThrow()
    ).id;
    await start(SENDER);
    expect((await as('admin', 'POST', '/legal-entities', entity)).statusCode).toBe(201);
    await as('admin', 'POST', '/price-lists', {
      name: 'Website',
      isDefault: true,
      periods: [website],
    });
    customerId = ((await as('dispatcher', 'POST', '/customers', mia)).json() as { id: string }).id;
    const property = (
      await as('dispatcher', 'POST', '/properties', {
        address,
        units: [{ staircase: '2', door: '5' }],
      })
    ).json() as { id: string };
    propertyId = property.id;
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
  });

  async function issuedInvoice(patch: object = {}) {
    const job = await as('dispatcher', 'POST', '/jobs', {
      clientId: customerId,
      billToId: customerId,
      propertyId,
      problemArea: 'kitchen',
      description: 'Abfluss verstopft',
      urgency: 'normal',
      channel: 'phone',
    });
    const jobId = (job.json() as { id: string }).id;
    const visit = (
      await as('dispatcher', 'POST', `/jobs/${jobId}/visits`, {
        plannedStart: '2026-12-14T07:00:00Z',
        durationMinutes: 60,
        crewIds: [technician],
        leadTechnicianId: technician,
      })
    ).json() as { id: string };
    expect(
      (await as('dispatcher', 'PUT', `/visits/${visit.id}/billing`, billing(patch))).statusCode,
    ).toBe(200);
    const invoice = await as('accounting', 'POST', `/visits/${visit.id}/invoice`);
    expect(invoice.statusCode).toBe(201);
    return { jobId, ...(invoice.json() as { id: string; number?: string; status: string }) };
  }

  const mailsOf = async (query: string) => {
    const response = await as('accounting', 'GET', `/mails?${query}`);
    expect(response.statusCode).toBe(200);
    expectMatchesContract('/mails', 'get', response);
    return response.json() as { items: Mail[]; sendingEnabled: boolean; sender?: string };
  };

  describe('Rechnung beim Ausstellen', () => {
    it('legt mit der Rechnung eine E-Mail an den Rechnungsempfänger an', async () => {
      const invoice = await issuedInvoice();
      const list = await mailsOf(`invoiceId=${invoice.id}`);
      expect(list).toMatchObject({ sendingEnabled: true, sender: SENDER });
      expect(list.items).toHaveLength(1);
      const [mail] = list.items as [Mail];
      expect(mail).toMatchObject({
        kind: 'invoice',
        status: 'queued',
        recipient: 'mia@example.test',
        subject: 'Rechnung 2026-0001',
        jobId: invoice.jobId,
        invoiceId: invoice.id,
        attempts: 0,
        nextAttemptAt: NOW.toISOString(),
      });
      expect(mail.body).toBe(
        [
          'Sehr geehrte Frau Mag. Mieterin,',
          '',
          'anbei erhalten Sie unsere Rechnung 2026-0001 über 310,90 € für den Einsatz am 14.12.2026 in Testgasse 12, 2485 Testdorf.',
          '',
          'Bitte überweisen Sie den Betrag bis 28.12.2026. Am einfachsten geht das mit dem QR-Code auf der Rechnung in Ihrer Banking-App.',
          '',
          'Vielen Dank für Ihren Auftrag!',
          '',
          'Mit freundlichen Grüßen',
          '',
          'Beispiel Kanalservice GmbH',
          'Testgasse 1, 2485 Testdorf',
          'Tel. +43 664 1234567',
          'office@example.test · https://www.example.test',
          'FN 123456a, Landesgericht Testdorf · UID ATU12345678',
          '',
        ].join('\n'),
      );

      // Die Adresse ist festgeschrieben, auch wenn der Kunde sie danach ändert.
      await database.db
        .updateTable('customer')
        .set({ email: 'neu@example.test' })
        .where('id', '=', customerId)
        .execute();
      expect((await mailsOf(`jobId=${invoice.jobId}`)).items[0]?.recipient).toBe(
        'mia@example.test',
      );

      const history = (await as('dispatcher', 'GET', `/jobs/${invoice.jobId}/history`)).json() as {
        items: { action: string }[];
      };
      expect(history.items.at(-1)).toMatchObject({
        action: 'mail_queued',
        mailKind: 'invoice',
        recipient: 'mia@example.test',
        invoiceNumber: '2026-0001',
      });
      expectMatchesContract(
        '/jobs/{jobId}/history',
        'get',
        await as('dispatcher', 'GET', `/jobs/${invoice.jobId}/history`),
      );
    });

    it('verschickt die Stornorechnung und eine Rechnung erst nach der Freigabe aus dem Prüfkorb', async () => {
      const invoice = await issuedInvoice();
      const cancellation = await as('accounting', 'POST', `/invoices/${invoice.id}/cancel`, {
        reason: 'Falscher Kunde',
      });
      const cancellationId = (cancellation.json() as { id: string }).id;
      const [stornoMail] = (await mailsOf(`invoiceId=${cancellationId}`)).items as [Mail];
      expect(stornoMail).toMatchObject({
        kind: 'cancellation_invoice',
        subject: 'Stornorechnung 2026-0002 zu Rechnung 2026-0001',
      });
      expect(stornoMail.body).toContain(
        'anbei erhalten Sie die Stornorechnung 2026-0002. Sie hebt unsere Rechnung 2026-0001 vollständig auf.',
      );

      const held = await issuedInvoice({
        customItems: [{ description: 'Siphon', quantity: 1, unitPriceCents: 1290 }],
      });
      expect(held.status).toBe('in_review');
      expect((await mailsOf(`invoiceId=${held.id}`)).items).toEqual([]);
      await as('dispatcher', 'POST', `/invoices/${held.id}/release`);
      expect((await mailsOf(`invoiceId=${held.id}`)).items).toMatchObject([
        { kind: 'invoice', subject: 'Rechnung 2026-0003' },
      ]);
    });

    it('legt ohne E-Mail-Adresse oder ohne eingerichteten Mailversand keine E-Mail an', async () => {
      await database.db
        .updateTable('customer')
        .set({ email: null })
        .where('id', '=', customerId)
        .execute();
      const withoutAddress = await issuedInvoice();
      expect(withoutAddress.number).toBe('2026-0001');
      expect((await mailsOf(`invoiceId=${withoutAddress.id}`)).items).toEqual([]);

      await database.db
        .updateTable('customer')
        .set({ email: 'mia@example.test' })
        .where('id', '=', customerId)
        .execute();
      await app.close();
      await start(undefined);
      const withoutSending = await issuedInvoice();
      const list = await mailsOf(`invoiceId=${withoutSending.id}`);
      expect(list).toEqual({ items: [], sendingEnabled: false });
      const again = await as('accounting', 'POST', `/invoices/${withoutSending.id}/mails`, {
        to: 'mia@example.test',
      });
      expect(again.statusCode).toBe(409);
      expect((again.json() as { title: string }).title).toBe('Mailversand nicht eingerichtet');
    });
  });

  describe('Erneut senden', () => {
    it('legt eine weitere E-Mail an eine angegebene Adresse an', async () => {
      const invoice = await issuedInvoice();
      const response = await as('dispatcher', 'POST', `/invoices/${invoice.id}/mails`, {
        to: ' buchhaltung@example.test ',
      });
      expect(response.statusCode).toBe(201);
      expectMatchesContract('/invoices/{invoiceId}/mails', 'post', response);
      expect(response.json()).toMatchObject({
        kind: 'invoice',
        status: 'queued',
        recipient: 'buchhaltung@example.test',
      });
      expect((await mailsOf(`invoiceId=${invoice.id}`)).items).toHaveLength(2);
    });

    it('prüft Adresse, Rechnung und Rolle', async () => {
      const invoice = await issuedInvoice();
      const invalid = await as('accounting', 'POST', `/invoices/${invoice.id}/mails`, {
        to: 'keine-adresse',
      });
      expect(invalid.statusCode).toBe(400);
      expect(JSON.stringify(invalid.json())).not.toContain('keine-adresse');
      expect(
        (await as('accounting', 'POST', `/invoices/${invoice.id}/mails`, { to: '' })).statusCode,
      ).toBe(400);
      expect(
        (
          await as('accounting', 'POST', '/invoices/00000000-0000-4000-8000-000000000000/mails', {
            to: 'mia@example.test',
          })
        ).statusCode,
      ).toBe(404);
      for (const who of ['technician', 'management', 'admin'] as const) {
        expect(
          (await as(who, 'POST', `/invoices/${invoice.id}/mails`, { to: 'mia@example.test' }))
            .statusCode,
        ).toBe(403);
      }
      expect((await as('management', 'GET', `/mails?invoiceId=${invoice.id}`)).statusCode).toBe(
        200,
      );
      expect((await as('technician', 'GET', '/mails')).statusCode).toBe(403);
      expect((await as('accounting', 'GET', '/mails?jobId=kaputt')).statusCode).toBe(400);

      const held = await issuedInvoice({
        customItems: [{ description: 'Siphon', quantity: 1, unitPriceCents: 1290 }],
      });
      const draft = await as('accounting', 'POST', `/invoices/${held.id}/mails`, {
        to: 'mia@example.test',
      });
      expect(draft.statusCode).toBe(409);
      expect((draft.json() as { title: string }).title).toBe('Noch nicht ausgestellt');
    });
  });

  describe('Vorlagen', () => {
    type Template = {
      kind: string;
      subject: string;
      body: string;
      custom: boolean;
      placeholders: { name: string }[];
      updatedAt?: string;
    };
    const ownText = {
      subject: 'Ihre Rechnung {rechnungsnummer} von KanalMax',
      body: 'Grüß Gott,\n\nanbei Rechnung {rechnungsnummer} über {betrag}, zahlbar bis {faellig}.   \n\nDanke!',
    };

    it('zeigt Admins alle Mailtexte mit Platzhaltern und ob der Versand eingerichtet ist', async () => {
      const response = await as('admin', 'GET', '/mail-templates');
      expect(response.statusCode).toBe(200);
      expectMatchesContract('/mail-templates', 'get', response);
      const list = response.json() as {
        items: Template[];
        sendingEnabled: boolean;
        sender: string;
      };
      expect(list).toMatchObject({ sendingEnabled: true, sender: SENDER });
      expect(list.items.map((item) => [item.kind, item.custom])).toEqual([
        ['invoice', false],
        ['collective_invoice', false],
        ['cancellation_invoice', false],
        ['visit_planned', false],
        ['visit_changed', false],
        ['visit_cancelled', false],
        ['reminder', false],
        ['first_dunning', false],
        ['second_dunning', false],
        ['damage_report', false],
        ['video_share', false],
      ]);
      expect(list.items[0]).toMatchObject({ subject: 'Rechnung {rechnungsnummer}' });
      expect(list.items[4]?.placeholders.map((placeholder) => placeholder.name)).toContain(
        'alter_termin',
      );
      expect(list.items[2]?.placeholders.map((placeholder) => placeholder.name)).not.toContain(
        'alter_termin',
      );
    });

    it('nimmt einen geänderten Text für neue E-Mails und setzt ihn auf Standard zurück', async () => {
      const saved = await as('admin', 'PUT', '/mail-templates/invoice', ownText);
      expect(saved.statusCode).toBe(200);
      expectMatchesContract('/mail-templates/{kind}', 'put', saved);
      expect(saved.json()).toMatchObject({
        kind: 'invoice',
        custom: true,
        subject: ownText.subject,
        body: 'Grüß Gott,\n\nanbei Rechnung {rechnungsnummer} über {betrag}, zahlbar bis {faellig}.\n\nDanke!',
      });

      const invoice = await issuedInvoice();
      const [mail] = (await mailsOf(`invoiceId=${invoice.id}`)).items as [Mail];
      expect(mail.subject).toBe('Ihre Rechnung 2026-0001 von KanalMax');
      expect(mail.body).toBe(
        'Grüß Gott,\n\nanbei Rechnung 2026-0001 über 310,90 €, zahlbar bis 28.12.2026.\n\nDanke!\n\n' +
          'Beispiel Kanalservice GmbH\nTestgasse 1, 2485 Testdorf\nTel. +43 664 1234567\n' +
          'office@example.test · https://www.example.test\n' +
          'FN 123456a, Landesgericht Testdorf · UID ATU12345678\n',
      );
      const audit = await database.db
        .selectFrom('audit_log')
        .select(['action', 'entity_id'])
        .where('entity_type', '=', 'mail_template')
        .execute();
      expect(audit).toEqual([{ action: 'mail_template.updated', entity_id: 'invoice' }]);

      const reset = await as('admin', 'DELETE', '/mail-templates/invoice');
      expect(reset.statusCode).toBe(200);
      expectMatchesContract('/mail-templates/{kind}', 'delete', reset);
      expect(reset.json()).toMatchObject({ custom: false, subject: 'Rechnung {rechnungsnummer}' });
      expect(reset.json()).not.toHaveProperty('updatedAt');
      const again = await issuedInvoice();
      expect((await mailsOf(`invoiceId=${again.id}`)).items[0]?.subject).toBe('Rechnung 2026-0002');
    });

    it('lehnt unbekannte Platzhalter, Zeilenumbrüche im Betreff und leere Texte ab', async () => {
      const unknown = await as('admin', 'PUT', '/mail-templates/visit_planned', {
        subject: 'Termin {datum}',
        body: 'Hallo {name}, wir kommen {termin}. Statt {alter_termin}.',
      });
      expect(unknown.statusCode).toBe(400);
      expect((unknown.json() as { errors: { pointer: string; detail: string }[] }).errors).toEqual([
        {
          pointer: '/body',
          detail:
            'Enthält einen unbekannten Platzhalter. Erlaubt sind: {anrede}, {termin}, {datum}, {leistungsort}, {auftragsnummer}.',
        },
      ]);
      const pointers = async (payload: object) =>
        (
          (await as('admin', 'PUT', '/mail-templates/invoice', payload)).json() as {
            errors: { pointer: string }[];
          }
        ).errors.map((error) => error.pointer);
      expect(await pointers({ subject: 'Rechnung\n{rechnungsnummer}', body: 'Text' })).toEqual([
        '/subject',
      ]);
      expect(await pointers({ subject: ' ', body: '' })).toEqual(['/subject', '/body']);
      expect((await as('admin', 'PUT', '/mail-templates/brief', ownText)).statusCode).toBe(400);
      const { items } = (await as('admin', 'GET', '/mail-templates')).json() as {
        items: Template[];
      };
      expect(items.filter((item) => item.custom)).toEqual([]);
    });

    it('gibt es nur für Admins', async () => {
      for (const who of ['dispatcher', 'accounting', 'management', 'technician'] as const) {
        expect((await as(who, 'GET', '/mail-templates')).statusCode).toBe(403);
        expect((await as(who, 'PUT', '/mail-templates/invoice', ownText)).statusCode).toBe(403);
        expect((await as(who, 'DELETE', '/mail-templates/invoice')).statusCode).toBe(403);
      }
    });
  });

  describe('Worker', () => {
    it('schickt die E-Mail mit dem PDF der Rechnung und hält den Versand fest', async () => {
      const invoice = await issuedInvoice();
      const { sent, transport } = fakeTransport();
      now = new Date('2026-12-14T10:00:30Z');
      expect(await sendDueMails(database.db, transport, quietLog, () => now)).toBe(1);
      expect(await sendNextMail(database.db, transport, quietLog, () => now)).toBe('none');

      expect(sent).toHaveLength(1);
      const [message] = sent as [OutgoingMessage];
      expect(message).toMatchObject({ to: 'mia@example.test', subject: 'Rechnung 2026-0001' });
      expect(message.attachments).toHaveLength(1);
      const [pdf] = message.attachments as [OutgoingMessage['attachments'][number]];
      expect(pdf).toMatchObject({ name: 'Rechnung-2026-0001.pdf', contentType: 'application/pdf' });
      const { text } = await extractText(new Uint8Array(pdf.content), { mergePages: true });
      expect(text).toContain('Rechnung 2026-0001');

      expect((await mailsOf(`invoiceId=${invoice.id}`)).items[0]).toMatchObject({
        status: 'sent',
        attempts: 1,
        sentAt: '2026-12-14T10:00:30.000Z',
      });
    });

    it('wiederholt vorübergehende Fehler mit wachsendem Abstand und gibt nach 8 Versuchen auf', async () => {
      expect([1, 2, 3, 4, 5, 6, 7, 8].map((attempt) => retryDelayMs(attempt) / 60_000)).toEqual([
        1, 2, 4, 8, 16, 32, 60, 60,
      ]);
      const invoice = await issuedInvoice();
      const busy: SendResult = {
        ok: false,
        retry: true,
        error: 'Microsoft 365 hat nicht angenommen (503)',
      };
      const { sent, transport } = fakeTransport(Array.from({ length: MAX_ATTEMPTS }, () => busy));

      expect(await sendNextMail(database.db, transport, quietLog, () => now)).toBe('retry');
      let [mail] = (await mailsOf(`invoiceId=${invoice.id}`)).items as [Mail];
      expect(mail).toMatchObject({
        status: 'queued',
        attempts: 1,
        lastError: 'Microsoft 365 hat nicht angenommen (503)',
        nextAttemptAt: '2026-12-14T10:01:00.000Z',
      });
      // Vor dem nächsten Versuch passiert nichts.
      expect(await sendNextMail(database.db, transport, quietLog, () => now)).toBe('none');

      for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt += 1) {
        now = new Date(now.getTime() + 61 * 60_000);
        expect(await sendNextMail(database.db, transport, quietLog, () => now)).toBe(
          attempt < MAX_ATTEMPTS ? 'retry' : 'failed',
        );
      }
      [mail] = (await mailsOf(`invoiceId=${invoice.id}`)).items as [Mail];
      expect(mail).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS });
      expect(mail).not.toHaveProperty('nextAttemptAt');
      expect(sent).toHaveLength(MAX_ATTEMPTS);
    });

    it('gibt bei einer abgelehnten E-Mail sofort auf und achtet auf Retry-After', async () => {
      const first = await issuedInvoice();
      const second = await issuedInvoice();
      const { transport } = fakeTransport([
        { ok: false, retry: false, error: 'Microsoft 365 hat die E-Mail abgelehnt (400)' },
        {
          ok: false,
          retry: true,
          error: 'Microsoft 365 hat nicht angenommen (429)',
          retryAfterSeconds: 600,
        },
      ]);
      await sendDueMails(database.db, transport, quietLog, () => now);
      expect((await mailsOf(`invoiceId=${first.id}`)).items[0]).toMatchObject({
        status: 'failed',
        attempts: 1,
        lastError: 'Microsoft 365 hat die E-Mail abgelehnt (400)',
      });
      expect((await mailsOf(`invoiceId=${second.id}`)).items[0]).toMatchObject({
        status: 'queued',
        nextAttemptAt: '2026-12-14T10:10:00.000Z',
      });
    });

    it('verschickt keine E-Mail doppelt, auch mit zwei Workern gleichzeitig', async () => {
      for (let i = 0; i < 4; i += 1) await issuedInvoice();
      const sent: string[] = [];
      const slow: MailTransport = {
        send: async (message) => {
          sent.push(message.subject);
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { ok: true };
        },
      };
      const [a, b] = await Promise.all([
        sendDueMails(database.db, slow, quietLog, () => now),
        sendDueMails(database.db, slow, quietLog, () => now),
      ]);
      expect(a + b).toBe(4);
      expect([...sent].sort()).toEqual([
        'Rechnung 2026-0001',
        'Rechnung 2026-0002',
        'Rechnung 2026-0003',
        'Rechnung 2026-0004',
      ]);
    });

    it('übernimmt eine E-Mail, deren Worker mitten im Senden stehen blieb', async () => {
      const invoice = await issuedInvoice();
      await sql`update outgoing_mail set status = 'sending', attempts = 1, locked_until = ${new Date(
        NOW.getTime() + 60_000,
      )}`.execute(database.db);
      const { sent, transport } = fakeTransport();
      expect(await sendNextMail(database.db, transport, quietLog, () => now)).toBe('none');
      now = new Date(NOW.getTime() + 60_000);
      expect(await sendNextMail(database.db, transport, quietLog, () => now)).toBe('sent');
      expect(sent).toHaveLength(1);
      expect((await mailsOf(`invoiceId=${invoice.id}`)).items[0]).toMatchObject({
        status: 'sent',
        attempts: 2,
      });
    });

    it('schreibt keine Adressen, Namen oder Mailtexte ins Log', async () => {
      await issuedInvoice();
      await issuedInvoice();
      const lines: string[] = [];
      const log: WorkerLog = {
        info: (details, message) => lines.push(JSON.stringify({ message, ...details })),
        warn: (details, message) => lines.push(JSON.stringify({ message, ...details })),
        error: (details, message) => lines.push(JSON.stringify({ message, ...details })),
      };
      const { transport } = fakeTransport([
        { ok: false, retry: true, error: 'Microsoft 365 hat nicht angenommen (503)' },
      ]);
      await sendDueMails(database.db, transport, log, () => now);
      expect(lines).toHaveLength(2);
      const text = lines.join('\n');
      for (const secret of ['mia@example.test', 'Mieterin', 'Rechnung 2026', 'Testgasse']) {
        expect(text).not.toContain(secret);
      }
      expect(text).toContain('mail sent');
      expect(text).toContain('Microsoft 365 hat nicht angenommen (503)');
    });
  });
});

describe('Terminmails', () => {
  let database: TestDatabase;
  let signer: TestSigner;
  let app: FastifyInstance;
  let as: ReturnType<typeof requestAs>;
  let technician: string;
  let customerId: string;
  let propertyId: string;
  let now: Date;
  const { transport } = fakeTransport();

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    now = NOW;
    database = await createMigratedDatabase();
    await addStaff(database.db);
    technician = (
      await database.db
        .selectFrom('app_user')
        .select('id')
        .where('username', '=', 'techniker')
        .executeTakeFirstOrThrow()
    ).id;
    app = buildApp({
      db: database.db,
      verifyToken: signer.verifier,
      clock: () => now,
      mail: { sender: SENDER },
    });
    as = requestAs(app, signer);
    await as('admin', 'POST', '/legal-entities', entity);
    customerId = ((await as('dispatcher', 'POST', '/customers', mia)).json() as { id: string }).id;
    propertyId = (
      (await as('dispatcher', 'POST', '/properties', { address, units: [] })).json() as {
        id: string;
      }
    ).id;
  });
  afterEach(async () => {
    await app.close();
    await database.drop();
  });

  async function newJob(siteContact?: object) {
    const response = await as('dispatcher', 'POST', '/jobs', {
      clientId: customerId,
      billToId: customerId,
      propertyId,
      problemArea: 'kitchen',
      description: 'Abfluss verstopft',
      urgency: 'normal',
      channel: 'phone',
      ...(siteContact ? { siteContact } : {}),
    });
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string; number: string };
  }
  /** Dienstag, 15.12.2026, 08:00 Wiener Zeit */
  const tuesday = '2026-12-15T07:00:00Z';
  async function plan(jobId: string, plannedStart = tuesday, durationMinutes = 60) {
    const response = await as('dispatcher', 'POST', `/jobs/${jobId}/visits`, {
      plannedStart,
      durationMinutes,
      crewIds: [technician],
      leadTechnicianId: technician,
      notes: 'Schlüssel beim Hausbesorger',
    });
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string; version: number };
  }
  async function move(visit: { id: string; version: number }, patch: object) {
    const response = await as('dispatcher', 'PUT', `/visits/${visit.id}`, {
      plannedStart: tuesday,
      durationMinutes: 60,
      crewIds: [technician],
      leadTechnicianId: technician,
      notes: 'Schlüssel beim Hausbesorger',
      version: visit.version,
      ...patch,
    });
    expect(response.statusCode).toBe(200);
    return response.json() as { id: string; version: number };
  }
  const mailsOf = async (jobId: string) => {
    const response = await as('dispatcher', 'GET', `/mails?jobId=${jobId}`);
    expectMatchesContract('/mails', 'get', response);
    return (response.json() as { items: Mail[] }).items.reverse();
  };
  /** Lets the hold pass and the worker send everything due. */
  const sendAll = async () => {
    now = new Date(now.getTime() + 3 * 60_000);
    await sendDueMails(database.db, transport, quietLog, () => now);
  };

  it('bestätigt Auftraggeber und Ansprechpartner vor Ort den Termin, je mit eigener E-Mail', async () => {
    const job = await newJob({
      name: 'Herr Hausbesorger',
      phone: '0664 7654321',
      email: 'hausbesorger@example.test',
    });
    const fetched = await as('dispatcher', 'GET', `/jobs/${job.id}`);
    expectMatchesContract('/jobs/{jobId}', 'get', fetched);
    expect(fetched.json()).toMatchObject({
      siteContact: { name: 'Herr Hausbesorger', email: 'hausbesorger@example.test' },
    });

    const visit = await plan(job.id);
    const mails = await mailsOf(job.id);
    expect(mails.map((mail) => [mail.kind, mail.recipient, mail.status])).toEqual([
      ['visit_planned', 'mia@example.test', 'queued'],
      ['visit_planned', 'hausbesorger@example.test', 'queued'],
    ]);
    const [client, contact] = mails as [Mail, Mail];
    expect(client).toMatchObject({
      visitId: visit.id,
      subject: `Terminbestätigung für 15.12.2026 – Auftrag ${job.number}`,
      nextAttemptAt: '2026-12-14T10:02:00.000Z',
    });
    expect(client.body).toBe(
      [
        'Sehr geehrte Frau Mag. Mieterin,',
        '',
        'wir bestätigen Ihren Termin:',
        '',
        'Dienstag, 15.12.2026, 08:00 bis 09:00 Uhr',
        'Testgasse 12, 2485 Testdorf',
        '',
        'Falls der Termin nicht passt, rufen Sie uns bitte an oder antworten Sie auf diese E-Mail.',
        '',
        'Mit freundlichen Grüßen',
        '',
        signature({
          name: entity.name,
          address: entity.address,
          phone: '+436641234567',
          email: entity.email,
          website: entity.website,
          vatId: entity.vatId,
          companyRegisterNumber: entity.companyRegisterNumber,
          companyRegisterCourt: entity.companyRegisterCourt,
        }),
        '',
      ].join('\n'),
    );
    expect(contact.body.startsWith('Guten Tag Herr Hausbesorger,\n')).toBe(true);
    for (const internal of ['techniker', 'Schlüssel', '0664']) {
      expect(client.body).not.toContain(internal);
    }

    const history = (await as('dispatcher', 'GET', `/jobs/${job.id}/history`)).json() as {
      items: object[];
    };
    expect(history.items.slice(-2)).toMatchObject([
      { action: 'mail_queued', mailKind: 'visit_planned', recipient: 'mia@example.test' },
      { action: 'mail_queued', mailKind: 'visit_planned', recipient: 'hausbesorger@example.test' },
    ]);

    // Eine gemeinsame Adresse bekommt nur eine E-Mail, mit der Anrede des Auftraggebers.
    const shared = await newJob({ name: 'Mia', email: 'MIA@example.test' });
    await plan(shared.id, '2026-12-16T07:00:00Z');
    expect((await mailsOf(shared.id)).map((mail) => mail.recipient)).toEqual(['mia@example.test']);

    expect(
      (
        await as('dispatcher', 'POST', '/jobs', {
          ...{
            clientId: customerId,
            billToId: customerId,
            propertyId,
            problemArea: 'kitchen',
            description: 'x',
            urgency: 'normal',
            channel: 'phone',
          },
          siteContact: { name: 'X', email: 'kaputt' },
        })
      ).statusCode,
    ).toBe(400);
  });

  it('meldet eine Verschiebung mit altem und neuem Termin, aber keine Änderung an Besetzung oder Notiz', async () => {
    const job = await newJob();
    let visit = await plan(job.id);
    await sendAll();
    visit = await move(visit, { notes: 'Hund im Garten' });
    expect((await mailsOf(job.id)).map((mail) => [mail.kind, mail.status])).toEqual([
      ['visit_planned', 'sent'],
    ]);

    await move(visit, { plannedStart: '2026-12-15T09:00:00Z', durationMinutes: 90 });
    const [, changed] = (await mailsOf(job.id)) as [Mail, Mail];
    expect(changed).toMatchObject({
      kind: 'visit_changed',
      status: 'queued',
      subject: `Neuer Termin am 15.12.2026 – Auftrag ${job.number}`,
    });
    expect(changed.body).toContain(
      'Ihr Termin hat sich geändert. Statt Dienstag, 15.12.2026, 08:00 bis 09:00 Uhr kommen wir:\n\nDienstag, 15.12.2026, 10:00 bis 11:30 Uhr\nTestgasse 12, 2485 Testdorf',
    );
  });

  it('ersetzt eine noch wartende Terminmail und schreibt nur, was sich für den Kunden ändert', async () => {
    const job = await newJob();
    let visit = await plan(job.id);
    // Gleich korrigiert: Die Bestätigung nennt einfach den neuen Termin.
    visit = await move(visit, { plannedStart: '2026-12-15T08:00:00Z' });
    expect((await mailsOf(job.id)).map((mail) => [mail.kind, mail.status])).toEqual([
      ['visit_planned', 'superseded'],
      ['visit_planned', 'queued'],
    ]);
    expect((await mailsOf(job.id))[1]?.body).toContain('Dienstag, 15.12.2026, 09:00 bis 10:00 Uhr');
    await sendAll();

    // Zweimal verschoben, bevor die erste Änderung hinausging: Es zählt der zuletzt mitgeteilte Termin.
    visit = await move(visit, { plannedStart: '2026-12-15T10:00:00Z' });
    visit = await move(visit, { plannedStart: '2026-12-15T12:00:00Z' });
    let mails = await mailsOf(job.id);
    expect(mails.map((mail) => [mail.kind, mail.status])).toEqual([
      ['visit_planned', 'superseded'],
      ['visit_planned', 'sent'],
      ['visit_changed', 'superseded'],
      ['visit_changed', 'queued'],
    ]);
    expect(mails[3]?.body).toContain(
      'Statt Dienstag, 15.12.2026, 09:00 bis 10:00 Uhr kommen wir:\n\nDienstag, 15.12.2026, 13:00 bis 14:00 Uhr',
    );

    // Zurück auf den mitgeteilten Termin: keine E-Mail.
    await move(visit, { plannedStart: '2026-12-15T08:00:00Z' });
    mails = await mailsOf(job.id);
    expect(mails.map((mail) => mail.status)).toEqual([
      'superseded',
      'sent',
      'superseded',
      'superseded',
    ]);
  });

  it('sagt einen bestätigten Termin ab, einen unbestätigten nicht', async () => {
    const job = await newJob();
    const confirmed = await plan(job.id);
    await sendAll();
    const cancel = await as('dispatcher', 'POST', `/visits/${confirmed.id}/cancel`, {
      reason: 'Kunde krank',
    });
    expect(cancel.statusCode).toBe(200);
    const cancelled = (await mailsOf(job.id))[1] as Mail;
    expect(cancelled).toMatchObject({
      kind: 'visit_cancelled',
      subject: `Termin am 15.12.2026 abgesagt – Auftrag ${job.number}`,
    });
    expect(cancelled.body).toContain(
      'der Termin Dienstag, 15.12.2026, 08:00 bis 09:00 Uhr in Testgasse 12, 2485 Testdorf ist abgesagt.',
    );
    expect(cancelled.body).not.toContain('krank');

    const other = await newJob();
    const unconfirmed = await plan(other.id);
    await as('dispatcher', 'POST', `/visits/${unconfirmed.id}/cancel`, {});
    expect((await mailsOf(other.id)).map((mail) => [mail.kind, mail.status])).toEqual([
      ['visit_planned', 'superseded'],
    ]);
  });

  it('schreibt nichts zu begonnenen Terminen, und Terminmails verfallen mit Terminbeginn', async () => {
    const job = await newJob();
    await plan(job.id, '2026-12-14T07:00:00Z');
    expect(await mailsOf(job.id)).toEqual([]);

    // In einer Stunde; der Worker kommt erst danach dran.
    await plan(job.id, '2026-12-14T11:00:00Z');
    now = new Date('2026-12-14T11:00:00Z');
    const { sent, transport: counting } = fakeTransport();
    expect(await sendNextMail(database.db, counting, quietLog, () => now)).toBe('expired');
    expect(sent).toEqual([]);
    expect((await mailsOf(job.id)).map((mail) => mail.status)).toEqual(['expired']);
  });

  it('schreibt ohne eingerichteten Mailversand keine Terminmails', async () => {
    await app.close();
    app = buildApp({ db: database.db, verifyToken: signer.verifier, clock: () => now });
    as = requestAs(app, signer);
    const job = await newJob({ name: 'Herr Hausbesorger', email: 'hausbesorger@example.test' });
    await plan(job.id);
    expect(await mailsOf(job.id)).toEqual([]);
  });
});

describe('Microsoft Graph', () => {
  const config: GraphConfig = {
    sender: 'buero@example.test',
    tenantId: '11111111-2222-4333-8444-555555555555',
    clientId: '66666666-7777-4888-8999-000000000000',
    clientSecret: 'geheim-nur-fuer-den-test',
    loginUrl: 'https://login.example.test',
    graphUrl: 'https://graph.example.test/v1.0',
  };
  const message: OutgoingMessage = {
    to: 'mia@example.test',
    subject: 'Rechnung 2026-0001',
    body: 'Text',
    attachments: [
      {
        name: 'Rechnung-2026-0001.pdf',
        contentType: 'application/pdf',
        content: Buffer.from('%PDF'),
      },
    ],
  };
  const tokenAnswer = () =>
    new Response(
      JSON.stringify({ access_token: 'token-1', expires_in: 3599, token_type: 'Bearer' }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );

  function fakeFetch(answers: (() => Response | Promise<Response>)[]) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      const answer = answers.shift();
      if (!answer) throw new Error('keine Antwort vorbereitet');
      return Promise.resolve(answer());
    }) as unknown as typeof fetch;
    return { calls, fetchFn };
  }

  it('meldet sich mit Client Credentials an und sendet aus dem Büro-Postfach', async () => {
    const { calls, fetchFn } = fakeFetch([
      tokenAnswer,
      () => new Response(null, { status: 202 }),
      () => new Response(null, { status: 202 }),
    ]);
    let now = new Date('2026-12-14T10:00:00Z');
    const transport = createGraphTransport(config, { fetch: fetchFn, clock: () => now });
    expect(await transport.send(message)).toEqual({ ok: true });

    const [login, send] = calls as [(typeof calls)[number], (typeof calls)[number]];
    expect(login.url).toBe(
      'https://login.example.test/11111111-2222-4333-8444-555555555555/oauth2/v2.0/token',
    );
    expect(Object.fromEntries(login.init.body as URLSearchParams)).toEqual({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    });
    expect(send.url).toBe('https://graph.example.test/v1.0/users/buero%40example.test/sendMail');
    expect(send.init.method).toBe('POST');
    expect((send.init.headers as Record<string, string>).authorization).toBe('Bearer token-1');
    expect(JSON.parse(send.init.body as string)).toEqual({
      message: {
        subject: 'Rechnung 2026-0001',
        body: { contentType: 'Text', content: 'Text' },
        toRecipients: [{ emailAddress: { address: 'mia@example.test' } }],
        attachments: [
          {
            '@odata.type': '#microsoft.graph.fileAttachment',
            name: 'Rechnung-2026-0001.pdf',
            contentType: 'application/pdf',
            contentBytes: Buffer.from('%PDF').toString('base64'),
          },
        ],
      },
      saveToSentItems: true,
    });

    // Das Token gilt weiter, bis kurz vor Ablauf.
    now = new Date('2026-12-14T10:50:00Z');
    expect(await transport.send(message)).toEqual({ ok: true });
    expect(calls).toHaveLength(3);
  });

  it('übersetzt Fehler in Status und Fehlercode, ohne Adressen weiterzugeben', async () => {
    const graphError =
      (status: number, code: string, headers: Record<string, string> = {}) =>
      () =>
        new Response(
          JSON.stringify({ error: { code, message: `Recipient mia@example.test is ${code}` } }),
          { status, headers: { 'content-type': 'application/json', ...headers } },
        );
    const { fetchFn } = fakeFetch([
      tokenAnswer,
      graphError(400, 'ErrorInvalidRecipients'),
      graphError(429, 'ApplicationThrottled', { 'retry-after': '30' }),
      graphError(403, 'ErrorAccessDenied'),
      graphError(401, 'InvalidAuthenticationToken'),
      () =>
        new Response(
          JSON.stringify({ error: 'invalid_client', error_description: 'mia@example.test' }),
          { status: 401 },
        ),
    ]);
    const transport = createGraphTransport(config, { fetch: fetchFn });
    const results = [];
    for (let i = 0; i < 5; i += 1) results.push(await transport.send(message));
    expect(results).toEqual([
      {
        ok: false,
        retry: false,
        error: 'Microsoft 365 hat die E-Mail abgelehnt (400 ErrorInvalidRecipients)',
      },
      {
        ok: false,
        retry: true,
        error: 'Microsoft 365 hat nicht angenommen (429 ApplicationThrottled)',
        retryAfterSeconds: 30,
      },
      { ok: false, retry: true, error: 'Kein Zugriff auf das Postfach (403 ErrorAccessDenied)' },
      {
        ok: false,
        retry: true,
        error: 'Microsoft 365 hat nicht angenommen (401 InvalidAuthenticationToken)',
      },
      // Nach 401 holt der Transport ein neues Token.
      {
        ok: false,
        retry: true,
        error: 'Anmeldung bei Microsoft 365 fehlgeschlagen (401 invalid_client)',
      },
    ]);
    expect(JSON.stringify(results)).not.toContain('mia@example.test');

    const offline = createGraphTransport(config, {
      fetch: (() => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch,
    });
    expect(await offline.send(message)).toEqual({
      ok: false,
      retry: true,
      error: 'Anmeldung bei Microsoft 365 nicht erreichbar',
    });
  });
});

describe('Mailtexte', () => {
  it('grüßt Privatkunden mit Anrede und Titel, Firmen allgemein', () => {
    const base = {
      type: 'private',
      salutation: null,
      title: null,
      first_name: null,
      last_name: null,
    };
    expect(greeting({ ...base, salutation: 'ms', title: 'Mag.', last_name: 'Mieterin' })).toBe(
      'Sehr geehrte Frau Mag. Mieterin',
    );
    expect(greeting({ ...base, salutation: 'mr', last_name: 'Muster' })).toBe(
      'Sehr geehrter Herr Muster',
    );
    expect(greeting({ ...base, first_name: 'Alex', last_name: 'Muster' })).toBe(
      'Guten Tag Alex Muster',
    );
    expect(greeting({ ...base, type: 'property_manager' })).toBe('Sehr geehrte Damen und Herren');
  });

  it('nennt in der Signatur nur, was am Rechtsträger steht', () => {
    expect(
      signature({
        name: 'Beispiel Kanalservice e.U.',
        address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
      }),
    ).toBe('Beispiel Kanalservice e.U.\nTestgasse 1, 2485 Testdorf');
  });

  it('erkennt unbekannte Platzhalter', () => {
    expect(unknownPlaceholders('invoice', 'Rechnung {rechnungsnummer} {name} {}')).toEqual([
      'name',
      '',
    ]);
  });
});
