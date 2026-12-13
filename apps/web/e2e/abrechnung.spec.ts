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

test('Dispatcher erfasst die Abrechnung eines Einsatzes mit Nachtzuschlag', async ({ page }) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Dispatcher');
  await ensureRole(page, 'Techniker');
  await ensureDefaultLegalEntity(page);
  await createWebsitePriceList(page);
  await createJobForNewCustomer(page, `Abrechnungskundin${Date.now()}`);

  // Einsatz planen
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await page.getByRole('checkbox', { name: displayName }).check();
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await expect(page.getByText('Noch keine Abrechnung erfasst.')).toBeVisible();

  // Abrechnung: Montag 19:00 bis 19:50, 25 km, ein Siphon
  await page.getByRole('button', { name: 'Abrechnung erfassen' }).click();
  const form = page.getByRole('form', { name: 'Abrechnung erfassen' });
  await form.getByLabel('Arbeitsbeginn Tag').fill('2026-12-14');
  await form.getByLabel('Arbeitsbeginn Uhrzeit').fill('19:00');
  await form.getByLabel('Arbeitsende Tag').fill('2026-12-14');
  await form.getByLabel('Arbeitsende Uhrzeit').fill('19:50');
  await form.getByLabel(/^Kilometer/).fill('25');
  await form.getByRole('button', { name: 'Freie Position hinzufügen' }).click();
  const item = form.getByRole('group', { name: 'Freie Position 1' });
  await item.getByRole('textbox', { name: 'Text' }).fill('Siphon');
  await item.getByRole('textbox', { name: 'Einzelpreis (€)' }).fill('12,90');
  await form.getByRole('button', { name: 'Abrechnung speichern' }).click();

  // 185,00 + 2 × 34,50 + 5 × 2,80 + 12,90 = 280,90; dazu 70 % Zuschlag = 196,63
  const billing = page.getByRole('region', { name: 'Abrechnung' });
  const amount = (position: string | RegExp) =>
    billing
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: position }) })
      .getByRole('cell')
      .last();
  await expect(amount(/^Einsatz zum Fixpreis/)).toHaveText('185,00 €');
  await expect(amount('Jede weitere angefangene Viertelstunde')).toHaveText('69,00 €');
  await expect(amount(/^Anfahrt über 20 km/)).toHaveText('14,00 €');
  await expect(amount('Siphon')).toHaveText('12,90 €');
  await expect(amount('Zuschlag 70 % (nachts)')).toHaveText('196,63 €');
  await expect(amount('Summe netto')).toHaveText('477,53 €');
  await expect(
    billing.getByText(/Arbeitszeit Mo\., 14\.12\.2026, 19:00–19:50 \(50 Min\.\) · Erfolg · 25 km/),
  ).toBeVisible();
  await expect(page.getByText(/Abrechnung für Einsatz am .* erfasst/)).toBeVisible();

  expect(problems).toEqual([]);
});
