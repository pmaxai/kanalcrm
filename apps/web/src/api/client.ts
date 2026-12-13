import type { components, paths } from '@kanalcrm/contracts';
import createClient, { type Client } from 'openapi-fetch';

export type ApiClient = Client<paths>;
export type Me = components['schemas']['Me'];

export interface ApiClientOptions {
  /** Zugriffstoken des angemeldeten Benutzers, falls vorhanden. */
  getAccessToken: () => string | undefined;
  /** Die API kennt das Token nicht (mehr): neu anmelden. */
  onUnauthorized: () => void;
  /** Adresse der API; Standard: /api unter der Adresse der Weboberfläche. */
  baseUrl?: string;
}

/** Typisierter Zugriff auf die API, Pfade und Antworten kommen aus dem Vertrag. */
export function createApiClient({
  getAccessToken,
  onUnauthorized,
  baseUrl = `${window.location.origin}/api`,
}: ApiClientOptions): ApiClient {
  const client = createClient<paths>({ baseUrl });
  client.use({
    onRequest({ request }) {
      const token = getAccessToken();
      if (token) request.headers.set('Authorization', `Bearer ${token}`);
      return request;
    },
    onResponse({ response }) {
      if (response.status === 401) onUnauthorized();
      return response;
    },
  });
  return client;
}
