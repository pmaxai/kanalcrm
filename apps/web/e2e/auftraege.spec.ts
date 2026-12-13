import { expect, test } from '@playwright/test';
import { collectProblems, ensureDefaultLegalEntity, ensureRole, signIn } from './helpers';

test('Dispatcher legt einen Auftrag an, plant ihn ein, findet und storniert ihn', async ({
  page,
}) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Dispatcher');
  await ensureDefaultLegalEntity(page);
  const nav = page.getByRole('navigation', { name: 'Bereiche' });
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const lastName = `Auftragskundin${Date.now()}`;

  // Kundin anlegen
  await nav.getByRole('link', { name: 'Kunden' }).click();
  await page.getByRole('link', { name: 'Neuer Kunde' }).click();
  await field('Nachname').fill(lastName);
  await field('Straße und Hausnummer').fill('Auftragsgasse 3');
  await field('PLZ').fill('2485');
  await field('Ort').fill('Testdorf');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('heading', { name: lastName, level: 1 })).toBeVisible();

  // Auftrag mit Objekt aus ihrer Adresse
  await nav.getByRole('link', { name: 'Aufträge' }).click();
  await page.getByRole('link', { name: 'Neuer Auftrag' }).click();
  await page.getByRole('searchbox', { name: 'Auftraggeber' }).fill(lastName);
  await page
    .getByRole('button', { name: new RegExp(`^${lastName} \\(1\\d{4}, Testdorf\\)$`) })
    .click();
  await page.getByRole('button', { name: /Neues Objekt an der Adresse des Auftraggebers/ }).click();
  await expect(page.getByRole('button', { name: 'Objekt ändern' })).toBeVisible();
  await field('Ansprechpartner vor Ort').fill('Hausbesorger Huber');
  await page.getByRole('combobox', { name: 'Problem' }).selectOption('toilet');
  await page.getByRole('radio', { name: 'Notfall' }).check();
  await field('Beschreibung').fill('WC läuft über, Wasser im Vorzimmer');
  await page.getByRole('button', { name: 'Speichern' }).click();

  const heading = page.getByRole('heading', { name: /^Auftrag A-\d{4}-\d{4}$/, level: 1 });
  await expect(heading).toBeVisible();
  const number = ((await heading.textContent()) ?? '').replace('Auftrag ', '');
  await expect(page.getByText('Offen', { exact: true })).toBeVisible();

  // Einplanen
  await page.getByRole('button', { name: 'Einplanen' }).click();
  await expect(page.getByText('Geplant', { exact: true })).toBeVisible();

  // In der Liste über den Namen finden
  await nav.getByRole('link', { name: 'Aufträge' }).click();
  await page.getByRole('searchbox', { name: 'Suche' }).fill(lastName);
  const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: number }) });
  await expect(row.getByRole('cell', { name: 'Geplant' })).toBeVisible();
  await expect(row.getByText('Notfall')).toBeVisible();

  // Stornieren mit Grund; der Verlauf zeigt es
  await row.getByRole('link', { name: number }).click();
  await page.getByRole('button', { name: 'Stornieren' }).click();
  await page.getByRole('textbox', { name: 'Grund der Stornierung' }).fill('Kundin hat abgesagt');
  await page.getByRole('button', { name: 'Auftrag stornieren' }).click();
  await expect(page.getByText('Storniert: Kundin hat abgesagt')).toBeVisible();
  await expect(
    page.getByText('Status Geplant → Storniert (Grund: Kundin hat abgesagt)'),
  ).toBeVisible();

  // Die Kundenkarte zeigt den Auftrag
  await page
    .getByRole('link', { name: new RegExp(`^${lastName}`) })
    .first()
    .click();
  await expect(page.getByRole('rowheader', { name: number })).toBeVisible();

  expect(problems).toEqual([]);
});
