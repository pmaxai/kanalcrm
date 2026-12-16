import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Job } from '../../jobs';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json, problem } from '../../test/fetch';
import { emptyJob, toInput } from './JobForm';

/** Invented data only. */
const address = { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' };
const mia = {
  id: '7b1e0000-0000-4000-8000-000000000001',
  number: 10001,
  displayName: 'Mia Mieterin',
};
const hv = {
  id: '7b1e0000-0000-4000-8000-000000000002',
  number: 10002,
  displayName: 'Beispiel Hausverwaltung GmbH',
};
const anlage = {
  id: '7b1e0000-0000-4000-8000-0000000000a1',
  displayName: 'Wohnhausanlage Nord',
  address,
};
const job: Job = {
  id: '7b1e0000-0000-4000-8000-0000000000f1',
  number: 'A-2026-0007',
  status: 'open',
  legalEntity: { id: '7b1e0000-0000-4000-8000-0000000000e1', name: 'Beispiel Kanalservice e.U.' },
  client: mia,
  billTo: hv,
  property: anlage,
  unit: { id: '7b1e0000-0000-4000-8000-0000000000b1', displayName: 'Stiege 2, Top 5' },
  siteContact: { name: 'Hausbesorger Huber', phone: '+4369911122233' },
  problemArea: 'kitchen',
  description: 'Küchenabfluss verstopft',
  urgency: 'emergency',
  channel: 'phone',
  purchaseOrderNumber: 'B-77',
  version: 2,
  createdAt: '2026-12-13T19:15:00Z',
  updatedAt: '2026-12-13T19:15:00Z',
};
const summary = {
  id: job.id,
  number: job.number,
  status: job.status,
  urgency: job.urgency,
  problemArea: job.problemArea,
  client: mia,
  property: anlage,
  unit: job.unit,
  createdAt: job.createdAt,
};
const history = {
  items: [
    { occurredAt: '2026-12-13T19:15:00Z', actor: 'Erika Musterfrau', action: 'created' },
    {
      occurredAt: '2026-12-13T19:20:00Z',
      actor: 'Erika Musterfrau',
      action: 'updated',
      fields: ['urgency', 'notes'],
    },
    {
      occurredAt: '2026-12-13T19:30:00Z',
      actor: 'System',
      action: 'status_changed',
      fromStatus: 'open',
      toStatus: 'cancelled',
      reason: 'Doppelt',
    },
    {
      occurredAt: '2026-12-14T07:06:00Z',
      actor: 'Anna Technikerin',
      action: 'visit_progress',
      visitStart: '2026-12-14T07:00:00Z',
      progressStep: 'on_site',
      progressAt: '2026-12-14T07:05:00Z',
    },
    {
      occurredAt: '2026-12-14T08:11:00Z',
      actor: 'Anna Technikerin',
      action: 'invoice_issued',
      invoiceNumber: '2026-0042',
      automatic: true,
    },
    {
      occurredAt: '2026-12-14T08:12:00Z',
      actor: 'Anna Technikerin',
      action: 'invoice_not_issued',
      reason: 'Bankkonto fehlt: Am Rechtsträger ist für heute kein Bankkonto hinterlegt.',
    },
  ],
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /jobs': () => json({ items: [summary] }),
    [`GET /jobs/${job.id}`]: () => json(job),
    'GET /invoices': () => json({ items: [] }),
    'GET /mails': () => json({ items: [], sendingEnabled: true }),
    [`GET /jobs/${job.id}/history`]: () => json(history),
    [`GET /jobs/${job.id}/visits`]: () => json({ items: [] }),
    'GET /legal-entities': () =>
      json({ items: [{ id: job.legalEntity.id, name: job.legalEntity.name, isDefault: true }] }),
    ...routes,
  });
}

const searchParams = (requests: Request[], path: string) =>
  requests
    .map((request) => new URL(request.url))
    .filter((url) => url.pathname === path)
    .map((url) => url.searchParams);

describe('Aufträge', () => {
  it('listet aktive Aufträge mit Dringlichkeit, Problem, Auftraggeber und Objekt', async () => {
    const { requests } = api(['accounting']);
    renderApp('/auftraege');

    const row = within(
      (await screen.findByRole('rowheader', { name: 'A-2026-0007' })).closest('tr') as HTMLElement,
    );
    expect(row.getByText('Notfall')).toBeTruthy();
    expect(row.getByText('Küche')).toBeTruthy();
    expect(row.getByText('Mia Mieterin (10001)')).toBeTruthy();
    expect(row.getByText('Wohnhausanlage Nord, Stiege 2, Top 5')).toBeTruthy();
    expect(searchParams(requests(), '/api/jobs')[0]?.getAll('status')).toEqual([
      'open',
      'scheduled',
      'in_progress',
      'done',
    ]);
    expect(screen.queryByRole('link', { name: 'Neuer Auftrag' })).toBeNull();
  });

  it('zeigt mit „Alle“ auch verrechnete und stornierte Aufträge', async () => {
    const { requests } = api(['dispatcher']);
    renderApp('/auftraege');
    await screen.findByRole('rowheader', { name: 'A-2026-0007' });

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'alle');

    await waitFor(() =>
      expect(searchParams(requests(), '/api/jobs').at(-1)?.getAll('status')).toEqual([]),
    );
    expect(window.location.search).toBe('?status=alle');
  });

  it('zeigt die Auftragskarte mit allen Rollen und dem Verlauf', async () => {
    api(['management']);
    renderApp(`/auftraege/${job.id}`);

    expect(
      await screen.findByRole('heading', { name: 'Auftrag A-2026-0007', level: 1 }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Mia Mieterin (10001)' }).getAttribute('href')).toBe(
      `/kunden/${mia.id}`,
    );
    expect(screen.getByRole('link', { name: 'Beispiel Hausverwaltung GmbH (10002)' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '+43 699 11122233' }).getAttribute('href')).toBe(
      'tel:+4369911122233',
    );
    expect(screen.getByText('B-77')).toBeTruthy();
    expect(await screen.findByText('geändert: Dringlichkeit, Notizen')).toBeTruthy();
    expect(screen.getByText('Status Offen → Storniert (Grund: Doppelt)')).toBeTruthy();
    expect(screen.getByText(/Einsatz am .*14\.12\.2026.*: vor Ort um 08:05/)).toBeTruthy();
    expect(
      screen.getByText('Rechnung 2026-0042 ausgestellt – automatisch beim Abschluss des Einsatzes'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Beim Abschluss keine Rechnung entstanden (Bankkonto fehlt: Am Rechtsträger ist für heute kein Bankkonto hinterlegt.)',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Einplanen' })).toBeNull();
  });

  it('plant für Dispatcher ein und storniert nur mit Grund', async () => {
    const { requests } = api(['dispatcher'], {
      [`POST /jobs/${job.id}/status`]: async (request) => {
        const body = (await request.json()) as { status: string; reason?: string };
        return json({ ...job, status: body.status, cancellationReason: body.reason, version: 3 });
      },
    });
    renderApp(`/auftraege/${job.id}`);

    await userEvent.click(await screen.findByRole('button', { name: 'Einplanen' }));
    expect(await screen.findByText('Geplant')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Stornieren' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Grund der Stornierung' }),
      'Kunde hat abgesagt',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Auftrag stornieren' }));

    expect(await screen.findByText('Storniert: Kunde hat abgesagt')).toBeTruthy();
    const bodies = await Promise.all(
      requests()
        .filter((request) => request.method === 'POST')
        .map((request) => request.json()),
    );
    expect(bodies).toEqual([
      { status: 'scheduled' },
      { status: 'cancelled', reason: 'Kunde hat abgesagt' },
    ]);
  });

  it('erklärt einen abgelehnten Statuswechsel', async () => {
    api(['dispatcher'], {
      [`POST /jobs/${job.id}/status`]: () =>
        json(
          {
            type: 'about:blank',
            title: 'Statuswechsel nicht möglich',
            status: 409,
            detail: 'Von „Verrechnet“ nach „Offen“ ist kein Wechsel möglich.',
          },
          409,
        ),
    });
    renderApp(`/auftraege/${job.id}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Als erledigt markieren' }));
    expect((await screen.findByRole('alert')).textContent).toContain('kein Wechsel möglich');
  });

  it('legt einen Auftrag an, mit Objekt aus der Adresse des Auftraggebers', async () => {
    const { requests } = api(['dispatcher'], {
      'GET /customers': () =>
        json({ items: [{ ...mia, type: 'private', billingAddress: address, phones: [] }] }),
      [`GET /customers/${mia.id}`]: () =>
        json({
          ...mia,
          type: 'private',
          lastName: 'Mieterin',
          billingAddress: address,
          phones: [],
          collectiveInvoice: false,
          purchaseOrderRequired: false,
          contacts: [],
          version: 1,
          createdAt: job.createdAt,
          updatedAt: job.createdAt,
        }),
      'GET /properties': () => json({ items: [] }),
      'POST /properties': () =>
        json(
          {
            id: anlage.id,
            displayName: 'Testgasse 12, 2485 Testdorf',
            address,
            units: [],
            version: 1,
            createdAt: job.createdAt,
            updatedAt: job.createdAt,
          },
          201,
        ),
      [`GET /properties/${anlage.id}`]: () =>
        json({
          id: anlage.id,
          displayName: 'Testgasse 12, 2485 Testdorf',
          address,
          units: [],
          version: 1,
          createdAt: job.createdAt,
          updatedAt: job.createdAt,
        }),
      'POST /jobs': () => json(job, 201),
    });
    renderApp('/auftraege/neu');

    await userEvent.type(await screen.findByRole('searchbox', { name: 'Auftraggeber' }), 'Mia');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Mia Mieterin (10001, Testdorf)' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Neues Objekt an der Adresse des Auftraggebers/ }),
    );
    expect(await screen.findByRole('button', { name: 'Objekt ändern' })).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Problem' }), 'toilet');
    await userEvent.click(screen.getByRole('radio', { name: 'Heute' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Beschreibung' }), 'WC läuft über');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(window.location.pathname).toBe(`/auftraege/${job.id}`));
    const post = requests().find(
      (request) => request.method === 'POST' && request.url.endsWith('/jobs'),
    );
    expect(await post?.json()).toEqual({
      legalEntityId: job.legalEntity.id,
      clientId: mia.id,
      billToId: mia.id,
      propertyId: anlage.id,
      problemArea: 'toilet',
      description: 'WC läuft über',
      urgency: 'today',
      channel: 'phone',
    });
  });

  it('zeigt die Fehler des Servers an den Feldern', async () => {
    api(['dispatcher'], {
      'POST /jobs': () =>
        json(
          {
            type: 'about:blank',
            title: 'Ungültige Anfrage',
            status: 400,
            errors: [
              { pointer: '/clientId', detail: 'Bitte einen Auftraggeber wählen.' },
              {
                pointer: '/purchaseOrderNumber',
                detail: 'Dieser Rechnungsempfänger verlangt eine Bestellnummer.',
              },
            ],
          },
          400,
        ),
    });
    renderApp('/auftraege/neu');
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));

    expect(await screen.findByText('Bitte einen Auftraggeber wählen.')).toBeTruthy();
    expect(screen.getByText('Dieser Rechnungsempfänger verlangt eine Bestellnummer.')).toBeTruthy();
  });

  it('bietet verrechnete Aufträge nicht zum Bearbeiten an', async () => {
    api(['dispatcher'], { [`GET /jobs/${job.id}`]: () => json({ ...job, status: 'invoiced' }) });
    renderApp(`/auftraege/${job.id}`);
    await screen.findByRole('heading', { name: 'Auftrag A-2026-0007', level: 1 });
    expect(screen.queryByRole('link', { name: 'Bearbeiten' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stornieren' })).toBeNull();
  });

  it('meldet einen unbekannten Auftrag', async () => {
    api(['dispatcher'], { [`GET /jobs/${job.id}`]: () => problem(404, 'Nicht gefunden') });
    renderApp(`/auftraege/${job.id}`);
    expect(
      await screen.findByRole('heading', { name: 'Diesen Auftrag gibt es nicht' }),
    ).toBeTruthy();
  });

  it('schickt einen abweichenden Rechnungsempfänger und den Ansprechpartner vor Ort', () => {
    expect(
      toInput({
        ...emptyJob(),
        client: mia,
        billToIsClient: false,
        billTo: hv,
        property: anlage,
        siteContactName: ' Huber ',
        siteContactPhone: '',
        siteContactEmail: ' huber@example.test ',
        problemArea: 'garden',
        description: 'Regenwasser',
      }),
    ).toMatchObject({
      clientId: mia.id,
      billToId: hv.id,
      siteContact: { name: 'Huber', email: 'huber@example.test' },
    });
    expect(
      toInput({ ...emptyJob(), siteContactName: 'Huber', siteContactEmail: ' ' }).siteContact,
    ).toEqual({ name: 'Huber' });
  });

  it('zeigt die E-Mail vor Ort und alle E-Mails des Auftrags', async () => {
    const mail = {
      id: '7b1e0000-0000-4000-8000-000000000401',
      kind: 'visit_planned',
      status: 'queued',
      recipient: 'huber@example.test',
      subject: 'Terminbestätigung',
      body: 'Text',
      jobId: job.id,
      visitId: '7b1e0000-0000-4000-8000-000000000101',
      attempts: 0,
      createdAt: '2026-12-14T10:00:00Z',
    };
    const { requests } = api(['dispatcher'], {
      [`GET /jobs/${job.id}`]: () =>
        json({ ...job, siteContact: { ...job.siteContact, email: 'huber@example.test' } }),
      'GET /mails': () =>
        json({
          items: [
            mail,
            { ...mail, id: '7b1e0000-0000-4000-8000-000000000402', status: 'superseded' },
            {
              ...mail,
              id: '7b1e0000-0000-4000-8000-000000000403',
              kind: 'visit_cancelled',
              status: 'expired',
              recipient: 'mia@example.test',
            },
          ],
          sendingEnabled: true,
        }),
      [`GET /jobs/${job.id}/history`]: () =>
        json({
          items: [
            {
              occurredAt: '2026-12-14T10:00:00Z',
              actor: 'Erika Musterfrau',
              action: 'mail_queued',
              mailKind: 'visit_planned',
              recipient: 'huber@example.test',
            },
          ],
        }),
    });
    renderApp(`/auftraege/${job.id}`);
    expect(
      (await screen.findByRole('link', { name: 'huber@example.test' })).getAttribute('href'),
    ).toBe('mailto:huber@example.test');
    const section = await screen.findByRole('region', { name: 'E-Mails' });
    const items = await within(section).findAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Wartet auf Versand Terminbestätigung an huber@example.test',
      'Ersetzt Terminbestätigung an huber@example.test – durch eine neuere E-Mail, nicht gesendet',
      'Nicht gesendet Terminabsage an mia@example.test – der Termin hatte schon begonnen',
    ]);
    expect(
      await screen.findByText(/Terminbestätigung per E-Mail an huber@example\.test/),
    ).toBeTruthy();
    expect(requests().some((request) => request.url.endsWith(`/mails?jobId=${job.id}`))).toBe(true);
  });

  it('sagt auf der Auftragskarte, wenn der Mailversand nicht eingerichtet ist', async () => {
    api(['accounting'], { 'GET /mails': () => json({ items: [], sendingEnabled: false }) });
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'E-Mails' });
    expect(
      await within(section).findByText('Der Mailversand ist noch nicht eingerichtet.'),
    ).toBeTruthy();
  });
});
