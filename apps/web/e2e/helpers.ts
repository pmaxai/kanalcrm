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
