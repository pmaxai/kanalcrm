import { expect, test } from '@playwright/test';
import { collectProblems, displayName, signIn } from './helpers';

test('Der erste Admin vergibt Rollen im Admin-Portal', async ({ page }) => {
  const problems = collectProblems(page);
  await signIn(page);

  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Benutzer' })
    .click();
  await expect(page.getByRole('heading', { name: 'Benutzer', level: 1 })).toBeVisible();

  const row = () =>
    page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: displayName }) });
  const role = (label: string) =>
    row().getByRole('checkbox', { name: `${label} für ${displayName}` });

  // Erster Admin aus CRM_INITIAL_ADMINS.
  await expect(role('Admin')).toBeChecked();

  // Unabhängig von anderen Tests: eine Rolle umschalten, die sonst niemand braucht.
  const management = !(await role('Geschäftsführung').isChecked());
  await role('Geschäftsführung').setChecked(management);
  await row().getByRole('button', { name: 'Speichern' }).click();
  await expect(row().getByRole('status')).toHaveText('Gespeichert');

  // Der letzte Admin bleibt Admin.
  await role('Admin').uncheck();
  await row().getByRole('button', { name: 'Speichern' }).click();
  await expect(row().getByRole('alert')).toHaveText(
    'Der letzte Admin kann die Rolle Admin nicht abgeben.',
  );

  await page.reload();
  await expect(role('Admin')).toBeChecked();
  await expect(role('Geschäftsführung')).toBeChecked({ checked: management });

  expect(problems).toEqual([]);
});
