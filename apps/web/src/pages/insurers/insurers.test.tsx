import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Insurer } from '../../insurers';
import type { Job } from '../../jobs';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';

/** Invented data only. */
const insurer: Insurer = {
  id: '5a1e0000-0000-4000-8000-000000000001',
  name: 'Beispiel Versicherung AG',
  phone: '+4315051234',
  claimsEmail: 'schaden@versicherung.example.test',
  reportRequirements: 'Fotos vor und nach der Arbeit',
  version: 2,
  createdAt: '2026-12-13T08:00:00Z',
  updatedAt: '2026-12-13T08:00:00Z',
};
const client = {
  id: '5a1e0000-0000-4000-8000-0000000000c1',
  number: 10001,
  displayName: 'Mia Mieterin',
};
const owner = {
  id: '5a1e0000-0000-4000-8000-0000000000c2',
  number: 10002,
  displayName: 'Otto Eigentümer',
};
const job: Job = {
  id: '5a1e0000-0000-4000-8000-0000000000f1',
  number: 'A-2026-0007',
  status: 'scheduled',
  legalEntity: { id: '5a1e0000-0000-4000-8000-0000000000e1', name: 'Beispiel Kanalservice e.U.' },
  client,
  billTo: client,
  property: {
    id: '5a1e0000-0000-4000-8000-0000000000d1',
    displayName: 'Testgasse 12, 2485 Testdorf',
    address: { street: 'Testgasse 12', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  },
  problemArea: 'kitchen',
  description: 'Abfluss verstopft',
  urgency: 'normal',
  channel: 'phone',
  version: 2,
  createdAt: '2026-12-10T08:00:00Z',
  updatedAt: '2026-12-10T08:00:00Z',
};
const claim = {
  insurer: { id: insurer.id, name: insurer.name },
  policyNumber: 'P-123',
  claimNumber: 'S-456',
  damageDate: '2026-12-10',
  policyholder: owner,
  updatedAt: '2026-12-13T09:00:00Z',
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /insurers': () => json({ items: [insurer] }),
    [`GET /insurers/${insurer.id}`]: () => json(insurer),
    [`GET /jobs/${job.id}`]: () => json(job),
    [`GET /jobs/${job.id}/visits`]: () => json({ items: [] }),
    [`GET /jobs/${job.id}/history`]: () =>
      json({
        items: [
          {
            occurredAt: '2026-12-13T09:00:00Z',
            actor: 'Erika Musterfrau',
            action: 'insurance_claim_set',
            insurerName: insurer.name,
          },
        ],
      }),
    'GET /invoices': () => json({ items: [] }),
    'GET /mails': () => json({ items: [], sendingEnabled: true }),
    'GET /technicians': () => json({ items: [] }),
    'GET /teams': () => json({ items: [] }),
    'GET /customers': () =>
      json({ items: [{ ...owner, type: 'private', billingAddress: { city: 'Wien' } }] }),
    ...routes,
  });
}

describe('Versicherer', () => {
  it('lässt das Büro Versicherer anlegen', async () => {
    const { requests } = api(['dispatcher'], {
      'POST /insurers': () => json({ ...insurer, id: '5a1e0000-0000-4000-8000-000000000009' }, 201),
    });
    renderApp('/');
    await userEvent.click(await screen.findByRole('link', { name: 'Versicherer' }));
    expect(await screen.findByRole('rowheader', { name: insurer.name })).toBeTruthy();
    await userEvent.click(screen.getByRole('link', { name: 'Neuer Versicherer' }));
    const form = await screen.findByRole('form', { name: 'Versicherer' });
    const field = (name: string) => within(form).getByRole('textbox', { name });
    await userEvent.type(field('Name'), 'Andere Versicherung AG');
    await userEvent.type(field('Schadenpostfach'), 'schaden@andere.example.test');
    await userEvent.type(within(form).getByRole('textbox', { name: 'Telefon' }), '01 1234567');
    await userEvent.type(field('Straße und Hausnummer'), 'Ring 1');
    await userEvent.type(field('PLZ'), '1010');
    await userEvent.type(field('Ort'), 'Wien');
    await userEvent.type(field('Anforderungen an den Bericht'), 'Video der Kamerabefahrung');
    await userEvent.click(within(form).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(window.location.pathname).toBe('/versicherer'));
    const post = requests().find((request) => request.method === 'POST');
    expect(await post?.json()).toEqual({
      name: 'Andere Versicherung AG',
      phone: '01 1234567',
      claimsEmail: 'schaden@andere.example.test',
      address: { street: 'Ring 1', postalCode: '1010', city: 'Wien', country: 'AT' },
      reportRequirements: 'Video der Kamerabefahrung',
    });
  });

  it('ändert mit Version und zeigt Fehler am Feld und Konflikte', async () => {
    let attempt = 0;
    const { requests } = api(['accounting'], {
      [`PUT /insurers/${insurer.id}`]: () => {
        attempt += 1;
        return attempt === 1
          ? json(
              {
                type: 'about:blank',
                title: 'Ungültige Anfrage',
                status: 400,
                errors: [
                  {
                    pointer: '/claimsEmail',
                    detail: 'Bitte eine gültige E-Mail-Adresse eingeben.',
                  },
                ],
              },
              400,
            )
          : json(
              {
                type: 'about:blank',
                title: 'Inzwischen geändert',
                status: 409,
                detail:
                  'Der Versicherer wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.',
              },
              409,
            );
      },
    });
    renderApp(`/versicherer/${insurer.id}/bearbeiten`);
    const form = await screen.findByRole('form', { name: 'Versicherer' });
    expect(within(form).getByRole('textbox', { name: 'Telefon' })).toHaveProperty(
      'value',
      '+43 1 5051234',
    );
    await userEvent.click(within(form).getByRole('button', { name: 'Speichern' }));
    expect(
      await within(form).findByText('Bitte eine gültige E-Mail-Adresse eingeben.'),
    ).toBeTruthy();
    expect(
      await requests()
        .find((request) => request.method === 'PUT')
        ?.json(),
    ).toMatchObject({
      name: insurer.name,
      version: 2,
    });
    await userEvent.click(within(form).getByRole('button', { name: 'Speichern' }));
    expect((await within(form).findByRole('alert')).textContent).toContain('inzwischen geändert');
  });

  it('zeigt der Geschäftsführung die Versicherer ohne Bearbeiten', async () => {
    api(['management']);
    renderApp('/versicherer');
    const row = (await screen.findByRole('rowheader', { name: insurer.name })).closest(
      'tr',
    ) as HTMLElement;
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([
      'schaden@versicherung.example.test',
      '+43 1 5051234',
      'Fotos vor und nach der Arbeit',
    ]);
    expect(screen.queryByRole('link', { name: 'Neuer Versicherer' })).toBeNull();
    expect(within(row).queryByRole('link')).toBeNull();
  });
});

describe('Versicherungsfall am Auftrag', () => {
  it('erfasst den Versicherungsfall, vorbelegt mit dem Auftraggeber als Versicherungsnehmer', async () => {
    const { requests } = api(['dispatcher'], {
      [`PUT /jobs/${job.id}/insurance-claim`]: () => json({ ...claim, policyholder: client }),
    });
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Versicherungsfall' });
    expect(within(section).getByText('Kein Versicherungsfall.')).toBeTruthy();
    await userEvent.click(
      within(section).getByRole('button', { name: 'Versicherungsfall erfassen' }),
    );
    const form = within(section).getByRole('form', { name: 'Versicherungsfall' });
    expect(within(form).getByRole('group', { name: 'Versicherungsnehmer' }).textContent).toContain(
      'Mia Mieterin (10001)',
    );
    await userEvent.selectOptions(
      await within(form).findByRole('combobox', { name: 'Versicherer' }),
      insurer.id,
    );
    await userEvent.type(within(form).getByRole('textbox', { name: 'Polizzennummer' }), 'P-123');
    await userEvent.type(within(form).getByRole('textbox', { name: 'Schadennummer' }), 'S-456');
    await userEvent.type(within(form).getByLabelText('Schadendatum'), '2026-12-10');
    await userEvent.click(
      within(form).getByRole('checkbox', { name: /Direktabwicklung gewünscht/ }),
    );
    await userEvent.click(
      within(form).getByRole('button', { name: 'Versicherungsfall speichern' }),
    );
    await waitFor(() => expect(requests().some((request) => request.method === 'PUT')).toBe(true));
    expect(
      await requests()
        .find((request) => request.method === 'PUT')
        ?.json(),
    ).toEqual({
      insurerId: insurer.id,
      policyNumber: 'P-123',
      claimNumber: 'S-456',
      damageDate: '2026-12-10',
      policyholderId: client.id,
      directSettlement: true,
    });
    expect(
      await screen.findByText(`Versicherungsfall bei ${insurer.name} erfasst oder geändert`),
    ).toBeTruthy();
  });

  it('zeigt einen erfassten Versicherungsfall und lässt die Buchhaltung ihn entfernen', async () => {
    const { requests } = api(['accounting'], {
      [`GET /jobs/${job.id}`]: () => json({ ...job, insuranceClaim: claim }),
      [`DELETE /jobs/${job.id}/insurance-claim`]: () => new Response(null, { status: 204 }),
    });
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Versicherungsfall' });
    expect(within(section).getByText('Versicherer').nextElementSibling?.textContent).toBe(
      insurer.name,
    );
    expect(within(section).getByText('Schadendatum').nextElementSibling?.textContent).toBe(
      '10.12.2026',
    );
    expect(within(section).getByRole('link', { name: 'Otto Eigentümer (10002)' })).toBeTruthy();
    await userEvent.click(
      within(section).getByRole('button', { name: 'Versicherungsfall entfernen' }),
    );
    await userEvent.click(within(section).getByRole('button', { name: 'Entfernen bestätigen' }));
    await waitFor(() =>
      expect(requests().some((request) => request.method === 'DELETE')).toBe(true),
    );
  });

  it('lässt die Geschäftsführung nur lesen', async () => {
    api(['management'], { [`GET /jobs/${job.id}`]: () => json({ ...job, insuranceClaim: claim }) });
    renderApp(`/auftraege/${job.id}`);
    const section = await screen.findByRole('region', { name: 'Versicherungsfall' });
    expect(within(section).getByText('P-123')).toBeTruthy();
    expect(within(section).queryByRole('button')).toBeNull();
  });
});

describe('Schadendaten auf der Rechnung', () => {
  it('zeigt den Versicherungsfall vom Tag der Ausstellung', async () => {
    const address = job.property.address;
    const invoiceId = '5a1e0000-0000-4000-8000-0000000005a1';
    fakeApi({
      'GET /me': () => json(me(['accounting'])),
      [`GET /invoices/${invoiceId}`]: () =>
        json({
          id: invoiceId,
          kind: 'invoice',
          status: 'issued',
          number: '2026-0007',
          issueDate: '2026-12-14',
          legalEntityId: job.legalEntity.id,
          seller: { name: 'Beispiel Kanalservice e.U.', address },
          recipient: { name: 'Mia Mieterin', address },
          serviceLocation: { address },
          jobId: job.id,
          jobNumber: job.number,
          visitId: '5a1e0000-0000-4000-8000-000000000101',
          serviceDate: '2026-12-14',
          insurance: {
            insurerName: insurer.name,
            policyNumber: 'P-123',
            claimNumber: 'S-456',
            damageDate: '2026-12-10',
            policyholderName: 'Otto Eigentümer',
          },
          lineItems: [],
          netTotalCents: 31090,
          vatCents: 0,
          grossTotalCents: 31090,
          vat: { status: 'small_business', ratePercent: 0 },
          createdAt: '2026-12-14T10:00:00Z',
        }),
      [`GET /invoices/${invoiceId}/payments`]: () => json({ items: [] }),
      [`GET /invoices/${invoiceId}/dunning-notices`]: () => json({ items: [] }),
      'GET /mails': () => json({ items: [], sendingEnabled: true }),
    });
    renderApp(`/rechnungen/${invoiceId}`);
    expect((await screen.findByText('Versicherungsfall')).nextElementSibling?.textContent).toBe(
      'Beispiel Versicherung AG, Polizzennummer P-123, Schadennummer S-456, Schadendatum 10.12.2026, Versicherungsnehmer Otto Eigentümer',
    );
  });
});
