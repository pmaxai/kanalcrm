import { describe, expect, it, vi } from 'vitest';
import { json, mockFetch, problem } from '../test/fetch';
import { createApiClient } from './client';

const me = { subject: 'test-subject', username: 'erika' };

describe('API-Client', () => {
  it('ruft die API unter /api auf und schickt das Zugriffstoken mit', async () => {
    const { requests } = mockFetch(() => json(me));
    const api = createApiClient({ getAccessToken: () => 'zugriffstoken', onUnauthorized: vi.fn() });

    const { data } = await api.GET('/me');

    expect(data).toEqual(me);
    const [request] = requests();
    expect(request?.url).toBe('https://crm.test/api/me');
    expect(request?.headers.get('Authorization')).toBe('Bearer zugriffstoken');
  });

  it('schickt ohne Token keinen Authorization-Header', async () => {
    const { requests } = mockFetch(() => problem(401, 'Nicht angemeldet'));
    const api = createApiClient({ getAccessToken: () => undefined, onUnauthorized: vi.fn() });

    await api.GET('/me');

    expect(requests()[0]?.headers.has('Authorization')).toBe(false);
  });

  it('startet bei 401 eine neue Anmeldung', async () => {
    mockFetch(() => problem(401, 'Nicht angemeldet'));
    const onUnauthorized = vi.fn();
    const api = createApiClient({ getAccessToken: () => 'abgelaufen', onUnauthorized });

    const { data, error } = await api.GET('/me');

    expect(data).toBeUndefined();
    expect(error).toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('startet bei anderen Fehlern keine Anmeldung', async () => {
    mockFetch(() => problem(503, 'Nicht verfügbar'));
    const onUnauthorized = vi.fn();
    const api = createApiClient({ getAccessToken: () => 'zugriffstoken', onUnauthorized });

    await api.GET('/me');

    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});
