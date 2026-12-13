import { expect, test } from '@playwright/test';
import { collectProblems, signIn } from './helpers';

test('Admin legt eine Standard-Preisliste mit zwei Preisständen an und ändert sie', async ({
  page,
}) => {
  const problems = collectProblems(page);
  await signIn(page);
  const name = `Preisliste ${Date.now()}`;

  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Preislisten' })
    .click();
  await page.getByRole('link', { name: 'Neue Preisliste' }).click();
  await page.getByRole('textbox', { name: /^Name/ }).fill(name);
  await page.getByRole('checkbox', { name: /Standard-Preisliste/ }).check();

  // Der erste Preisstand ist mit den Preisen der Website vorausgefüllt.
  const first = page.getByRole('group', { name: 'Preisstand 1' });
  await expect(first.getByRole('textbox', { name: 'Fixpreis (€)' })).toHaveValue('185,00');
  await first.getByLabel(/^Gültig ab/).fill('2026-01-01');

  await page.getByRole('button', { name: 'Preisstand hinzufügen' }).click();
  const second = page.getByRole('group', { name: 'Preisstand 2' });
  await second.getByLabel(/^Gültig ab/).fill('2099-01-01');
  await second.getByRole('textbox', { name: 'Fixpreis (€)' }).fill('195,00');
  await page.getByRole('button', { name: 'Speichern' }).click();

  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(page.getByText('Standard-Preisliste', { exact: true })).toBeVisible();
  const row = (day: string) =>
    page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(day) }) });
  await expect(row('01.01.2026').getByRole('cell', { name: /^185,00 €/ })).toBeVisible();
  await expect(row('01.01.2026').getByText('Aktuell')).toBeVisible();
  await expect(row('01.01.2099').getByRole('cell', { name: /^195,00 €/ })).toBeVisible();

  // Ändern: Zuschlag im ersten Preisstand
  await page.getByRole('link', { name: 'Bearbeiten' }).click();
  await page
    .getByRole('group', { name: 'Preisstand 1' })
    .getByRole('spinbutton', { name: 'Zuschlag (%)' })
    .fill('75');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(row('01.01.2026').getByRole('cell', { name: '75 %' })).toBeVisible();

  // Die Liste zeigt die neue Standard-Preisliste mit den heute gültigen Preisen.
  await page.getByRole('link', { name: '← Preislisten' }).click();
  const listRow = page.getByRole('row').filter({ has: page.getByRole('link', { name }) });
  await expect(listRow.getByText('Standard')).toBeVisible();
  await expect(listRow.getByRole('cell', { name: '75 %' })).toBeVisible();

  expect(problems).toEqual([]);
});
