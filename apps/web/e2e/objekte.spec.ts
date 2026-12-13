import { expect, test } from '@playwright/test';
import { collectProblems, ensureRole, signIn } from './helpers';

test('Dispatcher legt ein Objekt mit Einheit an und verknüpft den Verwalter', async ({ page }) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Dispatcher');
  const nav = page.getByRole('navigation', { name: 'Bereiche' });
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const run = Date.now();
  const manager = `Test-Hausverwaltung ${run}`;
  const label = `Anlage ${run}`;

  // Verwalter als Kunden anlegen
  await nav.getByRole('link', { name: 'Kunden' }).click();
  await page.getByRole('link', { name: 'Neuer Kunde' }).click();
  await page.getByRole('combobox', { name: 'Kundentyp' }).selectOption('property_manager');
  await field('Name').fill(manager);
  await field('Straße und Hausnummer').fill('Musterring 1');
  await field('PLZ').fill('1010');
  await field('Ort').fill('Wien');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('heading', { name: manager, level: 1 })).toBeVisible();

  // Objekt mit Einheit und Verwalter anlegen
  await nav.getByRole('link', { name: 'Objekte' }).click();
  await page.getByRole('link', { name: 'Neues Objekt' }).click();
  await field('Bezeichnung').fill(label);
  await field('Straße und Hausnummer').fill('Prüfgasse 4');
  await field('PLZ').fill('2485');
  await field('Ort').fill('Testdorf');
  await field('Zugangshinweise').fill('Schacht im Hof links');
  await page.getByRole('searchbox', { name: 'Verwalter' }).fill(manager);
  await page.getByRole('button', { name: new RegExp(`^${manager} \\(1\\d{4}, Wien\\)$`) }).click();
  await page.getByRole('button', { name: 'Einheit hinzufügen' }).click();
  await field('Stiege').fill('1');
  await field('Top').fill('3');
  await page.getByRole('button', { name: 'Speichern' }).click();

  await expect(page.getByRole('heading', { name: label, level: 1 })).toBeVisible();
  await expect(page.getByText('Schacht im Hof links')).toBeVisible();
  await expect(page.getByRole('rowheader', { name: 'Stiege 1, Top 3' })).toBeVisible();

  // Über die Adresse finden
  await nav.getByRole('link', { name: 'Objekte' }).click();
  await page.getByRole('searchbox', { name: 'Suche' }).fill('prüfgasse 4 testdorf');
  await expect(page.getByRole('link', { name: label })).toBeVisible();

  // Die Kundenkarte des Verwalters zeigt das Objekt
  await page.getByRole('link', { name: label }).click();
  await page.getByRole('link', { name: new RegExp(`^${manager}`) }).click();
  const row = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: label }) });
  await expect(row.getByRole('cell', { name: 'Verwalter' })).toBeVisible();

  expect(problems).toEqual([]);
});
