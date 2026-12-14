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

/** Legt einen Standard-Rechtsträger an, falls es noch keinen gibt (neue Aufträge brauchen einen). */
export async function ensureDefaultLegalEntity(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Rechtsträger' })
    .click();
  await expect(page.getByRole('heading', { name: 'Rechtsträger', level: 1 })).toBeVisible();
  // Fertig geladen: entweder die Liste oder der Hinweis, dass es noch keinen gibt.
  await expect(
    page.getByRole('table').or(page.getByText('Noch kein Rechtsträger angelegt.')),
  ).toBeVisible();
  if ((await page.getByText('Standard', { exact: true }).count()) > 0) return;

  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await page.getByRole('link', { name: 'Neuer Rechtsträger' }).click();
  await field('Name').fill('Testbetrieb Standard e.U.');
  await field('Straße und Hausnummer').fill('Testgasse 1');
  await field('PLZ').fill('2485');
  await field('Ort').fill('Testdorf');
  await page.getByLabel(/^Gültig ab/).fill('2026-01-01');
  await page.getByRole('combobox', { name: 'Status' }).selectOption('small_business');
  // Ohne Bankkonto gibt es keine Rechnung; die IBAN ist das übliche Beispiel, kein echtes Konto.
  await page.getByRole('button', { name: 'Bankverbindung hinzufügen' }).click();
  await page
    .getByLabel(/^Gültig ab/)
    .nth(1)
    .fill('2026-01-01');
  await field('IBAN').fill('AT61 1904 3002 3457 3201');
  await page.getByRole('checkbox', { name: 'Standard für neue Aufträge' }).check();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Standard für neue Aufträge')).toBeVisible();
}

/** Legt eine erfundene Kundin und einen Auftrag an ihrer Adresse an und bleibt auf der Auftragskarte. */
export async function createJobForNewCustomer(
  page: Page,
  lastName: string,
  options: {
    email?: string;
    siteContact?: { name: string; email?: string };
    /** Bekommt Sammelrechnungen */
    collective?: boolean;
  } = {},
): Promise<string> {
  const nav = page.getByRole('navigation', { name: 'Bereiche' });
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await nav.getByRole('link', { name: 'Kunden' }).click();
  await page.getByRole('link', { name: 'Neuer Kunde' }).click();
  await field('Nachname').fill(lastName);
  if (options.email) await field('E-Mail').fill(options.email);
  if (options.collective) await page.getByRole('checkbox', { name: 'Sammelrechnung' }).check();
  await field('Straße und Hausnummer').fill('Einsatzgasse 5');
  await field('PLZ').fill('2485');
  await field('Ort').fill('Testdorf');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('heading', { name: lastName, level: 1 })).toBeVisible();

  await nav.getByRole('link', { name: 'Aufträge' }).click();
  await page.getByRole('link', { name: 'Neuer Auftrag' }).click();
  await page.getByRole('searchbox', { name: 'Auftraggeber' }).fill(lastName);
  await page
    .getByRole('button', { name: new RegExp(`^${lastName} \\(1\\d{4}, Testdorf\\)$`) })
    .click();
  await page.getByRole('button', { name: /Neues Objekt an der Adresse des Auftraggebers/ }).click();
  await expect(page.getByRole('button', { name: 'Objekt ändern' })).toBeVisible();
  if (options.siteContact) {
    await field('Ansprechpartner vor Ort').fill(options.siteContact.name);
    if (options.siteContact.email) await field('E-Mail vor Ort').fill(options.siteContact.email);
  }
  await page.getByRole('combobox', { name: 'Problem' }).selectOption('kitchen');
  await field('Beschreibung').fill('Küchenabfluss rinnt langsam ab');
  await page.getByRole('button', { name: 'Speichern' }).click();
  const heading = page.getByRole('heading', { name: /^Auftrag A-\d{4}-\d{4}$/, level: 1 });
  await expect(heading).toBeVisible();
  return ((await heading.textContent()) ?? '').replace('Auftrag ', '');
}

/** Legt eine neue Standard-Preisliste mit den Preisen der Website ab 01.01.2026 an. */
export async function createWebsitePriceList(page: Page): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Preislisten' })
    .click();
  await page.getByRole('link', { name: 'Neue Preisliste' }).click();
  await page.getByRole('textbox', { name: /^Name/ }).fill(`Website ${Date.now()}`);
  await page.getByRole('checkbox', { name: /Standard-Preisliste/ }).check();
  await page
    .getByRole('group', { name: 'Preisstand 1' })
    .getByLabel(/^Gültig ab/)
    .fill('2026-01-01');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Standard-Preisliste', { exact: true })).toBeVisible();
}
