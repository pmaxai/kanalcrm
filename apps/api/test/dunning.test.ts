import { sql } from 'kysely';
import { extractText } from 'unpdf';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { delayInterest, rateOn } from '../src/dunning/interest.js';
import type { MailTransport, OutgoingMessage } from '../src/mail/graph.js';
import { sendDueMails } from '../src/mail/worker.js';
import { deadlineOf, nextStage, type DunningSettings } from '../src/dunning/stages.js';
import { expectMatchesContract } from './helpers/contract.js';
import { firma, startInvoicing, type Invoicing } from './helpers/invoicing.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

const settings: DunningSettings = {
  reminderDays: 7,
  firstDunningDays: 14,
  secondDunningDays: 14,
  collectionDays: 14,
  interestEnabled: true,
  lumpSumEnabled: true,
};

describe('Verzugszinsen', () => {
  const rates = [
    { validFrom: '2025-07-01', basisPoints: 153 },
    { validFrom: '2026-07-01', basisPoints: 200 },
    { validFrom: '2026-08-01', basisPoints: 999 },
  ];

  it('nimmt bei Privaten 4 %, bei Unternehmen den Basiszinssatz vom Halbjahresbeginn plus 9,2 Punkte', () => {
    expect(rateOn('2026-12-01', true, rates)).toBe(400);
    expect(rateOn('2026-06-30', false, rates)).toBe(1073);
    expect(rateOn('2026-07-01', false, rates)).toBe(1120);
    // Ein Satz ab 1. August zählt erst ab dem nächsten Halbjahr.
    expect(rateOn('2026-12-31', false, rates)).toBe(1120);
    expect(rateOn('2027-01-01', false, rates)).toBe(1919);
  });

  it('rechnet ab dem Tag nach Fälligkeit auf den jeweils offenen Betrag, je Abschnitt gerundet', () => {
    const result = delayInterest({
      grossCents: 31090,
      dueDate: '2026-06-25',
      until: '2026-07-05',
      payments: [
        { paidOn: '2026-07-03', amountCents: 10000 },
        { paidOn: '2026-07-20', amountCents: 21090 },
      ],
      consumer: false,
      baseRates: rates,
    });
    expect(result.segments).toEqual([
      // 31090 × 10,73 % × 5 / 365 = 45,70 → 46 Cent
      {
        from: '2026-06-26',
        until: '2026-06-30',
        days: 5,
        principalCents: 31090,
        rateBasisPoints: 1073,
        cents: 46,
      },
      // 31090 × 11,20 % × 2 / 365 = 19,08 → 19 Cent
      {
        from: '2026-07-01',
        until: '2026-07-02',
        days: 2,
        principalCents: 31090,
        rateBasisPoints: 1120,
        cents: 19,
      },
      // 21090 × 11,20 % × 3 / 365 = 19,41 → 19 Cent
      {
        from: '2026-07-03',
        until: '2026-07-05',
        days: 3,
        principalCents: 21090,
        rateBasisPoints: 1120,
        cents: 19,
      },
    ]);
    expect(result.cents).toBe(84);
  });

  it('rundet halbe Cent auf und hört mit der vollen Zahlung auf', () => {
    const base = { dueDate: '2026-01-01', until: '2026-01-02', payments: [], consumer: false };
    const tenPercent = [{ validFrom: '2026-01-01', basisPoints: 80 }];
    // 1825 Cent × 10 % / 365 = genau 0,5 Cent
    expect(delayInterest({ ...base, grossCents: 1825, baseRates: tenPercent }).cents).toBe(1);
    expect(delayInterest({ ...base, grossCents: 1824, baseRates: tenPercent }).cents).toBe(0);
    expect(
      delayInterest({
        ...base,
        until: '2026-03-01',
        grossCents: 31090,
        payments: [{ paidOn: '2026-01-02', amountCents: 31090 }],
        consumer: true,
        baseRates: [],
      }),
    ).toEqual({ segments: [], cents: 0 });
  });
});

describe('Mahnstufen', () => {
  it('folgen den Fristen und nennen die nächste Stufe als neue Zahlungsfrist', () => {
    expect(nextStage('2026-12-28', [], settings)).toEqual({
      stage: 'reminder',
      dueOn: '2027-01-04',
    });
    expect(
      nextStage('2026-12-28', [{ level: 'reminder', issueDate: '2027-01-05' }], settings),
    ).toEqual({ stage: 'first_dunning', dueOn: '2027-01-19' });
    expect(
      nextStage(
        '2026-12-28',
        [
          { level: 'first_dunning', issueDate: '2027-01-19' },
          { level: 'reminder', issueDate: '2027-01-05' },
          { level: 'second_dunning', issueDate: '2027-02-02' },
        ],
        settings,
      ),
    ).toEqual({ stage: 'collection', dueOn: '2027-02-16' });
    expect(deadlineOf('reminder', '2027-01-05', { ...settings, firstDunningDays: 10 })).toBe(
      '2027-01-15',
    );
  });
});

describe('Mahnwesen', () => {
  let signer: TestSigner;
  let t: Invoicing;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    t = await startInvoicing(signer);
  });
  afterEach(async () => {
    await t.close();
  });

  /** 10:00 in Wien on that day */
  const on = (day: string) => t.setNow(new Date(`${day}T09:00:00Z`));
  const due = async () => {
    const response = await t.as('accounting', 'GET', '/dunning/due');
    expectMatchesContract('/dunning/due', 'get', response);
    return (response.json() as { items: { invoiceId: string; stage: string }[] }).items;
  };
  const dun = (invoiceId: string) =>
    t.as('accounting', 'POST', `/invoices/${invoiceId}/dunning-notices`);

  it('führt eine Privatkundin von der Erinnerung bis zur Übergabe an Inkasso', async () => {
    const invoice = await t.issuedInvoice();
    expect(invoice.dueDate).toBe('2026-12-28');

    on('2027-01-03');
    expect(await due()).toEqual([]);
    expect(((await dun(invoice.id)).json() as { title: string }).title).toBe('Noch nicht fällig');

    on('2027-01-04');
    expect(await due()).toMatchObject([
      {
        invoiceId: invoice.id,
        invoiceNumber: '2026-0001',
        recipientName: 'Frau Mag. Mia Mieterin',
        openCents: 31090,
        daysOverdue: 7,
        stage: 'reminder',
        stageDueOn: '2027-01-04',
      },
    ]);
    const reminder = await dun(invoice.id);
    expect(reminder.statusCode).toBe(201);
    expectMatchesContract('/invoices/{invoiceId}/dunning-notices', 'post', reminder);
    expect(reminder.json()).toMatchObject({
      level: 'reminder',
      issueDate: '2027-01-04',
      deadline: '2027-01-18',
      openCents: 31090,
      interest: [],
      interestCents: 0,
      feeCents: 0,
      totalCents: 31090,
      consumer: true,
      recipient: { name: 'Frau Mag. Mia Mieterin' },
    });
    expect(await due()).toEqual([]);

    // Teilzahlung, dann 1. Mahnung mit 4 % auf den jeweils offenen Betrag
    on('2027-01-10');
    await t.as('accounting', 'POST', `/invoices/${invoice.id}/payments`, {
      paidOn: '2027-01-10',
      amountCents: 10000,
    });
    on('2027-01-18');
    expect(await due()).toMatchObject([{ stage: 'first_dunning', openCents: 21090 }]);
    const first = (await dun(invoice.id)).json();
    expect(first).toMatchObject({
      level: 'first_dunning',
      deadline: '2027-02-01',
      paidCents: 10000,
      openCents: 21090,
      interest: [
        // 31090 × 4 % × 12 / 365 = 40,89 → 41 Cent
        {
          from: '2026-12-29',
          until: '2027-01-09',
          days: 12,
          principalCents: 31090,
          rateBasisPoints: 400,
          cents: 41,
        },
        // 21090 × 4 % × 9 / 365 = 20,80 → 21 Cent
        {
          from: '2027-01-10',
          until: '2027-01-18',
          days: 9,
          principalCents: 21090,
          rateBasisPoints: 400,
          cents: 21,
        },
      ],
      interestCents: 62,
      feeCents: 0,
      totalCents: 21152,
    });

    on('2027-02-01');
    const second = (await dun(invoice.id)).json();
    expect(second).toMatchObject({ level: 'second_dunning', deadline: '2027-02-15' });

    on('2027-02-15');
    expect(await due()).toMatchObject([{ stage: 'collection', lastLevel: 'second_dunning' }]);
    const done = await dun(invoice.id);
    expect(done.statusCode).toBe(409);
    expect((done.json() as { title: string }).title).toBe('Alle Mahnstufen verschickt');

    const list = await t.as('dispatcher', 'GET', `/invoices/${invoice.id}/dunning-notices`);
    expectMatchesContract('/invoices/{invoiceId}/dunning-notices', 'get', list);
    expect((list.json() as { items: { level: string }[] }).items.map((item) => item.level)).toEqual(
      ['reminder', 'first_dunning', 'second_dunning'],
    );

    const history = await t.as('dispatcher', 'GET', `/jobs/${invoice.jobId}/history`);
    expectMatchesContract('/jobs/{jobId}/history', 'get', history);
    expect(
      (history.json() as { items: { action: string }[] }).items.filter(
        (item) => item.action === 'dunning_issued',
      ),
    ).toMatchObject([
      { dunningLevel: 'reminder', invoiceNumber: '2026-0001', amountCents: 31090 },
      { dunningLevel: 'first_dunning', amountCents: 21152 },
      { dunningLevel: 'second_dunning' },
    ]);
  });

  it('verlangt von Unternehmen Basiszinssatz plus 9,2 Punkte und einmal 40 €', async () => {
    const company = await t.customer(firma);
    const invoice = await t.issuedInvoice(company);
    on('2027-01-04');
    await dun(invoice.id);
    on('2027-01-18');
    const first = (await dun(invoice.id)).json();
    // 31090 × 10,73 % × 21 / 365 = 191,94 → 192 Cent
    expect(first).toMatchObject({
      consumer: false,
      interest: [{ days: 21, rateBasisPoints: 1073, cents: 192 }],
      interestCents: 192,
      feeCents: 4000,
      totalCents: 31090 + 192 + 4000,
    });
    on('2027-02-01');
    // 2. Mahnung: Zinsen bis heute, 31090 × 10,73 % × 35 / 365 = 319,88 → 320 Cent; Pauschale bleibt
    expect((await dun(invoice.id)).json()).toMatchObject({
      interest: [{ from: '2026-12-29', until: '2027-02-01', days: 35, cents: 320 }],
      interestCents: 320,
      feeCents: 4000,
    });
  });

  it('druckt die Mahnung mit Zinsen, Frist und Bezahl-QR-Code', async () => {
    const company = await t.customer(firma);
    const invoice = await t.issuedInvoice(company);
    on('2027-01-04');
    await dun(invoice.id);
    on('2027-01-18');
    const first = (await dun(invoice.id)).json() as { id: string };
    const response = await t.as('management', 'GET', `/dunning-notices/${first.id}/pdf`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="1-Mahnung-2026-0001.pdf"',
    );
    const { text } = await extractText(new Uint8Array(response.rawPayload), { mergePages: true });
    const flat = text.replace(/\s+/g, ' ');
    for (const expected of [
      '1. Mahnung',
      'Beispiel Bau GmbH',
      'Rechnungsnummer 2026-0001',
      'Fällig seit 28.12.2026',
      'trotz unserer Zahlungserinnerung',
      'bis 01.02.2027',
      'Verzugszinsen 10,73 % im Jahr (Basiszinssatz plus 9,2 Prozentpunkte) auf 310,90 € vom 29.12.2026 bis 18.01.2027 (21 Tage)',
      'Pauschale für Betreibungskosten (§ 458 UGB) 40,00 €',
      'Gesamtbetrag 352,82 €',
      'IBAN AT61 1904 3002 3457 3201',
      'Zahlen mit Code',
    ]) {
      expect(flat).toContain(expected);
    }
    expect((await t.as('technician', 'GET', `/dunning-notices/${first.id}/pdf`)).statusCode).toBe(
      403,
    );
    await expect(
      sql`update dunning_notice set total_cents = 0 where id = ${first.id}`.execute(t.database.db),
    ).rejects.toThrow(/unveränderlich/);
    await expect(
      sql`delete from dunning_notice where id = ${first.id}`.execute(t.database.db),
    ).rejects.toThrow(/unveränderlich/);
  });

  it('mahnt bezahlte, stornierte und nicht fällige Rechnungen nicht', async () => {
    const paid = await t.issuedInvoice();
    const cancelled = await t.issuedInvoice();
    await t.as('accounting', 'POST', `/invoices/${paid.id}/payments`, {
      paidOn: '2026-12-14',
      amountCents: 31090,
    });
    await t.as('accounting', 'POST', `/invoices/${cancelled.id}/cancel`, { reason: 'Doppelt' });
    on('2027-03-01');
    expect(await due()).toEqual([]);
    expect(((await dun(paid.id)).json() as { title: string }).title).toBe('Nichts offen');
    expect(((await dun(cancelled.id)).json() as { title: string }).title).toBe(
      'Keine Mahnung möglich',
    );
    expect(
      (await t.as('dispatcher', 'POST', `/invoices/${paid.id}/dunning-notices`)).statusCode,
    ).toBe(403);
    expect((await t.as('dispatcher', 'GET', '/dunning/due')).statusCode).toBe(403);
    expect((await t.as('management', 'GET', '/dunning/due')).statusCode).toBe(200);
  });

  it('lässt Admins Fristen, Zinsen, Pauschale und Basiszinssätze einstellen', async () => {
    const read = await t.as('admin', 'GET', '/dunning-settings');
    expectMatchesContract('/dunning-settings', 'get', read);
    expect(read.json()).toEqual({
      reminderDays: 7,
      firstDunningDays: 14,
      secondDunningDays: 14,
      collectionDays: 14,
      interestEnabled: true,
      lumpSumEnabled: true,
      baseRates: [{ validFrom: '2025-07-01', basisPoints: 153 }],
    });
    const changed = {
      reminderDays: 3,
      firstDunningDays: 10,
      secondDunningDays: 10,
      collectionDays: 21,
      interestEnabled: false,
      lumpSumEnabled: false,
      baseRates: [
        { validFrom: '2027-01-01', basisPoints: 120 },
        { validFrom: '2025-07-01', basisPoints: 153 },
      ],
    };
    const saved = await t.as('admin', 'PUT', '/dunning-settings', changed);
    expect(saved.statusCode).toBe(200);
    expectMatchesContract('/dunning-settings', 'put', saved);
    expect(saved.json()).toMatchObject({
      reminderDays: 3,
      baseRates: [
        { validFrom: '2025-07-01', basisPoints: 153 },
        { validFrom: '2027-01-01', basisPoints: 120 },
      ],
    });

    // Ohne Zinsen und Pauschale verlangt auch die Mahnung an eine Firma nur den offenen Betrag.
    const invoice = await t.issuedInvoice(await t.customer(firma));
    on('2026-12-31');
    expect((await dun(invoice.id)).json()).toMatchObject({
      level: 'reminder',
      deadline: '2027-01-10',
    });
    on('2027-01-10');
    expect((await dun(invoice.id)).json()).toMatchObject({
      level: 'first_dunning',
      interestCents: 0,
      feeCents: 0,
      totalCents: 31090,
    });

    const errors = async (body: object) =>
      (
        (await t.as('admin', 'PUT', '/dunning-settings', body)).json() as {
          errors: { pointer: string }[];
        }
      ).errors.map((error) => error.pointer);
    expect(await errors({ ...changed, reminderDays: 0 })).toEqual(['/reminderDays']);
    expect(
      await errors({
        ...changed,
        baseRates: [
          { validFrom: '2027-01-01', basisPoints: 120 },
          { validFrom: '2027-01-01', basisPoints: 130 },
        ],
      }),
    ).toEqual(['/baseRates/1/validFrom']);
    for (const who of ['accounting', 'dispatcher', 'management'] as const) {
      expect((await t.as(who, 'GET', '/dunning-settings')).statusCode).toBe(403);
      expect((await t.as(who, 'PUT', '/dunning-settings', changed)).statusCode).toBe(403);
    }
  });
});

describe('Mahnungen per E-Mail', () => {
  let signer: TestSigner;
  let t: Invoicing;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    t = await startInvoicing(signer, { mailSender: 'buero@example.test' });
  });
  afterEach(async () => {
    await t.close();
  });

  const on = (day: string) => t.setNow(new Date(`${day}T09:00:00Z`));
  type Mail = {
    kind: string;
    recipient: string;
    subject: string;
    body: string;
    dunningNoticeId?: string;
  };
  const mailsOf = async (invoiceId: string) =>
    ((await t.as('accounting', 'GET', `/mails?invoiceId=${invoiceId}`)).json() as { items: Mail[] })
      .items;

  it('schickt die Erinnerung mit Mahnung und Rechnung als PDF an den Rechnungsempfänger', async () => {
    const invoice = await t.issuedInvoice();
    on('2027-01-04');
    expect(
      ((await t.as('accounting', 'GET', '/dunning/due')).json() as { items: object[] }).items,
    ).toMatchObject([{ delivery: 'mail' }]);
    const created = await t.as('accounting', 'POST', `/invoices/${invoice.id}/dunning-notices`);
    expectMatchesContract('/invoices/{invoiceId}/dunning-notices', 'post', created);
    const notice = created.json() as { id: string; mailRecipient?: string };
    expect(notice.mailRecipient).toBe('mia@example.test');
    expect(
      (
        (await t.as('dispatcher', 'GET', `/invoices/${invoice.id}/dunning-notices`)).json() as {
          items: { mailRecipient?: string }[];
        }
      ).items[0]?.mailRecipient,
    ).toBe('mia@example.test');

    const [mail] = await mailsOf(invoice.id);
    expect(mail).toMatchObject({
      kind: 'reminder',
      recipient: 'mia@example.test',
      subject: 'Zahlungserinnerung zu Rechnung 2026-0001',
      dunningNoticeId: notice.id,
    });
    expect(mail?.body).toContain(
      'Sehr geehrte Frau Mag. Mieterin,\n\nsicher ist es Ihrer Aufmerksamkeit entgangen: Unsere Rechnung 2026-0001 vom 14.12.2026 war am 28.12.2026 fällig und ist mit 310,90 € noch offen. Bitte überweisen Sie den Betrag bis 18.01.2027.',
    );

    const sent: OutgoingMessage[] = [];
    const transport: MailTransport = {
      send: (message) => {
        sent.push(message);
        return Promise.resolve({ ok: true });
      },
    };
    const log = { info: () => {}, warn: () => {}, error: () => {} };
    await sendDueMails(t.database.db, transport, log, () => t.now());
    const reminder = sent.find((message) => message.subject.startsWith('Zahlungserinnerung'));
    expect(reminder?.attachments.map((file) => file.name)).toEqual([
      'Zahlungserinnerung-2026-0001.pdf',
      'Rechnung-2026-0001.pdf',
    ]);
    const { text } = await extractText(new Uint8Array(reminder?.attachments[0]?.content ?? []), {
      mergePages: true,
    });
    expect(text).toContain('Zahlungserinnerung');
  });

  it('nimmt den Mailtext aus dem Admin-Portal und schickt ohne Adresse per Post', async () => {
    await t.as('admin', 'PUT', '/mail-templates/first_dunning', {
      subject: 'Mahnung {rechnungsnummer}',
      body: 'Bitte zahlen Sie {gesamt} bis {frist} (Zinsen {zinsen}, Pauschale {pauschale}, offen {offen}).',
    });
    const company = await t.customer({ ...firma, email: 'bau@example.test' });
    const invoice = await t.issuedInvoice(company);
    const quiet = await t.customer({ ...firma, companyName: 'Stille Bau GmbH', email: undefined });
    const byPost = await t.issuedInvoice(quiet);

    on('2027-01-04');
    for (const id of [invoice.id, byPost.id]) {
      await t.as('accounting', 'POST', `/invoices/${id}/dunning-notices`);
    }
    on('2027-01-18');
    const due = (await t.as('accounting', 'GET', '/dunning/due')).json() as {
      items: { invoiceId: string; delivery: string }[];
    };
    expect(due.items.map((item) => [item.invoiceId, item.delivery])).toEqual([
      [invoice.id, 'mail'],
      [byPost.id, 'post'],
    ]);
    await t.as('accounting', 'POST', `/invoices/${invoice.id}/dunning-notices`);
    const post = (
      await t.as('accounting', 'POST', `/invoices/${byPost.id}/dunning-notices`)
    ).json() as object;
    expect(post).not.toHaveProperty('mailRecipient');
    expect((await mailsOf(byPost.id)).map((mail) => mail.kind)).toEqual([]);

    const first = (await mailsOf(invoice.id)).find((mail) => mail.kind === 'first_dunning');
    expect(first).toMatchObject({
      recipient: 'bau@example.test',
      subject: 'Mahnung 2026-0001',
    });
    expect(
      first?.body.startsWith(
        'Bitte zahlen Sie 352,82 € bis 01.02.2027 (Zinsen 1,92 €, Pauschale 40,00 €, offen 310,90 €).\n\nBeispiel Kanalservice GmbH',
      ),
    ).toBe(true);
  });
});

describe('Mahnsperre', () => {
  let signer: TestSigner;
  let t: Invoicing;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    t = await startInvoicing(signer);
  });
  afterEach(async () => {
    await t.close();
  });

  const on = (day: string) => t.setNow(new Date(`${day}T09:00:00Z`));
  const hold = (invoiceId: string, body: object, who: 'accounting' | 'dispatcher' = 'accounting') =>
    t.as(who, 'PUT', `/invoices/${invoiceId}/dunning-hold`, body);
  const dueItems = async () =>
    (
      (await t.as('accounting', 'GET', '/dunning/due')).json() as {
        items: { invoiceId: string; stage: string; hold?: { reason: string; until: string } }[];
      }
    ).items;

  it('hält Mahnungen bis einschließlich zum Enddatum zurück, danach ist die Stufe sofort fällig', async () => {
    const invoice = await t.issuedInvoice();
    on('2027-01-02');
    const set = await hold(invoice.id, { reason: ' Kunde reklamiert ', until: '2027-01-20' });
    expect(set.statusCode).toBe(200);
    expectMatchesContract('/invoices/{invoiceId}/dunning-hold', 'put', set);
    expect(set.json()).toMatchObject({
      reason: 'Kunde reklamiert',
      until: '2027-01-20',
      setBy: 'buchhaltung',
    });
    const read = await t.as('management', 'GET', `/invoices/${invoice.id}`);
    expectMatchesContract('/invoices/{invoiceId}', 'get', read);
    expect(read.json()).toMatchObject({
      dunningHold: { reason: 'Kunde reklamiert', until: '2027-01-20' },
    });

    on('2027-01-20');
    const due = await t.as('accounting', 'GET', '/dunning/due');
    expectMatchesContract('/dunning/due', 'get', due);
    expect((due.json() as { items: object[] }).items).toMatchObject([
      { invoiceId: invoice.id, stage: 'reminder', hold: { until: '2027-01-20' } },
    ]);
    const refused = await t.as('accounting', 'POST', `/invoices/${invoice.id}/dunning-notices`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({
      title: 'Mahnsperre',
      detail: 'Für diese Rechnung gilt bis 20.01.2027 eine Mahnsperre: Kunde reklamiert',
    });

    on('2027-01-21');
    expect(await dueItems()).toEqual([expect.not.objectContaining({ hold: expect.anything() })]);
    expect((await t.as('accounting', 'GET', `/invoices/${invoice.id}`)).json()).not.toHaveProperty(
      'dunningHold',
    );
    expect(
      (await t.as('accounting', 'POST', `/invoices/${invoice.id}/dunning-notices`)).json(),
    ).toMatchObject({ level: 'reminder', issueDate: '2027-01-21' });

    const history = await t.as('dispatcher', 'GET', `/jobs/${invoice.jobId}/history`);
    expectMatchesContract('/jobs/{jobId}/history', 'get', history);
    expect(
      (history.json() as { items: { action: string }[] }).items.find(
        (item) => item.action === 'dunning_hold_set',
      ),
    ).toMatchObject({
      invoiceNumber: '2026-0001',
      reason: 'Kunde reklamiert',
      holdUntil: '2027-01-20',
    });
  });

  it('ersetzt eine Sperre durch eine neue und hebt sie vorzeitig auf', async () => {
    const invoice = await t.issuedInvoice();
    on('2027-01-05');
    await hold(invoice.id, { reason: 'Kunde reklamiert', until: '2027-02-28' });
    await hold(invoice.id, { reason: 'Ratenzahlung vereinbart', until: '2027-03-31' });
    expect((await t.as('accounting', 'GET', `/invoices/${invoice.id}`)).json()).toMatchObject({
      dunningHold: { reason: 'Ratenzahlung vereinbart', until: '2027-03-31' },
    });
    const open = await t.database.db
      .selectFrom('dunning_hold')
      .select('reason')
      .where('lifted_at', 'is', null)
      .execute();
    expect(open).toEqual([{ reason: 'Ratenzahlung vereinbart' }]);

    expect(
      (await t.as('dispatcher', 'DELETE', `/invoices/${invoice.id}/dunning-hold`)).statusCode,
    ).toBe(403);
    expect(
      (await t.as('accounting', 'DELETE', `/invoices/${invoice.id}/dunning-hold`)).statusCode,
    ).toBe(204);
    expect(
      (await t.as('accounting', 'DELETE', `/invoices/${invoice.id}/dunning-hold`)).statusCode,
    ).toBe(404);
    expect((await dueItems())[0]).not.toHaveProperty('hold');
    expect(
      (await t.as('accounting', 'POST', `/invoices/${invoice.id}/dunning-notices`)).statusCode,
    ).toBe(201);
    const history = (await t.as('dispatcher', 'GET', `/jobs/${invoice.jobId}/history`)).json() as {
      items: { action: string }[];
    };
    expect(
      history.items.map((item) => item.action).filter((a) => a.startsWith('dunning_hold')),
    ).toEqual(['dunning_hold_set', 'dunning_hold_set', 'dunning_hold_lifted']);
  });

  it('prüft Grund, Enddatum, Rechnung und Rolle', async () => {
    const invoice = await t.issuedInvoice();
    on('2027-01-05');
    const pointers = async (body: object) =>
      ((await hold(invoice.id, body)).json() as { errors: { pointer: string; detail: string }[] })
        .errors;
    expect(await pointers({ reason: 'x', until: '2027-01-04' })).toEqual([
      { pointer: '/until', detail: 'Bitte ein Datum von heute bis 04.07.2027 angeben.' },
    ]);
    expect((await pointers({ reason: 'x', until: '2027-07-05' }))[0]?.pointer).toBe('/until');
    expect((await hold(invoice.id, { reason: 'x', until: '2027-07-04' })).statusCode).toBe(200);
    expect((await pointers({ reason: ' ', until: '2027-01-10' })).map((e) => e.pointer)).toEqual([
      '/reason',
    ]);
    expect(
      (await hold(invoice.id, { reason: 'x', until: '2027-01-10' }, 'dispatcher')).statusCode,
    ).toBe(403);

    await t.as('accounting', 'POST', `/invoices/${invoice.id}/payments`, {
      paidOn: '2027-01-05',
      amountCents: 31090,
    });
    const paid = await hold(invoice.id, { reason: 'x', until: '2027-01-10' });
    expect(paid.statusCode).toBe(409);
    expect((paid.json() as { title: string }).title).toBe('Keine Mahnsperre möglich');
  });
});
