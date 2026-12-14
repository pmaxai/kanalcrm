import { expect, test } from '@playwright/test';
import {
  collectProblems,
  createJobForNewCustomer,
  createWebsitePriceList,
  displayName,
  ensureDefaultLegalEntity,
  ensureRole,
  signIn,
} from './helpers';

test('Büro erfasst den Versicherungsfall, die Rechnung nennt die Schadendaten', async ({
  page,
}) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Dispatcher');
  await ensureRole(page, 'Techniker');
  await ensureRole(page, 'Buchhaltung');
  await ensureDefaultLegalEntity(page);
  await createWebsitePriceList(page);
  const nav = page.getByRole('navigation', { name: 'Bereiche' });

  // Versicherer anlegen
  const insurer = `Testversicherung ${Date.now()} AG`;
  await nav.getByRole('link', { name: 'Versicherer' }).click();
  await page.getByRole('link', { name: 'Neuer Versicherer' }).click();
  const form = page.getByRole('form', { name: 'Versicherer' });
  await form.getByRole('textbox', { name: 'Name' }).fill(insurer);
  await form
    .getByRole('textbox', { name: 'Schadenpostfach' })
    .fill('schaden@versicherung.example.test');
  await form.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('rowheader', { name: insurer })).toBeVisible();

  // Versicherungsfall am Auftrag, Versicherungsnehmer ist die Auftraggeberin
  const lastName = `Versichert${Date.now()}`;
  await createJobForNewCustomer(page, lastName);
  const claim = page.getByRole('region', { name: 'Versicherungsfall' });
  await claim.getByRole('button', { name: 'Versicherungsfall erfassen' }).click();
  await claim.getByRole('combobox', { name: 'Versicherer' }).selectOption({ label: insurer });
  await claim.getByRole('textbox', { name: 'Polizzennummer' }).fill('P-123');
  await claim.getByRole('textbox', { name: 'Schadennummer' }).fill('S-456');
  await claim.getByLabel('Schadendatum').fill('2026-12-10');
  await expect(claim.getByRole('group', { name: 'Versicherungsnehmer' })).toContainText(lastName);
  await claim.getByRole('button', { name: 'Versicherungsfall speichern' }).click();
  await expect(claim.getByText('S-456')).toBeVisible();
  await expect(
    page.getByText(`Versicherungsfall bei ${insurer} erfasst oder geändert`),
  ).toBeVisible();

  // Einsatz abrechnen und Rechnung ausstellen
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await page.getByRole('checkbox', { name: displayName }).check();
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await page.getByRole('button', { name: 'Abrechnung erfassen' }).click();
  const billingForm = page.getByRole('form', { name: 'Abrechnung erfassen' });
  await billingForm.getByLabel('Arbeitsbeginn Tag').fill('2026-12-14');
  await billingForm.getByLabel('Arbeitsbeginn Uhrzeit').fill('08:05');
  await billingForm.getByLabel('Arbeitsende Tag').fill('2026-12-14');
  await billingForm.getByLabel('Arbeitsende Uhrzeit').fill('09:10');
  await billingForm.getByLabel(/^Kilometer/).fill('28');
  await billingForm.getByRole('button', { name: 'Abrechnung speichern' }).click();
  const billing = page.getByRole('region', { name: 'Abrechnung' });
  await billing.getByRole('button', { name: 'Rechnung erstellen' }).click();
  await billing.getByRole('button', { name: 'Ausstellen' }).click();
  await billing.getByRole('link', { name: /^Rechnung \d{4}-\d{4}$/ }).click();

  await expect(page.getByText('Versicherungsfall', { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      `${insurer}, Polizzennummer P-123, Schadennummer S-456, Schadendatum 10.12.2026, Versicherungsnehmer ${lastName}`,
    ),
  ).toBeVisible();

  expect(problems).toEqual([]);
});
