import { expect, type Page } from '@playwright/test';

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} fehlt, Test über infra/tests/browser-test.sh starten.`);
  return value;
}

export const username = requireEnv('E2E_USERNAME');
export const password = requireEnv('E2E_PASSWORD');
export const displayName = requireEnv('E2E_DISPLAY_NAME');

/** Sammelt Skriptfehler und Verstöße gegen die Content-Security-Policy. */
export function collectProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`Skriptfehler: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
      problems.push(`CSP: ${message.text()}`);
    }
  });
  return problems;
}

/** Ruft eine Seite auf und meldet sich am Login-Dienst an. */
export async function signIn(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  await page.locator('#username').fill(username);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();
  await expect(page.getByRole('banner')).toContainText(`Angemeldet als ${displayName}`);
}

/** Gibt dem Testbenutzer im Admin-Portal eine Rolle, falls er sie noch nicht hat. */
export async function ensureRole(page: Page, role: string): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Benutzer' })
    .click();
  const row = page
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: displayName }) });
  const box = row.getByRole('checkbox', { name: `${role} für ${displayName}` });
  await expect(box).toBeVisible();
  if (await box.isChecked()) return;
  await box.check();
  await row.getByRole('button', { name: 'Speichern' }).click();
  await expect(row.getByRole('status')).toHaveText('Gespeichert');
}
