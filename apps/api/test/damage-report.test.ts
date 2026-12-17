import { signedWorkReport } from './helpers/documents.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Jimp } from 'jimp';
import { extractText } from 'unpdf';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingMessage, SendResult } from '../src/mail/graph.js';
import { sendDueMails, type WorkerLog } from '../src/mail/worker.js';
import { makePreview, PREVIEW_MAX_BYTES, previewsFrom } from '../src/media/preview.js';
import { expectMatchesContract } from './helpers/contract.js';
import { startInvoicing, type Invoicing } from './helpers/invoicing.js';
import { STAFF } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const SENDER = 'buero@example.test';
const versicherung = {
  name: 'Beispiel Versicherung AG',
  claimsEmail: 'schaden@versicherung.example.test',
  address: { street: 'Versicherungsplatz 1', postalCode: '1010', city: 'Wien', country: 'AT' },
};
const verwaltung = {
  type: 'property_manager',
  companyName: 'Beispiel Hausverwaltung GmbH',
  email: 'verwaltung@example.test',
  billingAddress: { street: 'Verwaltungsweg 3', postalCode: '1010', city: 'Wien', country: 'AT' },
  phones: [],
  collectiveInvoice: true,
  purchaseOrderRequired: false,
  contacts: [],
};
const quietLog: WorkerLog = { info: () => {}, warn: () => {}, error: () => {} };
const checksum = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/** A JPEG with a pattern, so it does not shrink to nothing; small ones keep the tests quick. */
async function jpeg(width: number, height: number, seed = 1): Promise<Buffer> {
  const image = new Jimp({ width, height, color: 0x336699ff });
  let state = seed;
  image.scan((x, y, index) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    image.bitmap.data[index] = (x * 7 + (state & 63)) & 255;
    image.bitmap.data[index + 1] = (y * 5 + ((state >> 6) & 63)) & 255;
    image.bitmap.data[index + 2] = ((x + y) * 3) & 255;
  });
  return image.getBuffer('image/jpeg', { quality: 90 });
}

type DamageReport = {
  id: string;
  version: number;
  reason: string;
  photoCount?: number;
  sentAt?: string;
  mailPending?: boolean;
};

describe('Schadensbericht', () => {
  let signer: TestSigner;
  let t: Invoicing;
  let mediaDir: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    mediaDir = await mkdtemp(join(tmpdir(), 'media-'));
    t = await startInvoicing(signer, { mailSender: SENDER, mediaDir });
  });
  afterEach(async () => {
    await t.close();
    await rm(mediaDir, { recursive: true, force: true });
  });

  async function record(visitId: string, patch: object = {}) {
    const current = (await t.as('technician', 'GET', `/visits/${visitId}/report`)).json() as {
      version: number;
    };
    const response = await t.as('technician', 'PUT', `/visits/${visitId}/report`, {
      side: 'inside',
      symptoms: 'Wasser steht in der Spüle',
      causes: ['Fett'],
      methods: ['Spirale'],
      result: 'resolved',
      version: current.version,
      ...patch,
    });
    expect(response.statusCode).toBe(200);
  }

  /** A visit with billing and report, ready for its invoice. */
  async function reportedVisit(customerId?: string, day?: string) {
    const visit = await t.billedVisit(customerId, day ? { day } : {});
    await record(visit.visitId);
    return visit;
  }

  async function photo(visitId: string, data: Buffer, phase = 'before', at = '09:05') {
    const id = randomUUID();
    const registered = await t.as('technician', 'POST', `/visits/${visitId}/media`, {
      id,
      kind: 'photo',
      phase,
      sha256: checksum(data),
      contentType: 'image/jpeg',
      sizeBytes: data.length,
      capturedAt: `2026-12-14T${at}:00Z`,
      device: 'iPhone17,1 · iOS 26.2',
    });
    expect(registered.statusCode).toBe(201);
    const { sub, preferred_username } = STAFF.technician;
    const token = await signer.sign({ sub, preferred_username });
    const uploaded = await t.app.inject({
      method: 'PUT',
      url: `/media/${id}/content`,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
      payload: data,
    });
    expect(uploaded.statusCode).toBe(200);
    return id;
  }

  const issue = async (visitId: string) => {
    const response = await t.as('accounting', 'POST', `/visits/${visitId}/invoice`);
    expect(response.statusCode).toBe(201);
    return response.json() as { id: string; number: string };
  };
  const versions = async (visitId: string, who: 'dispatcher' | 'management' = 'dispatcher') => {
    const response = await t.as(who, 'GET', `/visits/${visitId}/damage-reports`);
    expect(response.statusCode).toBe(200);
    expectMatchesContract('/visits/{visitId}/damage-reports', 'get', response);
    return (response.json() as { items: DamageReport[] }).items;
  };
  const mails = () =>
    t.database.db
      .selectFrom('outgoing_mail')
      .select(['id', 'kind', 'recipient', 'subject', 'body', 'damage_report_ids', 'visit_id'])
      // Terminbestätigungen spielen hier keine Rolle.
      .where('kind', 'not in', ['visit_planned', 'visit_changed', 'visit_cancelled'])
      .orderBy('created_at')
      .orderBy('kind')
      .execute();
  const pdfOf = async (id: string) => {
    const response = await t.as('accounting', 'GET', `/damage-reports/${id}/pdf`);
    expect(response.statusCode).toBe(200);
    return response;
  };
  const textOf = async (pdf: Buffer) =>
    (await extractText(new Uint8Array(pdf), { mergePages: true })).text.replace(/\s+/g, ' ');

  async function insure(jobId: string, insurer: object = versicherung) {
    const created = await t.as('dispatcher', 'POST', '/insurers', insurer);
    expect(created.statusCode).toBe(201);
    const job = (await t.as('dispatcher', 'GET', `/jobs/${jobId}`)).json() as {
      client: { id: string };
    };
    const claim = await t.as('dispatcher', 'PUT', `/jobs/${jobId}/insurance-claim`, {
      insurerId: (created.json() as { id: string }).id,
      policyNumber: 'P-123',
      claimNumber: 'S-456',
      policyholderId: job.client.id,
    });
    expect(claim.statusCode).toBe(200);
  }

  function fakeTransport() {
    const sent: OutgoingMessage[] = [];
    return {
      sent,
      send: async (message: OutgoingMessage): Promise<SendResult> => {
        sent.push(message);
        return { ok: true };
      },
    };
  }

  it('entsteht mit der Rechnung als Fassung 1 und geht als PDF mit der Rechnungsmail', async () => {
    const { jobId, visitId } = await reportedVisit();
    await photo(visitId, await jpeg(400, 300));
    // Vor der Rechnung gibt es keinen Schadensbericht, auch nicht durch ein Foto.
    expect(await versions(visitId)).toEqual([]);

    const invoice = await issue(visitId);

    const [first] = await versions(visitId);
    expect(first).toMatchObject({
      version: 1,
      reason: 'invoice',
      photoCount: 1,
      mailPending: true,
    });
    const [mail] = await mails();
    expect(mail).toMatchObject({ kind: 'invoice', damage_report_ids: [first?.id] });
    const list = await t.as('dispatcher', 'GET', `/mails?jobId=${jobId}`);
    expectMatchesContract('/mails', 'get', list);
    expect((list.json() as { items: { damageReportIds?: string[] }[] }).items[0]).toMatchObject({
      damageReportIds: [first?.id],
    });

    const history = await t.as('dispatcher', 'GET', `/jobs/${jobId}/history`);
    expectMatchesContract('/jobs/{jobId}/history', 'get', history);
    const actions = (
      history.json() as { items: { action: string; damageReportVersion?: number }[] }
    ).items;
    expect(actions).toContainEqual(
      expect.objectContaining({ action: 'damage_report_created', damageReportVersion: 1 }),
    );
    // Fotos stehen am Einsatz, nicht im Verlauf; früher erschienen sie als „angelegt“.
    expect(actions.filter((entry) => entry.action === 'created')).toHaveLength(1);

    // The worker sends invoice and report as two PDFs.
    const transport = fakeTransport();
    expect(await sendDueMails(t.database.db, transport, quietLog, t.now, { mediaDir })).toBe(1);
    expect(transport.sent[0]?.attachments.map((file) => file.name)).toEqual([
      expect.stringContaining(invoice.number),
      expect.stringMatching(/^Schadensbericht-.+-Fassung-1\.pdf$/),
    ]);
    const [sent] = await versions(visitId);
    expect(sent?.sentAt).toBeDefined();
    expect(sent?.mailPending).toBeUndefined();
  });

  it('gibt es ohne Bericht nicht', async () => {
    const { visitId } = await t.billedVisit();
    await issue(visitId);
    expect(await versions(visitId)).toEqual([]);
    expect((await mails())[0]?.damage_report_ids).toEqual([]);
  });

  it('bekommt nach einer Änderung von Bericht oder Fotos eine neue Fassung, die das Büro sendet', async () => {
    const { visitId } = await reportedVisit();
    const first = await photo(visitId, await jpeg(400, 300));
    await issue(visitId);
    const before = (await mails()).length;

    await record(visitId, { measures: 'Leitung gespült, läuft wieder' });
    await record(visitId, { measures: 'Leitung gespült, läuft wieder' });
    await photo(visitId, await jpeg(400, 300, 2), 'after', '09:50');
    const removed = await t.as('dispatcher', 'POST', `/media/${first}/remove`, {
      reason: 'Falsches Objekt',
    });
    expect(removed.statusCode).toBe(204);

    const items = await versions(visitId);
    expect(items.map((item) => [item.version, item.reason, item.photoCount])).toEqual([
      [4, 'changed', 1],
      [3, 'changed', 2],
      [2, 'changed', 1],
      [1, 'invoice', 1],
    ]);
    // Neue Fassungen gehen nicht von selbst hinaus.
    expect(await mails()).toHaveLength(before);
    const audit = await t.database.db
      .selectFrom('audit_log')
      .select('changes')
      .where('action', '=', 'visit.damage_report_created')
      .execute();
    expect(audit.map((row) => (row.changes as { version: number }).version)).toEqual([1, 2, 3, 4]);
  });

  it('ist ein PDF/A-3b mit eingebetteter Schrift, verkleinerten Fotos und allen Prüfsummen', async () => {
    const { visitId } = await reportedVisit();
    const big = await jpeg(2400, 1800);
    const bigId = await photo(visitId, big);
    const small = await jpeg(300, 200, 3);
    for (let index = 0; index < 16; index += 1) {
      await photo(visitId, small, index < 8 ? 'before' : 'after', `09:${10 + index}`);
    }
    await issue(visitId);
    const [report] = await versions(visitId);
    expect(report?.photoCount).toBe(17);

    const response = await pdfOf(report?.id ?? '');
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['content-disposition']).toMatch(
      /^attachment; filename="Schadensbericht-.+-Fassung-1\.pdf"$/,
    );
    const pdf = response.rawPayload;
    const raw = pdf.toString('latin1');
    expect(raw).toContain('<pdfaid:part>3</pdfaid:part>');
    expect(raw).toContain('/OutputIntents');
    expect(raw).toContain('/FontFile2');
    expect(raw).not.toContain('/Helvetica');
    // 16 Fotos im PDF, das 17. nur im Verzeichnis
    expect(raw.match(/\/Subtype \/Image/g)).toHaveLength(16);
    expect(pdf.length).toBeLessThan(16 * PREVIEW_MAX_BYTES + 300_000);

    const text = await textOf(pdf);
    expect(text).toContain('Schadensbericht');
    expect(text).toContain('Fassung 1');
    expect(text).toContain('Ein weiteres Foto steht nur im Verzeichnis');
    expect(text).toContain(checksum(big));
    expect(text).toContain('1. Vorher, 14.12.2026, 10:05');
    expect(text).toContain('Fett');
    expect(text).toContain('Behoben');

    // Das Original bleibt unverändert, daneben liegt die Vorschau.
    expect(checksum(await readFile(join(mediaDir, bigId)))).toBe(checksum(big));
    expect(await readdir(join(mediaDir, 'previews'))).toContain(`${bigId}.jpg`);
    // Gleiche Fassung, gleicher Inhalt
    expect(await textOf((await pdfOf(report?.id ?? '')).rawPayload)).toBe(text);
  });

  it('zeigt ein markiertes Foto als Original und markierte Fassung; markiert wird bis zum Abschluss', async () => {
    const { visitId } = await reportedVisit();
    const id = await photo(visitId, await jpeg(400, 300));
    const onSite = await t.as('technician', 'POST', `/visits/${visitId}/progress`, {
      step: 'on_site',
      at: '2026-12-14T07:05:00Z',
    });
    expect(onSite.statusCode).toBe(200);
    await signedWorkReport(t.database.db, visitId);
    const completed = await t.as('technician', 'POST', `/visits/${visitId}/progress`, {
      step: 'completed',
      at: '2026-12-14T08:10:00Z',
    });
    expect(completed.statusCode).toBe(200);
    const [first] = await versions(visitId);
    expect(first).toMatchObject({ version: 1, reason: 'invoice' });

    // Vor dem Abschluss offline markiert, erst danach hochgeladen: kommt an, neue Fassung.
    const shapes = [
      {
        kind: 'arrow',
        color: 'red',
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.5, y: 0.55 },
        ],
      },
      { kind: 'text', color: 'yellow', points: [{ x: 0.55, y: 0.1 }], text: 'Fett im Siphon' },
    ];
    const marked = await t.as('technician', 'PUT', `/media/${id}/annotation`, {
      shapes,
      editedAt: '2026-12-14T08:00:00Z',
    });
    expect(marked.statusCode).toBe(200);
    const late = await t.as('technician', 'PUT', `/media/${id}/annotation`, {
      shapes: [],
      editedAt: '2026-12-14T08:30:00Z',
    });
    expect(late.statusCode).toBe(409);
    const [second] = await versions(visitId);
    expect(second).toMatchObject({ version: 2, reason: 'changed', photoCount: 1 });

    const pdf = (await pdfOf(second?.id ?? '')).rawPayload;
    // Original und markierte Fassung zeigen dasselbe eingebettete Bild.
    expect(pdf.toString('latin1').match(/\/Subtype \/Image/g)).toHaveLength(1);
    const text = await textOf(pdf);
    expect(text).toContain('1. Vorher, 14.12.2026, 10:05, techniker, Original');
    expect(text).toContain('1. Vorher, mit Markierungen');
    expect(text).toContain('Fett im Siphon');
  });

  it('lässt ein Foto weg, dessen Original nicht mehr zur Prüfsumme passt', async () => {
    const data = await jpeg(400, 300);
    const load = previewsFrom(mediaDir);
    const id = randomUUID();
    const { storeOriginal } = await import('../src/media/store.js');
    await storeOriginal(mediaDir, id, data);
    expect(await load({ id, sha256: checksum(data) })).toBeInstanceOf(Buffer);
    expect(await load({ id, sha256: '0'.repeat(64) })).toBeUndefined();
    expect(await load({ id: randomUUID(), sha256: checksum(data) })).toBeUndefined();
  });

  it('verkleinert große Fotos unter die Grenze und vergrößert kleine nicht', async () => {
    const preview = await makePreview(await jpeg(3000, 2000));
    expect(preview?.length).toBeLessThanOrEqual(PREVIEW_MAX_BYTES);
    const image = await Jimp.read(preview as Buffer);
    expect(Math.max(image.width, image.height)).toBeLessThanOrEqual(1000);
    const kept = await Jimp.read((await makePreview(await jpeg(300, 200))) as Buffer);
    expect([kept.width, kept.height]).toEqual([300, 200]);
    expect(await makePreview(Buffer.from('kein Bild'))).toBeUndefined();
  });

  it('sendet eine Fassung an den Kunden oder das Schadenpostfach der Versicherung', async () => {
    const { jobId, visitId } = await reportedVisit();
    await issue(visitId);
    const [report] = await versions(visitId);
    const send = (recipient: string, who: 'dispatcher' | 'accounting' = 'dispatcher') =>
      t.as(who, 'POST', `/damage-reports/${report?.id}/mails`, { recipient });

    const notInsured = await send('insurer');
    expect(notInsured.statusCode).toBe(409);
    expect(notInsured.json()).toMatchObject({ detail: 'Der Auftrag ist kein Versicherungsfall.' });

    // Versicherer und Schadennummer stehen im Bericht: eine neue Fassung.
    await insure(jobId);
    const [latest] = await versions(visitId);
    expect(latest).toMatchObject({ version: 2, reason: 'changed' });
    const old = await send('insurer');
    expect(old.statusCode).toBe(201);
    expect((old.json() as { subject: string }).subject).toMatch(/^Schadensbericht zu Auftrag \S+$/);
    const customer = await send('customer', 'accounting');
    expect(customer.statusCode).toBe(201);
    expectMatchesContract('/damage-reports/{damageReportId}/mails', 'post', customer);
    expect(customer.json()).toMatchObject({
      kind: 'damage_report',
      recipient: 'mia@example.test',
      damageReportIds: [report?.id],
    });
    const insurer = await t.as('dispatcher', 'POST', `/damage-reports/${latest?.id}/mails`, {
      recipient: 'insurer',
    });
    expect(insurer.statusCode).toBe(201);
    const mail = insurer.json() as { recipient: string; subject: string; body: string };
    expect(mail.recipient).toBe('schaden@versicherung.example.test');
    expect(mail.subject).toMatch(/^Schadensbericht zu Auftrag .+ – Schadennummer S-456$/);
    expect(mail.body).toContain('Sehr geehrte Damen und Herren');
    expect(mail.body).toContain('(Fassung 2)');
    expect(mail.body).toContain('Polizzennummer P-123');

    expect(
      (
        await t.as('management', 'POST', `/damage-reports/${report?.id}/mails`, {
          recipient: 'customer',
        })
      ).statusCode,
    ).toBe(403);
    expect((await t.as('technician', 'GET', `/damage-reports/${report?.id}/pdf`)).statusCode).toBe(
      403,
    );
    expect((await send('somebody')).statusCode).toBe(400);
    expect(
      (
        await t.as('dispatcher', 'POST', `/damage-reports/${randomUUID()}/mails`, {
          recipient: 'customer',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('geht bei einem Versicherungsfall mit der ersten Rechnung auch an das Schadenpostfach', async () => {
    const { jobId, visitId } = await reportedVisit();
    await insure(jobId);
    const invoice = await issue(visitId);

    const sent = await mails();
    expect(sent.map((mail) => [mail.kind, mail.recipient])).toEqual([
      ['damage_report', 'schaden@versicherung.example.test'],
      ['invoice', 'mia@example.test'],
    ]);
    // Nur der Bericht an die Versicherung, die Rechnung bekommt der Kunde.
    const [report] = await versions(visitId);
    expect(sent[0]?.damage_report_ids).toEqual([report?.id]);
    expect(sent[0]?.subject).toMatch(/^Schadensbericht zu Auftrag \S+ – Schadennummer S-456$/);

    // Storno und neue Rechnung: an die Versicherung geht nichts von selbst.
    const cancelled = await t.as('accounting', 'POST', `/invoices/${invoice.id}/cancel`, {
      reason: 'Falscher Betrag',
    });
    expect(cancelled.statusCode).toBeLessThan(300);
    await issue(visitId);
    const kinds = (await mails()).map((mail) => mail.kind);
    expect(kinds.filter((kind) => kind === 'invoice')).toHaveLength(2);
    expect(kinds.filter((kind) => kind === 'damage_report')).toHaveLength(1);
  });

  it('geht nicht an eine Versicherung ohne Schadenpostfach', async () => {
    const { jobId, visitId } = await reportedVisit();
    await insure(jobId, { ...versicherung, claimsEmail: undefined });
    await issue(visitId);
    expect((await mails()).map((mail) => mail.kind)).toEqual(['invoice']);
  });

  it('hängt an die Sammelrechnung je Einsatz ein PDF und teilt eine zu große Mail', async () => {
    const manager = await t.customer(verwaltung);
    const first = await reportedVisit(manager, '2026-12-14');
    const second = await reportedVisit(manager, '2026-12-15');
    await photo(first.visitId, await jpeg(400, 300));
    t.setNow(new Date('2027-01-04T10:00:00Z'));
    const pending = await t.as('accounting', 'GET', '/collective-invoices/pending?month=2026-12');
    const [group] = (
      pending.json() as {
        groups: {
          legalEntityId: string;
          billToId: string;
          propertyId: string;
          vatStatus: string;
        }[];
      }
    ).groups;
    const created = await t.as('accounting', 'POST', '/collective-invoices', {
      month: '2026-12',
      legalEntityId: group?.legalEntityId,
      billToId: group?.billToId,
      propertyId: group?.propertyId,
      vatStatus: group?.vatStatus,
    });
    expect(created.statusCode).toBe(201);

    const [firstReport] = await versions(first.visitId);
    const [secondReport] = await versions(second.visitId);
    const [mail] = await mails();
    expect(mail).toMatchObject({
      kind: 'collective_invoice',
      damage_report_ids: [firstReport?.id, secondReport?.id],
    });

    // Passt nur die Rechnung mit einem Bericht hinein, geht der zweite in einer eigenen Mail.
    const transport = fakeTransport();
    await sendDueMails(t.database.db, transport, quietLog, t.now, {
      mediaDir,
      maxAttachmentBytes: 1,
    });
    expect(transport.sent.map((message) => message.attachments.length)).toEqual([1, 1, 1]);
    expect(transport.sent.map((message) => message.to)).toEqual([
      'verwaltung@example.test',
      'verwaltung@example.test',
      'verwaltung@example.test',
    ]);
    const after = await mails();
    expect(after.map((row) => [row.kind, row.damage_report_ids])).toEqual([
      ['collective_invoice', []],
      ['damage_report', [expect.any(String)]],
      ['damage_report', [expect.any(String)]],
    ]);
    expect(after.flatMap((row) => row.damage_report_ids).sort()).toEqual(
      [firstReport?.id, secondReport?.id].sort(),
    );
    expect(after[1]?.body).toContain('Sehr geehrte Damen und Herren');
  });
});
