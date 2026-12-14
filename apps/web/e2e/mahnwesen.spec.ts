import { expect, test } from '@playwright/test';
import { collectProblems, ensureRole, signIn } from './helpers';

test('Admin stellt das Mahnwesen ein, die Buchhaltung sieht die fälligen Mahnungen', async ({
  page,
}) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Buchhaltung');
  const nav = page.getByRole('navigation', { name: 'Bereiche' });

  // Liste der fälligen Mahnungen; frisch ausgestellte Rechnungen sind noch nicht überfällig.
  await nav.getByRole('link', { name: 'Mahnungen' }).click();
  await expect(page.getByRole('heading', { name: 'Mahnungen', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Heute fällig' })).toBeVisible();

  // Fristen und Basiszinssatz im Admin-Portal
  await nav.getByRole('link', { name: 'Mahnwesen' }).click();
  const reminder = page.getByRole('spinbutton', {
    name: 'Zahlungserinnerung, Tage nach der Fälligkeit',
  });
  await expect(reminder).toHaveValue('7');
  await expect(
    page.getByRole('group', { name: 'Basiszinssatz 1' }).getByRole('textbox', { name: 'Satz (%)' }),
  ).toHaveValue('1,53');
  await reminder.fill('10');
  await page.getByRole('button', { name: 'Basiszinssatz hinzufügen' }).click();
  const added = page.getByRole('group', { name: 'Basiszinssatz 2' });
  await added.getByLabel('Gültig ab').fill('2099-01-01');
  await added.getByRole('textbox', { name: 'Satz (%)' }).fill('1,20');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Gespeichert.')).toBeVisible();

  await page.reload();
  await expect(reminder).toHaveValue('10');
  await expect(
    page.getByRole('group', { name: 'Basiszinssatz 2' }).getByRole('textbox', { name: 'Satz (%)' }),
  ).toHaveValue('1,20');

  // Zurück auf die Voreinstellung, damit der Test wiederholbar bleibt
  await reminder.fill('7');
  await page
    .getByRole('group', { name: 'Basiszinssatz 2' })
    .getByRole('button', { name: 'Entfernen' })
    .click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Gespeichert.')).toBeVisible();
  await page.reload();
  await expect(reminder).toHaveValue('7');
  await expect(page.getByRole('group', { name: 'Basiszinssatz 2' })).toHaveCount(0);

  expect(problems).toEqual([]);
});
