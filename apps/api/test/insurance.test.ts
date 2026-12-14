import { extractText } from 'unpdf';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectMatchesContract } from './helpers/contract.js';
import { startInvoicing, type Invoicing } from './helpers/invoicing.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const versicherung = {
  name: 'Beispiel Versicherung AG',
  phone: '01 5051234',
  email: 'service@versicherung.example.test',
  claimsEmail: 'schaden@versicherung.example.test',
  address: { street: 'Versicherungsplatz 1', postalCode: '1010', city: 'Wien', country: 'AT' },
  reportRequirements: 'Fotos vor und nach der Arbeit, Kamerabefahrung als Video',
};

type Insurer = { id: string; name: string; version: number };
type Claim = {
  insurer: { id: string; name: string };
  policyNumber?: string;
  claimNumber?: string;
  damageDate?: string;
  policyholder: { id: string; displayName: string };
};

describe('Versicherer und Versicherungsfall', () => {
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

  const createInsurer = async (input: object = versicherung) => {
    const response = await t.as('dispatcher', 'POST', '/insurers', input);
    expect(response.statusCode).toBe(201);
    return response.json() as Insurer;
  };
  const clientOf = async (jobId: string) =>
    ((await t.as('dispatcher', 'GET', `/jobs/${jobId}`)).json() as { client: { id: string } })
      .client.id;
  const setClaim = (
    jobId: string,
    body: object,
    who: 'dispatcher' | 'accounting' | 'management' = 'dispatcher',
  ) => t.as(who, 'PUT', `/jobs/${jobId}/insurance-claim`, body);
  const history = async (jobId: string) =>
    (
      (await t.as('dispatcher', 'GET', `/jobs/${jobId}/history`)).json() as {
        items: { action: string; insurerName?: string }[];
      }
    ).items.filter((item) => item.action.startsWith('insurance_claim'));

  it('führt Versicherer als Stammdaten, gepflegt von Dispatcher und Buchhaltung', async () => {
    const created = await t.as('dispatcher', 'POST', '/insurers', versicherung);
    expect(created.statusCode).toBe(201);
    expectMatchesContract('/insurers', 'post', created);
    const insurer = created.json() as Insurer;
    expect(insurer).toMatchObject({ ...versicherung, phone: '+4315051234', version: 1 });

    const twice = await t.as('accounting', 'POST', '/insurers', {
      name: 'beispiel versicherung ag',
    });
    expect(twice.statusCode).toBe(409);
    expect((twice.json() as { title: string }).title).toBe('Versicherer gibt es schon');

    const updated = await t.as('accounting', 'PUT', `/insurers/${insurer.id}`, {
      name: 'Beispiel Versicherung AG',
      claimsEmail: 'schaeden@versicherung.example.test',
      version: 1,
    });
    expect(updated.statusCode).toBe(200);
    expectMatchesContract('/insurers/{insurerId}', 'put', updated);
    expect(updated.json()).toMatchObject({
      version: 2,
      claimsEmail: 'schaeden@versicherung.example.test',
    });
    expect(updated.json()).not.toHaveProperty('address');
    const stale = await t.as('dispatcher', 'PUT', `/insurers/${insurer.id}`, {
      name: 'X',
      version: 1,
    });
    expect(stale.statusCode).toBe(409);
    expect((stale.json() as { title: string }).title).toBe('Inzwischen geändert');

    const list = await t.as('management', 'GET', '/insurers');
    expectMatchesContract('/insurers', 'get', list);
    expect((list.json() as { items: Insurer[] }).items.map((item) => item.name)).toEqual([
      'Beispiel Versicherung AG',
    ]);
    expect((await t.as('management', 'GET', `/insurers/${insurer.id}`)).statusCode).toBe(200);
    expect((await t.as('management', 'POST', '/insurers', { name: 'Andere AG' })).statusCode).toBe(
      403,
    );
    expect((await t.as('technician', 'GET', '/insurers')).statusCode).toBe(403);

    const invalid = await t.as('dispatcher', 'POST', '/insurers', {
      name: ' ',
      claimsEmail: 'kein-postfach',
      address: { street: 'Gasse 1', postalCode: '1', city: 'Wien', country: 'AT' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(
      (invalid.json() as { errors: { pointer: string }[] }).errors
        .map((error) => error.pointer)
        .sort(),
    ).toEqual(['/address/postalCode', '/claimsEmail', '/name']);

    const audit = await t.database.db
      .selectFrom('audit_log')
      .select('action')
      .where('entity_id', '=', insurer.id)
      .orderBy('id')
      .execute();
    expect(audit.map((entry) => entry.action)).toEqual(['insurer.created', 'insurer.updated']);
  });

  it('erfasst, ändert und entfernt den Versicherungsfall am Auftrag, mit Verlauf', async () => {
    const insurer = await createInsurer();
    const { jobId } = await t.billedVisit();
    const policyholderId = await clientOf(jobId);

    const set = await setClaim(jobId, {
      insurerId: insurer.id,
      policyNumber: ' P-123 ',
      damageDate: '2026-12-10',
      policyholderId,
    });
    expect(set.statusCode).toBe(200);
    expectMatchesContract('/jobs/{jobId}/insurance-claim', 'put', set);
    expect(set.json()).toMatchObject({
      insurer: { id: insurer.id, name: 'Beispiel Versicherung AG' },
      policyNumber: 'P-123',
      damageDate: '2026-12-10',
      policyholder: { id: policyholderId, displayName: 'Mag. Mia Mieterin' },
    });
    expect(set.json()).not.toHaveProperty('claimNumber');

    const later = await setClaim(
      jobId,
      {
        insurerId: insurer.id,
        policyNumber: 'P-123',
        claimNumber: 'S-456',
        damageDate: '2026-12-10',
        policyholderId,
      },
      'accounting',
    );
    expect(later.statusCode).toBe(200);
    const job = await t.as('dispatcher', 'GET', `/jobs/${jobId}`);
    expectMatchesContract('/jobs/{jobId}', 'get', job);
    expect((job.json() as { insuranceClaim: Claim }).insuranceClaim).toMatchObject({
      claimNumber: 'S-456',
    });

    const removed = await t.as('dispatcher', 'DELETE', `/jobs/${jobId}/insurance-claim`);
    expect(removed.statusCode).toBe(204);
    expect((await t.as('dispatcher', 'GET', `/jobs/${jobId}`)).json()).not.toHaveProperty(
      'insuranceClaim',
    );
    expect((await t.as('dispatcher', 'DELETE', `/jobs/${jobId}/insurance-claim`)).statusCode).toBe(
      404,
    );

    const entries = await history(jobId);
    expect(entries).toEqual([
      expect.objectContaining({
        action: 'insurance_claim_set',
        insurerName: 'Beispiel Versicherung AG',
      }),
      expect.objectContaining({ action: 'insurance_claim_set' }),
      expect.objectContaining({
        action: 'insurance_claim_removed',
        insurerName: 'Beispiel Versicherung AG',
      }),
    ]);
    expect(entries[1]).not.toHaveProperty('insurerName');
    const audit = await t.database.db
      .selectFrom('audit_log')
      .select('changes')
      .where('action', '=', 'job.insurance_claim_set')
      .orderBy('id')
      .execute();
    expect(audit[1]?.changes).toEqual({ claimNumber: { before: null, after: 'S-456' } });
  });

  it('prüft Eingaben, Rollen und stornierte Aufträge am Server', async () => {
    const insurer = await createInsurer();
    const { jobId } = await t.billedVisit();
    const policyholderId = await clientOf(jobId);
    const unknown = await setClaim(jobId, {
      insurerId: '00000000-0000-4000-8000-000000000000',
      policyholderId: '00000000-0000-4000-8000-000000000001',
    });
    expect(unknown.statusCode).toBe(400);
    expect(
      (unknown.json() as { errors: { pointer: string }[] }).errors.map((error) => error.pointer),
    ).toEqual(['/insurerId', '/policyholderId']);
    expect((await setClaim(jobId, { policyholderId })).statusCode).toBe(400);
    expect(
      (await setClaim(jobId, { insurerId: insurer.id, policyholderId }, 'management')).statusCode,
    ).toBe(403);
    expect(
      (
        await setClaim('00000000-0000-4000-8000-000000000000', {
          insurerId: insurer.id,
          policyholderId,
        })
      ).statusCode,
    ).toBe(404);

    const { jobId: other } = await t.billedVisit();
    expect(
      (
        await t.as('dispatcher', 'POST', `/jobs/${other}/status`, {
          status: 'cancelled',
          reason: 'Kunde hat selbst repariert',
        })
      ).statusCode,
    ).toBe(200);
    const cancelled = await setClaim(other, { insurerId: insurer.id, policyholderId });
    expect(cancelled.statusCode).toBe(409);
    expect((cancelled.json() as { title: string }).title).toBe('Auftrag storniert');
  });

  it('nennt die Schadendaten auf Rechnung, PDF, Mail und Storno, wie am Tag der Ausstellung', async () => {
    const insurer = await createInsurer();
    const { jobId, visitId } = await t.billedVisit();
    const policyholderId = await clientOf(jobId);
    await setClaim(jobId, {
      insurerId: insurer.id,
      policyNumber: 'P-123',
      claimNumber: 'S-456',
      damageDate: '2026-12-10',
      policyholderId,
    });
    const issued = await t.as('accounting', 'POST', `/visits/${visitId}/invoice`);
    expect(issued.statusCode).toBe(201);
    expectMatchesContract('/visits/{visitId}/invoice', 'post', issued);
    const invoice = issued.json() as { id: string; insurance?: object };
    const insurance = {
      insurerName: 'Beispiel Versicherung AG',
      policyNumber: 'P-123',
      claimNumber: 'S-456',
      damageDate: '2026-12-10',
      policyholderName: 'Mag. Mia Mieterin',
    };
    expect(invoice.insurance).toEqual(insurance);

    const pdf = await t.as('accounting', 'GET', `/invoices/${invoice.id}/pdf`);
    const { text } = await extractText(new Uint8Array(pdf.rawPayload), { mergePages: true });
    expect(text.replace(/\s+/g, ' ')).toContain(
      'Versicherungsfall: Beispiel Versicherung AG, Polizzennummer P-123, Schadennummer S-456, Schadendatum 10.12.2026, Versicherungsnehmer Mag. Mia Mieterin',
    );
    const mail = await t.database.db
      .selectFrom('outgoing_mail')
      .select('body')
      .where('invoice_id', '=', invoice.id)
      .executeTakeFirstOrThrow();
    expect(mail.body).toContain(
      'in Testgasse 12, 2485 Testdorf.\n\nZum Einreichen bei Ihrer Versicherung: Beispiel Versicherung AG, Polizzennummer P-123, Schadennummer S-456, Schadendatum 10.12.2026, Versicherungsnehmer Mag. Mia Mieterin.\n\nBitte überweisen',
    );

    // Spätere Änderungen am Auftrag ändern die ausgestellte Rechnung nicht.
    await t.as('dispatcher', 'DELETE', `/jobs/${jobId}/insurance-claim`);
    expect(
      (
        (await t.as('accounting', 'GET', `/invoices/${invoice.id}`)).json() as {
          insurance?: object;
        }
      ).insurance,
    ).toEqual(insurance);
    const storno = await t.as('accounting', 'POST', `/invoices/${invoice.id}/cancel`, {
      reason: 'Falscher Betrag',
    });
    expect((storno.json() as { insurance?: object }).insurance).toEqual(insurance);

    // Ohne Versicherungsfall: kein Absatz in der Mail
    const plain = (await t.issuedInvoice()) as { id: string };
    const plainMail = await t.database.db
      .selectFrom('outgoing_mail')
      .select('body')
      .where('invoice_id', '=', plain.id)
      .executeTakeFirstOrThrow();
    expect(plainMail.body).toContain('in Testgasse 12, 2485 Testdorf.\n\nBitte überweisen');
    expect(plainMail.body).not.toContain('Versicherung');
  });
});
