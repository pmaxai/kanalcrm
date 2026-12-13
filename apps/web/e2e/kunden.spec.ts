import { expect, test } from '@playwright/test';
import { collectProblems, ensureRole, signIn } from './helpers';

test('Dispatcher legt einen Kunden an, findet, ändert und archiviert ihn', async ({ page }) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Dispatcher');
  const nav = page.getByRole('navigation', { name: 'Bereiche' });
  const lastName = `Testkunde${Date.now()}`;
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });

  // Anlegen
  await nav.getByRole('link', { name: 'Kunden' }).click();
  await page.getByRole('link', { name: 'Neuer Kunde' }).click();
  await field('Nachname').fill(lastName);
  await field('Straße und Hausnummer').fill('Testgasse 1/2/3');
  await field('PLZ').fill('2485');
  await field('Ort').fill('Testdorf');
  await field('Telefon').fill('0664 7654321');
  await page.getByRole('button', { name: 'Speichern' }).click();

  await expect(page.getByRole('heading', { name: lastName, level: 1 })).toBeVisible();
  await expect(page.getByText(/^Kundennummer 1\d{4} · Privat$/)).toBeVisible();
  await expect(page.getByRole('link', { name: '+43 664 7654321' })).toBeVisible();

  // Über die Telefonnummer in anderer Schreibweise finden
  await nav.getByRole('link', { name: 'Kunden' }).click();
  await page.getByRole('searchbox', { name: 'Suche' }).fill('0664/765 43 21');
  await page.getByRole('link', { name: lastName }).click();

  // Ändern
  await page.getByRole('link', { name: 'Bearbeiten' }).click();
  await field('Ort').fill('Neudorf');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Testgasse 1/2/3, 2485 Neudorf')).toBeVisible();

  // Archivieren: weg aus der Suche, aber nicht gelöscht
  await page.getByRole('button', { name: 'Archivieren' }).click();
  await expect(page.getByText(/^Archiviert am/)).toBeVisible();
  await nav.getByRole('link', { name: 'Kunden' }).click();
  await page.getByRole('searchbox', { name: 'Suche' }).fill(lastName);
  await expect(page.getByText('Keine Kunden zu dieser Suche gefunden.')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Archivierte zeigen' }).check();
  await expect(page.getByRole('link', { name: lastName })).toBeVisible();

  expect(problems).toEqual([]);
});
