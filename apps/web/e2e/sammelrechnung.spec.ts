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

test('Buchhaltung stellt für einen Kunden mit Sammelrechnung die Rechnung des Monats aus', async ({
  page,
}) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Dispatcher');
  await ensureRole(page, 'Techniker');
  await ensureRole(page, 'Buchhaltung');
  await ensureDefaultLegalEntity(page);
  await createWebsitePriceList(page);
  const lastName = `Verwaltung${Date.now()}`;
  const email = `verwaltung.${Date.now()}@example.test`;
  const jobNumber = await createJobForNewCustomer(page, lastName, { email, collective: true });

  // Einsatz planen und abrechnen: Montag 08:05 bis 09:10, 28 km = 310,90 €
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await page.getByRole('checkbox', { name: displayName }).check();
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await page.getByRole('button', { name: 'Abrechnung erfassen' }).click();
  const form = page.getByRole('form', { name: 'Abrechnung erfassen' });
  await form.getByLabel('Arbeitsbeginn Tag').fill('2026-12-14');
  await form.getByLabel('Arbeitsbeginn Uhrzeit').fill('08:05');
  await form.getByLabel('Arbeitsende Tag').fill('2026-12-14');
  await form.getByLabel('Arbeitsende Uhrzeit').fill('09:10');
  await form.getByLabel(/^Kilometer/).fill('28');
  await form.getByRole('button', { name: 'Abrechnung speichern' }).click();
  const billing = page.getByRole('region', { name: 'Abrechnung' });
  await expect(billing.getByText('310,90 €')).toBeVisible();

  // Keine Einzelrechnung, außer als Ausnahme der Buchhaltung
  await expect(billing.getByText(/^Kommt in die Sammelrechnung seines Monats/)).toBeVisible();
  await expect(billing.getByRole('button', { name: 'Rechnung erstellen' })).toHaveCount(0);
  await expect(billing.getByRole('button', { name: 'Einzelrechnung ausstellen' })).toBeVisible();

  // Sammelrechnung für Dezember 2026
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Sammelrechnungen' })
    .click();
  await page.getByRole('combobox', { name: 'Monat' }).selectOption('2026-12');
  const card = page.getByRole('region', { name: new RegExp(`^${lastName}`) });
  await expect(card.getByRole('row').filter({ hasText: jobNumber })).toContainText('310,90 €');
  await card.getByRole('button', { name: 'Sammelrechnung ausstellen' }).click();
  await card.getByRole('button', { name: 'Ausstellen' }).click();
  const issued = page.getByRole('status', { name: 'Ausgestellt' });
  const link = issued.getByRole('link', { name: /^Sammelrechnung \d{4}-\d{4}$/ });
  await expect(link).toBeVisible();
  await expect(card).toHaveCount(0);
  const title = (await link.textContent()) ?? '';

  // Die Rechnung mit Abschnitt je Einsatz
  await link.click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText('Dezember 2026', { exact: true })).toBeVisible();
  const section = page.getByRole('rowgroup', { name: 'Einsatz am 14.12.2026' });
  await expect(section).toContainText(`Auftrag ${jobNumber}`);
  await expect(section).toContainText('Zwischensumme netto310,90 €');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF herunterladen' }).click();
  expect((await download).suggestedFilename()).toBe(`${title.replace(' ', '-')}.pdf`);

  // Per E-Mail an den Kunden (im Test an eine Attrappe von Microsoft 365)
  const mails = page.getByRole('region', { name: 'E-Mail-Versand' });
  await expect(mails.getByRole('listitem')).toContainText(`Gesendet Sammelrechnung an ${email}`, {
    timeout: 30_000,
  });

  // Der Einsatz zeigt seine Rechnung
  await section.getByRole('link', { name: `Auftrag ${jobNumber}` }).click();
  await expect(
    page.getByRole('region', { name: 'Abrechnung' }).getByRole('link', {
      name: title.replace('Sammelrechnung', 'Rechnung'),
    }),
  ).toBeVisible();

  expect(problems).toEqual([]);
});
