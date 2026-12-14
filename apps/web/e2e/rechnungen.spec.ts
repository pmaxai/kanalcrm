import { readFileSync } from 'node:fs';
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

test('Büro stellt aus der Abrechnung eine Rechnung aus, der Auftrag wird verrechnet', async ({
  page,
}) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Dispatcher');
  await ensureRole(page, 'Techniker');
  await ensureRole(page, 'Buchhaltung');
  await ensureDefaultLegalEntity(page);
  await createWebsitePriceList(page);
  const lastName = `Rechnungskundin${Date.now()}`;
  const email = `kundin.${Date.now()}@example.test`;
  const jobNumber = await createJobForNewCustomer(page, lastName, { email });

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

  // Ausstellen mit Rückfrage
  await billing.getByRole('button', { name: 'Rechnung erstellen' }).click();
  await billing.getByRole('button', { name: 'Ausstellen' }).click();
  const invoiceLink = billing.getByRole('link', { name: /^Rechnung \d{4}-\d{4}$/ });
  await expect(invoiceLink).toBeVisible();
  await expect(billing.getByRole('button', { name: 'Abrechnung ändern' })).toHaveCount(0);
  const invoiceNumber = ((await invoiceLink.textContent()) ?? '').replace('Rechnung ', '');
  await expect(page.getByText(`Rechnung ${invoiceNumber} ausgestellt`)).toBeVisible();

  // Erledigt: jeder abgerechnete Einsatz hat eine Rechnung, also verrechnet
  await page.getByRole('button', { name: 'Als erledigt markieren' }).click();
  await expect(page.getByText('Verrechnet', { exact: true })).toBeVisible();
  await expect(
    page.getByText(/Status Erledigt → Verrechnet \(Grund: Alle Einsätze verrechnet\)/),
  ).toBeVisible();

  // Die Rechnung mit allen festgeschriebenen Angaben
  await invoiceLink.click();
  await expect(
    page.getByRole('heading', { name: `Rechnung ${invoiceNumber}`, level: 1 }),
  ).toBeVisible();
  await expect(page.getByText(lastName)).toBeVisible();
  await expect(page.getByRole('link', { name: jobNumber })).toBeVisible();
  await expect(
    page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Gesamtbetrag' }) }),
  ).toContainText('310,90 €');
  await expect(
    page.getByText('Umsatzsteuerbefreit – Kleinunternehmer gem. § 6 Abs. 1 Z 27 UStG'),
  ).toBeVisible();
  await expect(page.getByText(/IBAN AT61 1904 3002 3457 3201/)).toBeVisible();

  // Automatisch per E-Mail an den Kunden: Der Worker schickt sie über Microsoft 365 (im Test eine Attrappe).
  const mails = page.getByRole('region', { name: 'E-Mail-Versand' });
  await expect(mails.getByRole('listitem')).toHaveCount(1);
  await expect(mails.getByRole('listitem')).toContainText(`Gesendet Rechnung an ${email} – am `, {
    timeout: 30_000,
  });

  // Mahnsperre setzen und wieder aufheben
  const dunning = page.getByRole('region', { name: 'Mahnungen' });
  await dunning.getByRole('button', { name: 'Mahnsperre setzen' }).click();
  const until = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(
    new Date(Date.now() + 10 * 86_400_000),
  );
  await dunning.getByRole('textbox', { name: /^Grund/ }).fill('Kunde reklamiert');
  await dunning.getByLabel('Gesperrt bis').fill(until);
  await dunning.getByRole('button', { name: 'Mahnsperre speichern' }).click();
  await expect(dunning.getByText(/^Mahnsperre bis .*: Kunde reklamiert/)).toBeVisible();
  await dunning.getByRole('button', { name: 'Mahnsperre aufheben' }).click();
  await expect(dunning.getByRole('button', { name: 'Mahnsperre setzen' })).toBeVisible();

  // Zahlungseingänge: erst eine Teilzahlung, dann der Rest
  const payments = page.getByRole('region', { name: 'Zahlungen' });
  await expect(payments).toContainText('Offen');
  await payments.getByRole('button', { name: 'Zahlung erfassen' }).click();
  const paymentForm = payments.getByRole('form', { name: 'Zahlung erfassen' });
  await expect(paymentForm.getByRole('textbox', { name: 'Betrag (€)' })).toHaveValue('310,90');
  await paymentForm.getByRole('textbox', { name: 'Betrag (€)' }).fill('100,00');
  await paymentForm.getByRole('textbox', { name: /^Notiz/ }).fill('Anzahlung bar');
  await paymentForm.getByRole('button', { name: 'Zahlung speichern' }).click();
  await expect(payments).toContainText('Teilweise bezahlt');
  await expect(payments).toContainText('offen 210,90 €');
  await payments.getByRole('button', { name: 'Zahlung erfassen' }).click();
  await paymentForm.getByRole('button', { name: 'Zahlung speichern' }).click();
  await expect(payments.getByText('Bezahlt', { exact: true })).toBeVisible();
  await expect(payments.getByRole('row')).toHaveCount(3);

  // Das PDF zum Herunterladen, z. B. für den Postweg
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF herunterladen' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`Rechnung-${invoiceNumber}.pdf`);
  const file = await download.path();
  expect(readFileSync(file).subarray(0, 5).toString()).toBe('%PDF-');

  // In der Rechnungsliste
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Rechnungen', exact: true })
    .click();
  await expect(
    page
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: invoiceNumber, exact: true }) }),
  ).toContainText('310,90 €');

  // Storno: eigene Rechnung mit eigener Nummer, danach ist die Abrechnung wieder frei
  await page.getByRole('link', { name: invoiceNumber, exact: true }).click();
  await page.getByRole('button', { name: 'Stornieren' }).click();
  await page.getByRole('textbox', { name: 'Grund des Stornos' }).fill('Falsche Kilometer');
  await page.getByRole('button', { name: 'Stornorechnung ausstellen' }).click();
  await expect(
    page.getByRole('heading', { name: /^Stornorechnung \d{4}-\d{4}$/, level: 1 }),
  ).toBeVisible();
  await expect(page.getByText(`Hebt Rechnung ${invoiceNumber} vom`)).toBeVisible();
  await expect(
    page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Gesamtbetrag' }) }),
  ).toContainText('−310,90 €');
  await expect(
    page.getByRole('region', { name: 'E-Mail-Versand' }).getByRole('listitem'),
  ).toContainText(`an ${email}`);

  await page.getByRole('link', { name: jobNumber }).click();
  await expect(page.getByText('Erledigt', { exact: true })).toBeVisible();
  await expect(
    page.getByText(`Zahlung 210,90 € zu Rechnung ${invoiceNumber} erfasst`),
  ).toBeVisible();
  await expect(page.getByText(`Mahnsperre zu Rechnung ${invoiceNumber} aufgehoben`)).toBeVisible();
  await expect(
    page.getByText(
      new RegExp(
        `Rechnung ${invoiceNumber} storniert mit Stornorechnung .* \\(Grund: Falsche Kilometer\\)`,
      ),
    ),
  ).toBeVisible();
  const again = page.getByRole('region', { name: 'Abrechnung' });
  await expect(again.getByRole('button', { name: 'Abrechnung ändern' })).toBeVisible();
  await expect(again.getByRole('button', { name: 'Rechnung erstellen' })).toBeVisible();

  // Export an den Steuerberater: der laufende Monat mit Rechnung, Storno und beiden Zahlungen
  const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' })
    .format(new Date())
    .slice(0, 7);
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Export', exact: true })
    .click();
  await page.getByRole('combobox', { name: 'Monat' }).selectOption(month);
  await expect(page.getByLabel('Noch nicht übergeben')).toContainText(/\d+ Rechnungen/);
  await page.getByRole('button', { name: /^Export .* erstellen$/ }).click();
  const created = page.getByRole('status', { name: 'Export erstellt' });
  await expect(created).toBeVisible();
  const zipping = page.waitForEvent('download');
  await created.getByRole('button', { name: /^ZIP / }).click();
  const zip = await zipping;
  expect(zip.suggestedFilename()).toBe(`Export-Steuerberater-${month}.zip`);
  // Dateinamen stehen im ZIP unkomprimiert; den Inhalt prüfen die Tests der API.
  const archive = readFileSync(await zip.path());
  expect(archive.subarray(0, 2).toString()).toBe('PK');
  for (const name of [
    `BMD-Buchungen-${month}.csv`,
    `Rechnungsausgangsbuch-${month}.csv`,
    `Belege/Rechnung-${invoiceNumber}.pdf`,
  ]) {
    expect(archive.includes(name)).toBe(true);
  }
  await expect(page.getByLabel('Noch nicht übergeben')).toHaveText(/ist alles übergeben\.$/);

  // Übergebene Zahlungen bleiben stehen
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Rechnungen', exact: true })
    .click();
  await page.getByRole('link', { name: invoiceNumber, exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Zahlungen' }).getByText('An Steuerberater übergeben'),
  ).toHaveCount(2);
  await expect(
    page.getByRole('region', { name: 'Zahlungen' }).getByRole('button', { name: /entfernen$/ }),
  ).toHaveCount(0);

  expect(problems).toEqual([]);
});
