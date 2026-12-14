import { expect, test } from '@playwright/test';
import { collectProblems, ensureDefaultLegalEntity, ensureRole, signIn } from './helpers';

test('Admin trägt Umsatz außerhalb des CRM ein, die Startseite zeigt den Jahresumsatz', async ({
  page,
}) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Buchhaltung');
  await ensureDefaultLegalEntity(page);
  const year = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' })
    .format(new Date())
    .slice(0, 4);

  const standard = page
    .getByRole('row')
    .filter({ has: page.getByText('Standard', { exact: true }) });
  const link = standard.getByRole('link').first();
  const name = (await link.textContent()) ?? '';
  await link.click();

  const section = page.getByRole('region', { name: 'Umsatz außerhalb des CRM' });
  const form = section.getByRole('form', { name: 'Umsatz außerhalb eintragen' });
  const save = async (amount: string) => {
    await form.getByRole('spinbutton', { name: 'Jahr' }).fill(year);
    await form.getByRole('textbox', { name: 'Betrag (€)' }).fill(amount);
    await form.getByRole('button', { name: 'Umsatz speichern' }).click();
    await expect(form.getByText(`Umsatz außerhalb des CRM ${year} gespeichert.`)).toBeVisible();
  };
  await expect(form.getByRole('spinbutton', { name: 'Jahr' })).toHaveValue(year);
  await form.getByRole('textbox', { name: 'Notiz' }).fill('Testumsatz vor dem CRM');
  await save('1.234,50');
  await expect(
    section.getByRole('row').filter({ has: page.getByRole('rowheader', { name: year }) }),
  ).toContainText('1.234,50 €Testumsatz vor dem CRM');

  // Die Startseite zeigt den Jahresumsatz gegen die Grenze
  await page.getByRole('link', { name: 'KanalMax CRM' }).click();
  const card = page.getByRole('region', { name: 'Kleinunternehmergrenze' });
  await expect(card.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(card.getByRole('meter', { name: `Jahresumsatz ${name}` })).toBeVisible();
  await expect(card).toContainText('außerhalb des CRM 1.234,50 €');

  // Zurück auf 0, damit der Test wiederholbar bleibt
  await page.goBack();
  await save('0');
  await expect(
    section.getByRole('row').filter({ has: page.getByRole('rowheader', { name: year }) }),
  ).toContainText('0,00 €');

  expect(problems).toEqual([]);
});
