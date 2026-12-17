import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, me, renderApp } from '../test/app';
import { json } from '../test/fetch';

describe('Vorgabe für Freigabelinks im Admin-Portal', () => {
  it('stellt die vorausgewählte Gültigkeit ein', async () => {
    const { requests } = fakeApi({
      'GET /me': () => json(me(['admin'])),
      'GET /video-share-settings': () => json({ defaultValidity: 'P30D', enabled: false }),
      'PUT /video-share-settings': () => json({ defaultValidity: 'P6M', enabled: false }),
    });
    renderApp('/admin/freigabelinks');

    const select = await screen.findByLabelText('Vorausgewählte Gültigkeit');
    expect(select).toHaveProperty('value', 'P30D');
    expect(screen.getByText(/Objektspeicher ist noch nicht eingerichtet/)).toBeTruthy();
    await userEvent.selectOptions(select, '6 Monate');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(requests().some((r) => r.method === 'PUT')).toBe(true));
    expect(
      await requests()
        .find((r) => r.method === 'PUT')
        ?.json(),
    ).toEqual({ defaultValidity: 'P6M' });
    expect(await screen.findByText('Gespeichert.')).toBeTruthy();
  });
});
