import { expect, test, type Page } from '@playwright/test';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} fehlt, Test über infra/tests/browser-test.sh starten.`);
  return value;
}

const username = requireEnv('E2E_USERNAME');
const password = requireEnv('E2E_PASSWORD');
const displayName = requireEnv('E2E_DISPLAY_NAME');

/** Sammelt Skriptfehler und Verstöße gegen die Content-Security-Policy. */
function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`Skriptfehler: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
      problems.push(`CSP: ${message.text()}`);
    }
  });
  return problems;
}

test('Anmeldung über Keycloak, Startseite und Abmelden', async ({ page }) => {
  const problems = collectProblems(page);
  let tokenRequests = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/protocol/openid-connect/token')) tokenRequests += 1;
  });

  // Ohne Anmeldung geht es zum Login-Dienst, mit Authorization Code und PKCE.
  await page.goto('/gibt-es-nicht?ansicht=liste');
  await expect(page.locator('#username')).toBeVisible();
  const authorize = new URL(page.url());
  expect(authorize.pathname).toBe('/auth/realms/kanalcrm/protocol/openid-connect/auth');
  expect(authorize.searchParams.get('client_id')).toBe('crm-web');
  expect(authorize.searchParams.get('response_type')).toBe('code');
  expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');

  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();

  // Zurück auf der aufgerufenen Seite, ohne Code in der Adresse, Benutzer laut API.
  const banner = page.getByRole('banner');
  await expect(banner).toContainText(`Angemeldet als ${displayName}`);
  await expect(banner).toContainText(`(${username})`);
  const back = new URL(page.url());
  expect(`${back.pathname}${back.search}`).toBe('/gibt-es-nicht?ansicht=liste');
  await expect(page.getByRole('heading', { name: 'Diese Seite gibt es nicht' })).toBeVisible();

  // Seitenwechsel innerhalb der App ohne Neuladen, also ohne neue Anmeldung.
  await page.getByRole('link', { name: 'Zur Startseite' }).click();
  await expect(page.getByRole('heading', { name: 'Willkommen im KanalMax CRM' })).toBeVisible();
  await expect(banner).toContainText(`Angemeldet als ${displayName}`);
  expect(tokenRequests).toBe(1);

  // Tokens nur im Arbeitsspeicher: Im Speicher des Browsers liegt kein JWT.
  const stored = await page.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
  );
  expect(stored).not.toContain('eyJ');

  // Nach dem Neuladen holt die Weiterleitung neue Tokens, ohne erneute Eingabe.
  await page.reload();
  await expect(banner).toContainText(`Angemeldet als ${displayName}`);
  expect(new URL(page.url()).pathname).toBe('/');
  await expect(page.getByRole('heading', { name: 'Willkommen im KanalMax CRM' })).toBeVisible();

  // Abmelden beendet die Sitzung beim Login-Dienst: Danach ist wieder eine Anmeldung nötig.
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.locator('#username')).toBeVisible();
  await page.goto('/');
  await expect(page.locator('#username')).toBeVisible();

  expect(problems).toEqual([]);
});
