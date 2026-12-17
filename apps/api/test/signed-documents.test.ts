import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { OutgoingMessage, SendResult } from '../src/mail/graph.js';
import { sendDueMails, type WorkerLog } from '../src/mail/worker.js';
import { STAFF } from './helpers/people.js';
import { expectMatchesContract } from './helpers/contract.js';
import { startInvoicing, type Invoicing } from './helpers/invoicing.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented data only. */
const SENDER = 'buero@example.test';
const quietLog: WorkerLog = { info: () => {}, warn: () => {}, error: () => {} };
const checksum = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const pdf = (text = 'Arbeitsbericht') => Buffer.from(`%PDF-1.7\n% ${text}\n%%EOF\n`);

type SignedDocument = {
  id: string;
  version: number;
  uploaded: boolean;
  replaced?: boolean;
  signatures: { customer?: { name: string }; customerAbsentReason?: string };
};

describe('Unterschriebener Arbeitsbericht', () => {
  let signer: TestSigner;
  let t: Invoicing;
  let mediaDir: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    mediaDir = await mkdtemp(join(tmpdir(), 'documents-'));
    t = await startInvoicing(signer, { mailSender: SENDER, mediaDir });
  });
  afterEach(async () => {
    await t.close();
    await rm(mediaDir, { recursive: true, force: true });
  });

  const signatures = {
    technician: { name: 'Anna Technikerin', signedAt: '2026-12-14T08:05:00Z' },
    customer: { name: 'MIA MIETERIN', signedAt: '2026-12-14T08:04:00Z' },
  };
  const input = (data: Buffer, patch: object = {}) => ({
    id: randomUUID(),
    kind: 'work_report',
    sha256: checksum(data),
    sizeBytes: data.length,
    createdAt: '2026-12-14T08:05:00Z',
    signatures,
    grossTotalCents: 22_800,
    ...patch,
  });
  const register = (
    visitId: string,
    body: object,
    who: 'technician' | 'dispatcher' = 'technician',
  ) => t.as(who, 'POST', `/visits/${visitId}/documents`, body);
  async function upload(id: string, data: Buffer) {
    const { sub, preferred_username } = STAFF.technician;
    const token = await signer.sign({ sub, preferred_username });
    return t.app.inject({
      method: 'PUT',
      url: `/documents/${id}/content`,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/pdf' },
      payload: data,
    });
  }
  async function sign(visitId: string, data = pdf(), patch: object = {}) {
    const body = input(data, patch);
    expect((await register(visitId, body)).statusCode).toBe(201);
    expect((await upload(body.id, data)).statusCode).toBe(200);
    return body.id;
  }
  async function reported(visitId: string) {
    const report = await t.as('technician', 'PUT', `/visits/${visitId}/report`, {
      side: 'inside',
      causes: ['Fett'],
      methods: ['Spirale'],
      result: 'resolved',
      version: 1,
    });
    expect(report.statusCode).toBe(200);
    const arrived = await t.as('technician', 'POST', `/visits/${visitId}/progress`, {
      step: 'on_site',
      at: '2026-12-14T07:05:00Z',
    });
    expect(arrived.statusCode).toBe(200);
  }
  const complete = (visitId: string, at = '2026-12-14T08:10:00Z') =>
    t.as('technician', 'POST', `/visits/${visitId}/progress`, { step: 'completed', at });
  const documents = async (visitId: string) => {
    const response = await t.as('dispatcher', 'GET', `/visits/${visitId}/documents`);
    expect(response.statusCode).toBe(200);
    expectMatchesContract('/visits/{visitId}/documents', 'get', response);
    return (response.json() as { items: SignedDocument[] }).items;
  };

  it('legt das PDF vom iPhone unverändert ab, mit Unterschriften, Audit und Verlauf', async () => {
    const { jobId, visitId } = await t.billedVisit();
    const data = pdf();
    const body = input(data);

    const registered = await register(visitId, body);
    expect(registered.statusCode).toBe(201);
    expectMatchesContract('/visits/{visitId}/documents', 'post', registered);
    expect(registered.json()).toMatchObject({
      id: body.id,
      version: 1,
      uploaded: false,
      signatures: {
        technician: { name: 'Anna Technikerin', signedAt: '2026-12-14T08:05:00.000Z' },
        customer: { name: 'MIA MIETERIN', signedAt: '2026-12-14T08:04:00.000Z' },
      },
      grossTotalCents: 22_800,
    });
    // Nach einem Funkloch noch einmal: nichts ändert sich; andere Angaben unter derselben Kennung nicht.
    expect((await register(visitId, body)).statusCode).toBe(200);
    expect((await register(visitId, { ...body, sizeBytes: 99 })).statusCode).toBe(409);

    expect((await upload(body.id, pdf('anders'))).statusCode).toBe(422);
    const uploaded = await upload(body.id, data);
    expect(uploaded.statusCode).toBe(200);
    expectMatchesContract('/documents/{documentId}/content', 'put', uploaded);
    expect(uploaded.json()).toMatchObject({ uploaded: true });
    expect((await upload(body.id, data)).statusCode).toBe(200);
    expect(await readFile(join(mediaDir, 'documents', body.id))).toEqual(data);

    const content = await t.as('accounting', 'GET', `/documents/${body.id}/content`);
    expect(content.statusCode).toBe(200);
    expect(content.headers['content-type']).toBe('application/pdf');
    expect(content.rawPayload).toEqual(data);
    expect((await documents(visitId)).map((item) => [item.version, item.uploaded])).toEqual([
      [1, true],
    ]);

    const audit = await t.database.db
      .selectFrom('audit_log')
      .select(['action', 'changes'])
      .where('action', 'in', ['visit.work_report_signed', 'document.uploaded'])
      .orderBy('id')
      .execute();
    expect(audit.map((row) => row.action)).toEqual([
      'visit.work_report_signed',
      'document.uploaded',
    ]);
    expect(audit[0]?.changes).toMatchObject({ documentId: body.id, sha256: checksum(data) });

    const history = await t.as('dispatcher', 'GET', `/jobs/${jobId}/history`);
    expectMatchesContract('/jobs/{jobId}/history', 'get', history);
    expect((history.json() as { items: unknown[] }).items).toContainEqual(
      expect.objectContaining({
        action: 'work_report_signed',
        documentVersion: 1,
        customerSigned: true,
        visitStart: '2026-12-14T07:00:00.000Z',
      }),
    );
  });

  it('nimmt ohne Unterschrift des Kunden nur einen Grund an', async () => {
    const { jobId, visitId } = await t.billedVisit();
    const data = pdf();
    const both = input(data, {
      signatures: { ...signatures, customerAbsentReason: 'Kunde nicht anwesend' },
    });
    expect((await register(visitId, both)).statusCode).toBe(400);
    const neither = input(data, { signatures: { technician: signatures.technician } });
    expect((await register(visitId, neither)).statusCode).toBe(400);
    const future = input(data, { createdAt: '2026-12-14T12:00:00Z' });
    expect((await register(visitId, future)).statusCode).toBe(400);

    await sign(visitId, data, {
      signatures: {
        technician: signatures.technician,
        customerAbsentReason: 'Kunde nicht anwesend',
      },
    });
    const history = await t.as('dispatcher', 'GET', `/jobs/${jobId}/history`);
    expect((history.json() as { items: unknown[] }).items).toContainEqual(
      expect.objectContaining({
        action: 'work_report_signed',
        customerSigned: false,
        reason: 'Kunde nicht anwesend',
      }),
    );
  });

  it('unterschreibt nur die Besetzung; das Büro sieht und lädt', async () => {
    const { visitId } = await t.billedVisit();
    const data = pdf();
    expect((await register(visitId, input(data), 'dispatcher')).statusCode).toBe(403);
    expect((await t.as('technician', 'GET', `/visits/${visitId}/documents`)).statusCode).toBe(403);
    expect((await t.as('dispatcher', 'GET', `/documents/${randomUUID()}/content`)).statusCode).toBe(
      404,
    );
    // Angemeldet, aber noch nicht hochgeladen: kein PDF.
    const body = input(data);
    await register(visitId, body);
    expect((await t.as('dispatcher', 'GET', `/documents/${body.id}/content`)).statusCode).toBe(404);
  });

  it('schließt nur mit hochgeladenem Arbeitsbericht ab; eine Korrektur ist eine neue Fassung', async () => {
    const { visitId } = await t.billedVisit();
    await reported(visitId);

    const missing = await complete(visitId);
    expect(missing.statusCode).toBe(409);
    expect(missing.json()).toMatchObject({ title: 'Arbeitsbericht fehlt' });
    const body = input(pdf());
    await register(visitId, body);
    expect((await complete(visitId)).statusCode).toBe(409);

    await upload(body.id, pdf());
    // Korrektur vor dem Abschluss: neue Fassung, die alte bleibt sichtbar.
    await sign(visitId, pdf('korrigiert'), { createdAt: '2026-12-14T08:07:00Z' });
    expect((await complete(visitId)).statusCode).toBe(200);
    const items = await documents(visitId);
    expect(items.map((item) => [item.version, item.replaced ?? false])).toEqual([
      [2, false],
      [1, true],
    ]);

    // Nach dem Abschluss: was vorher offline unterschrieben wurde, kommt noch an; späteres nicht.
    const offline = input(pdf('offline'), { createdAt: '2026-12-14T08:09:00Z' });
    expect((await register(visitId, offline)).statusCode).toBe(201);
    const late = await register(visitId, input(pdf('spät'), { createdAt: '2026-12-14T08:20:00Z' }));
    expect(late.statusCode).toBe(409);
    expect(late.json()).toMatchObject({ title: 'Einsatz abgeschlossen' });
  });

  it('geht mit der Rechnungsmail als PDF hinaus, unverändert', async () => {
    const { visitId } = await t.billedVisit();
    await reported(visitId);
    const data = pdf();
    const id = await sign(visitId, data);
    expect((await complete(visitId)).statusCode).toBe(200);

    const [mail] = await t.database.db
      .selectFrom('outgoing_mail')
      .select(['kind', 'document_ids'])
      .where('kind', '=', 'invoice')
      .execute();
    expect(mail).toEqual({ kind: 'invoice', document_ids: [id] });
    const list = await t.as('dispatcher', 'GET', `/mails?visitId=${visitId}`);
    expectMatchesContract('/mails', 'get', list);

    const sent: OutgoingMessage[] = [];
    const transport = {
      send: async (message: OutgoingMessage): Promise<SendResult> => {
        sent.push(message);
        return { ok: true };
      },
    };
    expect(await sendDueMails(t.database.db, transport, quietLog, t.now, { mediaDir })).toBe(1);
    const attachment = sent[0]?.attachments.find((file) => file.name.startsWith('Arbeitsbericht'));
    expect(attachment?.name).toMatch(/^Arbeitsbericht-.+-14\.12\.2026\.pdf$/);
    expect(attachment?.content).toEqual(data);
  });

  it('schickt keinen Arbeitsbericht, dessen Datei nicht mehr zur Prüfsumme passt', async () => {
    const { visitId } = await t.billedVisit();
    await reported(visitId);
    const id = await sign(visitId);
    await complete(visitId);
    // Simulates a damaged volume; the original file is read-only on purpose.
    await rm(join(mediaDir, 'documents', id), { force: true });
    await writeFile(join(mediaDir, 'documents', id), pdf('verändert'));

    const sent: OutgoingMessage[] = [];
    const transport = {
      send: async (message: OutgoingMessage): Promise<SendResult> => {
        sent.push(message);
        return { ok: true };
      },
    };
    await sendDueMails(t.database.db, transport, quietLog, t.now, { mediaDir });
    expect(sent).toEqual([]);
  });
});
