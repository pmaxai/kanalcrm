import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { monthLabel, monthsUpTo } from '../../accountingExport';
import type { Role } from '../../roles';
import { fakeApi, me, renderApp } from '../../test/app';
import { json } from '../../test/fetch';

const december = {
  id: '7e0a0000-0000-4000-8000-000000000001',
  month: '2026-12',
  invoiceCount: 3,
  paymentCount: 1,
  lateCount: 1,
  createdBy: 'Erika Musterfrau',
  createdAt: '2027-01-12T09:30:00Z',
};
const november = {
  id: '7e0a0000-0000-4000-8000-000000000002',
  month: '2026-11',
  invoiceCount: 12,
  paymentCount: 9,
  lateCount: 0,
  createdBy: 'Erika Musterfrau',
  createdAt: '2026-12-03T08:00:00Z',
};
const settings = {
  customerAccount: '200000',
  revenueAccount: '4000',
  revenueAccountExempt: '4010',
  bankAccount: '2800',
  taxCode: '1',
  taxCodeExempt: '0',
};

function api(roles: Role[], routes: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'GET /me': () => json(me(roles)),
    'GET /accounting-exports': () => json({ items: [november] }),
    'GET /accounting-exports/pending': (request) => {
      const month = new URL(request.url).searchParams.get('month') ?? '';
      return json(
        month === '2026-12'
          ? { month, invoiceCount: 3, paymentCount: 1, lateCount: 1 }
          : { month, invoiceCount: 0, paymentCount: 0, lateCount: 0 },
      );
    },
    ...routes,
  });
}

describe('Monate', () => {
  it('heißen österreichisch und reichen über den Jahreswechsel zurück', () => {
    expect(monthLabel('2027-01')).toBe('Jänner 2027');
    expect(monthLabel('2026-12')).toBe('Dezember 2026');
    expect(monthsUpTo('2027-02-28', 3)).toEqual(['2027-02', '2027-01', '2026-12']);
  });
});

describe('Export an den Steuerberater', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-12T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('übergibt den Vormonat per Knopf und bietet das ZIP an', async () => {
    const blobs: Blob[] = [];
    Object.assign(URL, {
      createObjectURL: vi.fn((blob: Blob) => {
        blobs.push(blob);
        return 'blob:export';
      }),
      revokeObjectURL: vi.fn(),
    });
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    let done = false;
    const { requests } = api(['accounting'], {
      'GET /accounting-exports': () => json({ items: done ? [december, november] : [november] }),
      'POST /accounting-exports': () => {
        done = true;
        return json(december, 201);
      },
      [`GET /accounting-exports/${december.id}/zip`]: () =>
        new Response('PK', { headers: { 'content-type': 'application/zip' } }),
    });
    renderApp('/');
    await userEvent.click(await screen.findByRole('link', { name: 'Export' }));
    expect(
      await screen.findByRole('heading', { name: 'Export an den Steuerberater' }),
    ).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Monat' })).toHaveProperty('value', '2026-12');
    expect((await screen.findByLabelText('Noch nicht übergeben')).textContent).toBe(
      'Noch nicht übergeben bis Ende Dezember 2026: 3 Rechnungen, 1 Zahlung, davon 1 Nachtrag.',
    );
    const before = (await screen.findByRole('rowheader', { name: 'November 2026' })).closest(
      'tr',
    ) as HTMLElement;
    expect(
      within(before)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual([
      '12 Rechnungen, 9 Zahlungen',
      '03.12.2026, 09:00, Erika Musterfrau',
      'ZIP November 2026',
    ]);

    await userEvent.click(screen.getByRole('button', { name: 'Export Dezember 2026 erstellen' }));
    const status = await screen.findByRole('status', { name: 'Export erstellt' });
    expect(status.textContent).toContain(
      'Export Dezember 2026 erstellt: 3 Rechnungen, 1 Zahlung, davon 1 Nachtrag.',
    );
    const post = requests().find((request) => request.method === 'POST');
    expect(await post?.json()).toEqual({ month: '2026-12' });
    expect(await screen.findByRole('rowheader', { name: 'Dezember 2026' })).toBeTruthy();

    await userEvent.click(within(status).getByRole('button', { name: 'ZIP Dezember 2026' }));
    await waitFor(() => expect(names).toEqual(['Export-Steuerberater-2026-12.zip']));
    expect(await blobs[0]?.text()).toBe('PK');
  });

  it('sagt, wenn für den Monat alles übergeben ist, und zeigt Fehler des Servers', async () => {
    api(['accounting'], {
      'POST /accounting-exports': () =>
        json(
          {
            type: 'about:blank',
            title: 'Nichts zu übergeben',
            status: 409,
            detail: 'Alle Rechnungen und Zahlungen bis zu diesem Monat sind schon übergeben.',
          },
          409,
        ),
    });
    renderApp('/export');
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Monat' }),
      '2027-01',
    );
    expect((await screen.findByLabelText('Noch nicht übergeben')).textContent).toBe(
      'Bis Ende Jänner 2027 ist alles übergeben.',
    );
    expect(screen.getByRole('button', { name: 'Export Jänner 2027 erstellen' })).toHaveProperty(
      'disabled',
      true,
    );

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Monat' }), '2026-12');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Export Dezember 2026 erstellen' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Export Dezember 2026 erstellen' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Alle Rechnungen und Zahlungen bis zu diesem Monat sind schon übergeben.',
    );
  });

  it('lässt die Geschäftsführung Exporte sehen und herunterladen, aber nicht erstellen', async () => {
    api(['management']);
    renderApp('/');
    await userEvent.click(await screen.findByRole('link', { name: 'Export' }));
    expect(await screen.findByRole('button', { name: 'ZIP November 2026' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /erstellen$/ })).toBeNull();
  });

  it('zeigt Dispatchern keinen Export', async () => {
    api(['dispatcher']);
    renderApp('/export');
    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Export' })).toBeNull();
  });
});

describe('Konten für den Export', () => {
  it('lässt Admins die Konten ändern und zeigt Fehler am Feld', async () => {
    let attempt = 0;
    const { requests } = api(['admin'], {
      'GET /export-settings': () => json(settings),
      'PUT /export-settings': async (request) => {
        attempt += 1;
        const body = (await request.json()) as typeof settings;
        return attempt === 1
          ? json(
              {
                type: 'about:blank',
                title: 'Ungültige Eingabe',
                status: 400,
                errors: [{ pointer: '/bankAccount', detail: 'Bitte nur Ziffern, höchstens 10.' }],
              },
              400,
            )
          : json(body);
      },
    });
    renderApp('/');
    await userEvent.click(await screen.findByRole('link', { name: 'Export-Konten' }));
    const form = await screen.findByRole('form', { name: 'Konten für den Export' });
    const bank = within(form).getByRole('textbox', { name: 'Bankkonto' });
    expect(bank).toHaveProperty('value', '2800');
    await userEvent.clear(bank);
    await userEvent.type(bank, 'Bank');
    await userEvent.click(within(form).getByRole('button', { name: 'Speichern' }));
    expect(await within(form).findByText('Bitte nur Ziffern, höchstens 10.')).toBeTruthy();

    await userEvent.clear(bank);
    await userEvent.type(bank, ' 2810 ');
    await userEvent.click(within(form).getByRole('button', { name: 'Speichern' }));
    expect(await within(form).findByText('Gespeichert.')).toBeTruthy();
    const puts = requests().filter((request) => request.method === 'PUT');
    expect(await puts[1]?.json()).toEqual({ ...settings, bankAccount: '2810' });
  });

  it('zeigt die Konten nur Admins', async () => {
    api(['accounting']);
    renderApp('/admin/export');
    expect(await screen.findByRole('heading', { name: 'Kein Zugriff' })).toBeTruthy();
  });
});
