import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectMatchesContract } from './helpers/contract.js';
import { startInvoicing, type Invoicing } from './helpers/invoicing.js';
import { STAFF } from './helpers/people.js';
import { createTestSigner, type TestSigner } from './helpers/tokens.js';

/** Invented texts; the real ones come from the lawyer. */
const orderText = {
  title: 'Auftrag mit Preisinfo',
  body: 'Ich beauftrage die Arbeiten zu den angeführten Preisen.\n\nBeispieltext.',
  confirmations: ['Ich wünsche den sofortigen Beginn der Arbeiten.'],
};
const assignmentText = {
  title: 'Abtretungserklärung',
  body: 'Ich trete meinen Anspruch gegen die Versicherung ab. Beispieltext.',
  confirmations: [],
};
const checksum = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const pdf = (text: string) => Buffer.from(`%PDF-1.7\n% ${text}\n%%EOF\n`);

type MyVisit = { id: string; requiredDocuments?: string[] };

describe('Texte für Auftrag und Abtretung', () => {
  let signer: TestSigner;
  let t: Invoicing;
  let mediaDir: string;

  beforeAll(async () => {
    signer = await createTestSigner();
  });
  beforeEach(async () => {
    mediaDir = await mkdtemp(join(tmpdir(), 'legal-'));
    t = await startInvoicing(signer, { mailSender: 'buero@example.test', mediaDir });
  });
  afterEach(async () => {
    await t.close();
    await rm(mediaDir, { recursive: true, force: true });
  });

  async function create(kind: string, body: object = orderText) {
    const response = await t.as('admin', 'POST', `/legal-texts/${kind}`, body);
    expect(response.statusCode).toBe(201);
    return response.json() as { version: number };
  }
  async function release(kind: string, version: number) {
    const response = await t.as('admin', 'POST', `/legal-texts/${kind}/${version}/release`);
    expect(response.statusCode).toBe(200);
  }
  const myVisits = async () => {
    const response = await t.as(
      'technician',
      'GET',
      '/my-visits?from=2026-12-14T00:00:00Z&to=2026-12-16T00:00:00Z',
    );
    expect(response.statusCode).toBe(200);
    expectMatchesContract('/my-visits', 'get', response);
    return response.json() as { items: MyVisit[]; legalTexts?: unknown[] };
  };
  const signatures = {
    technician: { name: 'ANNA TECHNIKERIN', signedAt: '2026-12-14T07:06:00Z' },
    customer: { name: 'MIA MIETERIN', signedAt: '2026-12-14T07:06:00Z' },
  };
  async function sign(visitId: string, kind: string, patch: object = {}) {
    const data = pdf(`${kind}-${randomUUID()}`);
    const body = {
      id: randomUUID(),
      kind,
      sha256: checksum(data),
      sizeBytes: data.length,
      createdAt: '2026-12-14T07:06:00Z',
      signatures,
      ...(kind === 'work_report'
        ? {}
        : { legalTextVersion: 1, confirmations: orderText.confirmations }),
      ...patch,
    };
    const registered = await t.as('technician', 'POST', `/visits/${visitId}/documents`, body);
    if (registered.statusCode !== 201) return registered;
    const { sub, preferred_username } = STAFF.technician;
    const token = await signer.sign({ sub, preferred_username });
    const uploaded = await t.app.inject({
      method: 'PUT',
      url: `/documents/${body.id}/content`,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/pdf' },
      payload: data,
    });
    expect(uploaded.statusCode).toBe(200);
    return registered;
  }
  async function onSite(visitId: string, at = '2026-12-14T07:05:00Z') {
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
      at,
    });
    expect(arrived.statusCode).toBe(200);
  }
  const complete = (visitId: string) =>
    t.as('technician', 'POST', `/visits/${visitId}/progress`, {
      step: 'completed',
      at: '2026-12-14T08:10:00Z',
    });

  it('pflegt der Admin in Fassungen und gibt sie frei', async () => {
    expect((await t.as('dispatcher', 'GET', '/legal-texts')).statusCode).toBe(403);
    expect((await t.as('dispatcher', 'POST', '/legal-texts/order', orderText)).statusCode).toBe(
      403,
    );
    const tooMany = { ...orderText, confirmations: Array.from({ length: 11 }, () => 'x') };
    expect((await t.as('admin', 'POST', '/legal-texts/order', tooMany)).statusCode).toBe(400);
    expect((await t.as('admin', 'POST', '/legal-texts/agb', orderText)).statusCode).toBe(400);

    const first = await t.as('admin', 'POST', '/legal-texts/order', orderText);
    expect(first.statusCode).toBe(201);
    expectMatchesContract('/legal-texts/{kind}', 'post', first);
    expect(first.json()).toMatchObject({ kind: 'order', version: 1, ...orderText });
    await create('order', { ...orderText, body: 'Geänderter Beispieltext.' });

    const released = await t.as('admin', 'POST', '/legal-texts/order/1/release');
    expect(released.statusCode).toBe(200);
    expectMatchesContract('/legal-texts/{kind}/{version}/release', 'post', released);
    expect(released.json()).toMatchObject({ version: 1, current: true, releasedBy: 'admin' });
    expect((await t.as('admin', 'POST', '/legal-texts/order/1/release')).statusCode).toBe(409);
    expect((await t.as('admin', 'POST', '/legal-texts/order/9/release')).statusCode).toBe(404);

    const list = await t.as('admin', 'GET', '/legal-texts');
    expectMatchesContract('/legal-texts', 'get', list);
    const items = (
      list.json() as { items: { version: number; current?: boolean; releasedAt?: string }[] }
    ).items;
    // Frühere Fassungen bleiben; die neueste freigegebene gilt.
    expect(
      items.map((item) => [item.version, item.current ?? false, item.releasedAt !== undefined]),
    ).toEqual([
      [2, false, false],
      [1, true, true],
    ]);
    const audit = await t.database.db
      .selectFrom('audit_log')
      .select('action')
      .where('entity_type', '=', 'legal_text')
      .orderBy('id')
      .execute();
    expect(audit.map((row) => row.action)).toEqual([
      'legal_text.created',
      'legal_text.created',
      'legal_text.released',
    ]);
  });

  it('kommt erst nach der Freigabe in die App, die Abtretung nur bei Direktabwicklung', async () => {
    const { jobId, visitId } = await t.billedVisit();
    let mine = await myVisits();
    expect(mine.legalTexts).toEqual([]);
    expect(mine.items.find((item) => item.id === visitId)?.requiredDocuments).toEqual([
      'work_report',
    ]);

    await create('order');
    await create('assignment', assignmentText);
    expect((await myVisits()).legalTexts).toEqual([]);
    await release('order', 1);
    await release('assignment', 1);
    mine = await myVisits();
    expect(mine.legalTexts).toEqual([
      { kind: 'order', version: 1, ...orderText },
      { kind: 'assignment', version: 1, ...assignmentText },
    ]);
    expect(mine.items.find((item) => item.id === visitId)?.requiredDocuments).toEqual([
      'work_report',
      'order',
    ]);

    const insurer = await t.as('dispatcher', 'POST', '/insurers', {
      name: 'Beispiel Versicherung AG',
    });
    const job = (await t.as('dispatcher', 'GET', `/jobs/${jobId}`)).json() as {
      client: { id: string };
    };
    const claim = await t.as('dispatcher', 'PUT', `/jobs/${jobId}/insurance-claim`, {
      insurerId: (insurer.json() as { id: string }).id,
      policyholderId: job.client.id,
      directSettlement: true,
    });
    expect(claim.statusCode).toBe(200);
    expectMatchesContract('/jobs/{jobId}/insurance-claim', 'put', claim);
    expect(claim.json()).toMatchObject({ directSettlement: true });
    expect((await myVisits()).items.find((item) => item.id === visitId)?.requiredDocuments).toEqual(
      ['work_report', 'order', 'assignment'],
    );
  });

  it('verlangt den Auftrag zum Abschluss, wenn der Text vor der Ankunft freigegeben war', async () => {
    await create('order');
    const before = await t.billedVisit();
    await onSite(before.visitId, '2026-12-14T07:05:00Z');
    // Freigabe nach der Ankunft am ersten Einsatz, vor der am zweiten.
    t.setNow(new Date('2026-12-14T07:30:00Z'));
    await release('order', 1);
    t.setNow(new Date('2026-12-14T10:00:00Z'));
    const after = await t.billedVisit(undefined, { day: '2026-12-14' });
    await onSite(after.visitId, '2026-12-14T07:45:00Z');

    await sign(before.visitId, 'work_report');
    expect((await complete(before.visitId)).statusCode).toBe(200);

    await sign(after.visitId, 'work_report');
    const missing = await complete(after.visitId);
    expect(missing.statusCode).toBe(409);
    expect(missing.json()).toMatchObject({ title: 'Auftrag fehlt' });
    await sign(after.visitId, 'order');
    expect((await complete(after.visitId)).statusCode).toBe(200);
  });

  it('nimmt nur freigegebene Texte mit genau ihren Bestätigungen an', async () => {
    const { jobId, visitId } = await t.billedVisit();
    await create('order');
    expect((await sign(visitId, 'order')).statusCode).toBe(409);
    await release('order', 1);

    expect((await sign(visitId, 'order', { confirmations: [] })).statusCode).toBe(400);
    expect((await sign(visitId, 'work_report', { legalTextVersion: 1 })).statusCode).toBe(400);
    expect((await sign(visitId, 'order', { legalTextVersion: undefined })).statusCode).toBe(400);
    // Ohne Kunde nur mit Grund, dann ohne Bestätigungen.
    const absent = {
      signatures: {
        technician: signatures.technician,
        customerAbsentReason: 'Kunde nicht anwesend',
      },
    };
    expect((await sign(visitId, 'order', absent)).statusCode).toBe(400);
    expect((await sign(visitId, 'order', { ...absent, confirmations: [] })).statusCode).toBe(201);
    const signed = await sign(visitId, 'order');
    expect(signed.statusCode).toBe(201);
    expectMatchesContract('/visits/{visitId}/documents', 'post', signed);
    expect(signed.json()).toMatchObject({
      kind: 'order',
      version: 2,
      legalTextVersion: 1,
      confirmations: orderText.confirmations,
    });

    const history = await t.as('dispatcher', 'GET', `/jobs/${jobId}/history`);
    expectMatchesContract('/jobs/{jobId}/history', 'get', history);
    const entries = (history.json() as { items: { action: string; customerSigned?: boolean }[] })
      .items;
    expect(
      entries.filter((entry) => entry.action === 'order_signed').map((e) => e.customerSigned),
    ).toEqual([false, true]);
  });

  it('schickt Auftrag und Arbeitsbericht mit der Rechnungsmail', async () => {
    await create('order');
    await release('order', 1);
    const { visitId } = await t.billedVisit();
    await onSite(visitId, '2026-12-14T07:05:00Z');
    const order = (await sign(visitId, 'order')).json() as { id: string };
    const report = (await sign(visitId, 'work_report')).json() as { id: string };
    expect((await complete(visitId)).statusCode).toBe(200);

    const [mail] = await t.database.db
      .selectFrom('outgoing_mail')
      .select('document_ids')
      .where('kind', '=', 'invoice')
      .execute();
    expect(mail?.document_ids).toEqual([order.id, report.id]);
  });
});
