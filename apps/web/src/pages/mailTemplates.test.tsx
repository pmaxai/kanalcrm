import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Role } from '../roles';
import { fakeApi, me, renderApp } from '../test/app';
import { json } from '../test/fetch';

const placeholders = [
  { name: 'anrede', description: 'Anrede' },
  { name: 'rechnungsnummer', description: 'Rechnungsnummer, z. B. 2026-0001' },
];
const invoice = {
  kind: 'invoice',
  subject: 'Rechnung {rechnungsnummer}',
  body: '{anrede},\n\nanbei Rechnung {rechnungsnummer}.',
  custom: false,
  placeholders,
};
const visit = {
  kind: 'visit_planned',
  subject: 'Terminbestätigung für {datum}',
  body: '{anrede},\n\nwir kommen {termin}.',
  custom: true,
  placeholders: [{ name: 'termin', description: 'Termin' }],
  updatedAt: '2026-12-14T09:00:00Z',
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /mail-templates': () =>
      json({ items: [invoice, visit], sendingEnabled: true, sender: 'buero@example.test' }),
    ...routes,
  });
}

describe('E-Mail-Vorlagen', () => {
  it('ändert Betreff und Text einer Vorlage im Admin-Portal', async () => {
    let stored = invoice;
    const { requests } = api(['admin'], {
      'GET /mail-templates': () =>
        json({ items: [stored, visit], sendingEnabled: true, sender: 'buero@example.test' }),
      'PUT /mail-templates/invoice': async (request) => {
        stored = {
          ...invoice,
          ...((await request.json()) as object),
          custom: true,
          updatedAt: '2026-12-14T10:00:00Z',
        } as typeof invoice;
        return json(stored);
      },
    });
    renderApp('/');
    await userEvent.click(await screen.findByRole('link', { name: 'E-Mail-Vorlagen' }));
    expect(
      await screen.findByText('Der Mailversand ist eingerichtet. Absender: buero@example.test'),
    ).toBeTruthy();
    const form = screen.getByRole('form', { name: 'Rechnung' });
    expect(within(form).getByText('Standardtext')).toBeTruthy();
    expect(within(form).getByText('{rechnungsnummer}')).toBeTruthy();
    const subject = within(form).getByRole('textbox', { name: 'Betreff' });
    await userEvent.clear(subject);
    await userEvent.type(subject, 'Ihre Rechnung {{rechnungsnummer}');
    const body = within(form).getByRole('textbox', { name: /^Text/ });
    expect(body).toHaveProperty('value', invoice.body);
    await userEvent.type(body, '{Enter}Danke!');
    await userEvent.click(within(form).getByRole('button', { name: 'Speichern' }));
    expect(await within(form).findByText('Gespeichert.')).toBeTruthy();
    const put = requests().find((request) => request.method === 'PUT');
    expect(await put?.json()).toEqual({
      subject: 'Ihre Rechnung {rechnungsnummer}',
      body: `${invoice.body}\nDanke!`,
    });
    // Nach dem Neuladen bleibt die Meldung stehen, und Zurücksetzen wird möglich.
    expect(
      await within(form).findByRole('button', { name: 'Auf Standard zurücksetzen' }),
    ).toBeTruthy();
    expect(within(form).getByText('Geändert')).toBeTruthy();
    expect(within(form).getByText('Gespeichert.')).toBeTruthy();
  });

  it('zeigt die Fehler des Servers am Feld', async () => {
    api(['admin'], {
      'PUT /mail-templates/invoice': () =>
        json(
          {
            type: 'about:blank',
            title: 'Ungültige Anfrage',
            status: 400,
            errors: [
              {
                pointer: '/body',
                detail: 'Enthält einen unbekannten Platzhalter. Erlaubt sind: {anrede}.',
              },
            ],
          },
          400,
        ),
    });
    renderApp('/admin/mailvorlagen');
    const form = await screen.findByRole('form', { name: 'Rechnung' });
    await userEvent.click(within(form).getByRole('button', { name: 'Speichern' }));
    expect(
      await within(form).findByText(
        'Enthält einen unbekannten Platzhalter. Erlaubt sind: {anrede}.',
      ),
    ).toBeTruthy();
  });

  it('setzt eine geänderte Vorlage auf den Standardtext zurück', async () => {
    const { requests } = api(['admin'], {
      'DELETE /mail-templates/visit_planned': () =>
        json({
          ...visit,
          subject: 'Terminbestätigung für {datum} – Auftrag {auftragsnummer}',
          custom: false,
          updatedAt: undefined,
        }),
    });
    renderApp('/admin/mailvorlagen');
    const form = await screen.findByRole('form', { name: 'Terminbestätigung' });
    expect(within(form).getByText('Geändert')).toBeTruthy();
    await userEvent.click(within(form).getByRole('button', { name: 'Auf Standard zurücksetzen' }));
    await waitFor(() =>
      expect(within(form).getByRole('textbox', { name: 'Betreff' })).toHaveProperty(
        'value',
        'Terminbestätigung für {datum} – Auftrag {auftragsnummer}',
      ),
    );
    expect(await within(form).findByText('Auf den Standardtext zurückgesetzt.')).toBeTruthy();
    expect(requests().some((request) => request.method === 'DELETE')).toBe(true);
  });

  it('sagt, wenn der Mailversand nicht eingerichtet ist', async () => {
    api(['admin'], {
      'GET /mail-templates': () => json({ items: [invoice], sendingEnabled: false }),
    });
    renderApp('/admin/mailvorlagen');
    expect((await screen.findByText(/noch nicht eingerichtet/)).textContent).toContain(
      'Mailversand einrichten',
    );
  });

  it('bietet die Seite Dispatchern nicht an', async () => {
    api(['dispatcher']);
    renderApp('/admin/mailvorlagen');
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'E-Mail-Vorlagen' })).toBeNull();
    expect(screen.queryByRole('form', { name: 'Rechnung' })).toBeNull();
  });
});
