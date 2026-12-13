import { useCallback, useEffect, useState } from 'react';
import { useApi } from './ApiProvider';
import type { Me } from './client';

export type MeState = { status: 'loading' } | { status: 'ok'; me: Me } | { status: 'unavailable' };

/** Der angemeldete Benutzer laut API (GET /me). */
export function useMe(): MeState & { retry: () => void } {
  const api = useApi();
  const [state, setState] = useState<MeState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    api.GET('/me', { signal: controller.signal }).then(
      ({ data, response }) => {
        if (data) setState({ status: 'ok', me: data });
        // Bei 401 läuft schon die Weiterleitung zur Anmeldung.
        else if (response.status !== 401) setState({ status: 'unavailable' });
      },
      () => {
        if (!controller.signal.aborted) setState({ status: 'unavailable' });
      },
    );
    return () => controller.abort();
  }, [api, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}

/** Anzeigename: voller Name, sonst Benutzername. */
export function displayName(me: Me): string {
  return me.name?.trim() || me.username;
}
