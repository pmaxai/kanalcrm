import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, me, renderApp } from '../test/app';
import { json } from '../test/fetch';
import type { LegalText } from '../visits';

/** Invented texts; the real ones come from the lawyer. */
const released: LegalText = {
  kind: 'order',
  version: 1,
  title: 'Auftrag mit Preisinfo',
  body: 'Ich beauftrage die Arbeiten.\n\nBeispieltext.',
  confirmations: ['Ich wünsche den sofortigen Beginn der Arbeiten.'],
  createdAt: '2026-12-17T09:00:00Z',
  createdBy: 'Admin',
  releasedAt: '2026-12-17T10:00:00Z',
  releasedBy: 'Admin',
  current: true,
};
const draft: LegalText = {
  ...released,
  version: 2,
  body: 'Geänderter Beispieltext.',
  createdAt: '2026-12-17T11:00:00Z',
  releasedAt: undefined,
  releasedBy: undefined,
  current: undefined,
};

function api(routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(['admin'])),
    'GET /legal-texts': () => json({ items: [draft, released] }),
    ...routes,
  });
}

describe('Rechtstexte im Admin-Portal', () => {
  it('zeigt die Fassungen und gibt einen Entwurf frei', async () => {
    const { requests } = api({
      'POST /legal-texts/order/2/release': () =>
        json({ ...draft, releasedAt: '2026-12-17T12:00:00Z', releasedBy: 'Admin', current: true }),
    });
    renderApp('/admin/rechtstexte');

    const order = await screen.findByRole('region', { name: 'Auftrag mit Preisinfo' });
    // Die Fassungen, ohne die Bestätigungen im aufklappbaren Text.
    const items = Array.from(order.querySelectorAll('ul.damage-reports > li'));
    expect(items[0]?.textContent).toContain('Fassung 2 vom 17.12.2026, 12:00 von Admin · Entwurf');
    expect(items[1]?.textContent).toContain(
      'Fassung 1 vom 17.12.2026, 10:00 von Admin · freigegeben am 17.12.2026, 11:00 von Admin · gilt',
    );
    expect(
      within(screen.getByRole('region', { name: 'Abtretungserklärung' })).getByText(
        'Noch keine Fassung.',
      ),
    ).toBeTruthy();

    await userEvent.click(within(order).getByRole('button', { name: 'Fassung 2 freigeben' }));
    await waitFor(() =>
      expect(
        requests().some((request) => request.url.endsWith('/legal-texts/order/2/release')),
      ).toBe(true),
    );
  });

  it('speichert eine neue Fassung mit einer Bestätigung je Zeile', async () => {
    const { requests } = api({
      'POST /legal-texts/assignment': () =>
        json({ ...released, kind: 'assignment', title: 'Abtretung', current: undefined }, 201),
    });
    renderApp('/admin/rechtstexte');

    const assignment = await screen.findByRole('region', { name: 'Abtretungserklärung' });
    await userEvent.type(
      within(assignment).getByRole('textbox', { name: /^Text/ }),
      'Beispieltext.',
    );
    await userEvent.type(
      within(assignment).getByRole('textbox', { name: /Bestätigungen zum Ankreuzen/ }),
      'Erste Bestätigung{enter}{enter}  Zweite Bestätigung  ',
    );
    await userEvent.click(
      within(assignment).getByRole('button', { name: 'Als neue Fassung speichern' }),
    );

    await waitFor(() => expect(requests().some((request) => request.method === 'POST')).toBe(true));
    expect(
      await requests()
        .find((request) => request.method === 'POST')
        ?.json(),
    ).toEqual({
      title: 'Abtretungserklärung',
      body: 'Beispieltext.',
      confirmations: ['Erste Bestätigung', 'Zweite Bestätigung'],
    });
    expect(
      await within(assignment).findByText('Fassung 1 gespeichert, noch nicht freigegeben.'),
    ).toBeTruthy();
  });
});
