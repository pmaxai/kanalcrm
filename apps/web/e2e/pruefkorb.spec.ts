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

test('Eine Rechnung mit freier Position wartet im Prüfkorb und wird nach Freigabe ausgestellt', async ({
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

  // Prüfregeln: freie Positionen halten zurück, Schwellwert 400 €
  await nav.getByRole('link', { name: 'Prüfregeln' }).click();
  await page.getByRole('checkbox', { name: 'Freie Positionen mit Preis von Hand' }).check();
  await page.getByRole('textbox', { name: 'Schwellwert brutto (€)' }).fill('400,00');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Gespeichert.')).toBeVisible();

  const lastName = `Prüfkundin${Date.now()}`;
  await createJobForNewCustomer(page, lastName);
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await page.getByRole('checkbox', { name: displayName }).check();
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await page.getByRole('button', { name: 'Abrechnung erfassen' }).click();
  const form = page.getByRole('form', { name: 'Abrechnung erfassen' });
  await form.getByLabel('Arbeitsbeginn Tag').fill('2026-12-14');
  await form.getByLabel('Arbeitsbeginn Uhrzeit').fill('08:00');
  await form.getByLabel('Arbeitsende Tag').fill('2026-12-14');
  await form.getByLabel('Arbeitsende Uhrzeit').fill('08:30');
  await form.getByLabel(/^Kilometer/).fill('10');
  await form.getByRole('button', { name: 'Freie Position hinzufügen' }).click();
  const item = form.getByRole('group', { name: 'Freie Position 1' });
  await item.getByRole('textbox', { name: 'Text' }).fill('Siphon');
  await item.getByRole('textbox', { name: 'Einzelpreis (€)' }).fill('12,90');
  await form.getByRole('button', { name: 'Abrechnung speichern' }).click();

  const billing = page.getByRole('region', { name: 'Abrechnung' });
  await billing.getByRole('button', { name: 'Rechnung erstellen' }).click();
  await billing.getByRole('button', { name: 'Ausstellen' }).click();
  await expect(billing.getByRole('link', { name: 'Rechnungsentwurf im Prüfkorb' })).toBeVisible();
  await expect(
    page.getByText('Rechnung in den Prüfkorb (Freie Positionen mit Preis von Hand)'),
  ).toBeVisible();

  // Im Prüfkorb freigeben
  await nav.getByRole('link', { name: 'Prüfkorb' }).click();
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: lastName }) });
  await expect(row).toContainText('Freie Positionen mit Preis von Hand');
  await expect(row).toContainText('197,90 €');
  await row.getByRole('link', { name: lastName }).click();
  await expect(page.getByRole('heading', { name: 'Rechnungsentwurf', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Freigeben und ausstellen' }).click();
  await expect(
    page.getByRole('heading', { name: /^Rechnung \d{4}-\d{4}$/, level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'PDF herunterladen' })).toBeVisible();

  await nav.getByRole('link', { name: 'Prüfkorb' }).click();
  await expect(page.getByRole('link', { name: lastName })).toHaveCount(0);

  expect(problems).toEqual([]);
});
