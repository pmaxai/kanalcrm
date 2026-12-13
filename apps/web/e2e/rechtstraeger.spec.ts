import { expect, test } from '@playwright/test';
import { collectProblems, signIn } from './helpers';

test('Admin legt einen Rechtsträger mit Steuerstatus und Bankverbindung an', async ({ page }) => {
  const problems = collectProblems(page);
  await signIn(page);
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  const name = `Testbetrieb ${Date.now()} e.U.`;
  const year = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Vienna',
    year: 'numeric',
  }).format(new Date());

  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Rechtsträger' })
    .click();
  await page.getByRole('link', { name: 'Neuer Rechtsträger' }).click();
  await field('Name').fill(name);
  await page
    .getByRole('combobox', { name: 'Rechtsform' })
    .selectOption('registered_sole_proprietorship');
  await field('Straße und Hausnummer').fill('Testgasse 1');
  await field('PLZ').fill('2485');
  await field('Ort').fill('Testdorf');
  await page.getByLabel(/^Gültig ab/).fill('2026-01-01');
  await page.getByRole('combobox', { name: 'Status' }).selectOption('small_business');
  await page.getByRole('button', { name: 'Bankverbindung hinzufügen' }).click();
  await page
    .getByLabel(/^Gültig ab/)
    .nth(1)
    .fill('2026-01-01');
  await field('IBAN').fill('AT61 1904 3002 3457 3201');
  await page.getByRole('button', { name: 'Speichern' }).click();

  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(page.getByText('Eingetragenes Einzelunternehmen (e.U.)')).toBeVisible();
  await expect(page.getByRole('row', { name: /01\.01\.2026.*Kleinunternehmer/ })).toBeVisible();
  await expect(page.getByText('AT61 1904 3002 3457 3201')).toBeVisible();
  await expect(page.getByText(`${year}-0001`)).toBeVisible();

  // Eine ungültige IBAN wird am Feld erklärt.
  await page.getByRole('link', { name: 'Bearbeiten' }).click();
  await field('IBAN').fill('AT62 1904 3002 3457 3201');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText(/Bitte eine gültige IBAN eingeben/)).toBeVisible();

  expect(problems).toEqual([]);
});
