import { expect, test } from '@playwright/test';
import { collectProblems, ensureRole, signIn } from './helpers';

test('Admin stellt die Konten für den Export an den Steuerberater ein', async ({ page }) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Buchhaltung');
  const nav = page.getByRole('navigation', { name: 'Bereiche' });

  await nav.getByRole('link', { name: 'Export-Konten' }).click();
  const form = page.getByRole('form', { name: 'Konten für den Export' });
  const bank = form.getByRole('textbox', { name: 'Bankkonto' });
  await expect(bank).toHaveValue('2800');
  await expect(form.getByRole('textbox', { name: 'Sammelkonto Kunden' })).toHaveValue('200000');

  await bank.fill('Bank');
  await form.getByRole('button', { name: 'Speichern' }).click();
  await expect(form.getByText('Bitte nur Ziffern, höchstens 10.')).toBeVisible();
  await bank.fill('2810');
  await form.getByRole('button', { name: 'Speichern' }).click();
  await expect(form.getByText('Gespeichert.')).toBeVisible();
  await page.reload();
  await expect(bank).toHaveValue('2810');

  // Zurück auf die Voreinstellung, damit der Test wiederholbar bleibt
  await bank.fill('2800');
  await form.getByRole('button', { name: 'Speichern' }).click();
  await expect(form.getByText('Gespeichert.')).toBeVisible();

  // Die Buchhaltung sieht den Export
  await nav.getByRole('link', { name: 'Export', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Export an den Steuerberater', level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bisherige Exporte' })).toBeVisible();

  expect(problems).toEqual([]);
});
