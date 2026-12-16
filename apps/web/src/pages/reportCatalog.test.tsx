import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Role } from '../roles';
import { fakeApi, me, renderApp } from '../test/app';
import { json } from '../test/fetch';
import type { ReportCatalog } from '../visits';

const catalog: ReportCatalog = {
  causes: ['Fett', 'Ablagerungen'],
  methods: ['Spirale'],
  snippets: { symptoms: ['Abfluss läuft nicht ab.'], measures: [], result: [] },
  version: 3,
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /report-catalog': () => json(catalog),
    ...routes,
  });
}

describe('Berichtsvorlagen im Admin-Portal', () => {
  it('speichert eine Zeile je Eintrag, ohne leere Zeilen', async () => {
    const { requests } = api(['admin'], {
      'PUT /report-catalog': () => json({ ...catalog, version: 4 }),
    });
    renderApp('/admin/berichtsvorlagen');

    const causes = await screen.findByRole('textbox', { name: 'Ursachen' });
    expect(causes).toHaveProperty('value', 'Fett\nAblagerungen');
    await userEvent.type(causes, '\n\n  Wurzeleinwuchs  ');
    await userEvent.type(screen.getByRole('textbox', { name: 'Maßnahmen' }), 'Spirale eingesetzt.');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(requests().some((r) => r.method === 'PUT')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'PUT')
        ?.json(),
    ).toEqual({
      causes: ['Fett', 'Ablagerungen', 'Wurzeleinwuchs'],
      methods: ['Spirale'],
      snippets: {
        symptoms: ['Abfluss läuft nicht ab.'],
        measures: ['Spirale eingesetzt.'],
        result: [],
      },
      version: 3,
    });
    expect(await screen.findByText('Gespeichert.')).toBeTruthy();
  });

  it('zeigt Fehler des Servers an der Zeile der Liste', async () => {
    api(['admin'], {
      'PUT /report-catalog': () =>
        json(
          {
            type: 'about:blank',
            title: 'Ungültige Anfrage',
            status: 400,
            errors: [{ pointer: '/methods/0', detail: 'Höchstens 100 Zeichen.' }],
          },
          400,
        ),
    });
    renderApp('/admin/berichtsvorlagen');
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));

    expect(await screen.findByText('Zeile 1: Höchstens 100 Zeichen.')).toBeTruthy();
    expect(
      screen.getByRole('textbox', { name: 'Eingesetzte Verfahren' }).getAttribute('aria-invalid'),
    ).toBe('true');
  });

  it('zeigt die Seite nur Admins', async () => {
    api(['dispatcher']);
    renderApp('/admin/berichtsvorlagen');
    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
  });
});
