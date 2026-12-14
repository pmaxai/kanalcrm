import { expect, test } from '@playwright/test';
import {
  collectProblems,
  createJobForNewCustomer,
  displayName,
  ensureDefaultLegalEntity,
  ensureRole,
  signIn,
} from './helpers';

test('Dispatcher plant Einsätze mit Team-Vorlage, sieht Überschneidungen und sagt ab', async ({
  page,
}) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Dispatcher');
  await ensureRole(page, 'Techniker');
  await ensureDefaultLegalEntity(page);
  const nav = page.getByRole('navigation', { name: 'Bereiche' });
  const stamp = Date.now();
  const teamName = `Team ${stamp}`;

  // Team im Admin-Portal anlegen
  await nav.getByRole('link', { name: 'Teams' }).click();
  await page.getByRole('button', { name: 'Neues Team' }).click();
  await page.getByRole('textbox', { name: 'Name des Teams', exact: true }).fill(teamName);
  await page.getByRole('checkbox', { name: displayName }).check();
  await page
    .getByRole('combobox', { name: 'Standard-Einsatzleiter' })
    .selectOption({ label: displayName });
  await page.getByRole('button', { name: 'Team speichern' }).click();
  await expect(page.getByRole('rowheader', { name: teamName })).toBeVisible();

  // Erster Auftrag: Einsatz mit dem Team als Vorlage
  const customerEmail = `kundin.${stamp}@example.test`;
  const contactEmail = `huber.${stamp}@example.test`;
  const first = await createJobForNewCustomer(page, `Einsatzkundin${stamp}`, {
    email: customerEmail,
    siteContact: { name: 'Hausbesorger Huber', email: contactEmail },
  });
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await page.getByLabel('Datum').fill('2027-03-15');
  await page.getByRole('combobox', { name: 'Beginn' }).selectOption('08:00');
  await page.getByRole('combobox', { name: 'Dauer' }).selectOption({ label: '1:30 h' });
  await page.getByRole('combobox', { name: 'Team als Vorlage' }).selectOption({ label: teamName });
  await expect(page.getByRole('checkbox', { name: displayName })).toBeChecked();
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await expect(page.getByText('Mo., 15.03.2027, 08:00–09:30')).toBeVisible();
  await expect(page.getByText(`${displayName} (Einsatzleiter)`)).toBeVisible();
  await expect(page.getByText('Geplant', { exact: true })).toBeVisible();
  await expect(page.getByText('Einsatz geplant für Mo., 15.03.2027, 08:00')).toBeVisible();

  // Terminbestätigung an Auftraggeberin und Ansprechpartner vor Ort, je eine eigene E-Mail
  const mails = page.getByRole('region', { name: 'E-Mails' });
  await expect(mails.getByRole('listitem')).toHaveCount(2);
  await expect(mails).toContainText(`Wartet auf Versand Terminbestätigung an ${customerEmail}`);
  await expect(mails).toContainText(`Wartet auf Versand Terminbestätigung an ${contactEmail}`);
  await expect(page.getByText(`Terminbestätigung per E-Mail an ${contactEmail}`)).toBeVisible();

  // Zweiter Auftrag zur selben Zeit: Warnung, aber erlaubt
  await createJobForNewCustomer(page, `Nachbarin${stamp}`);
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await page.getByLabel('Datum').fill('2027-03-15');
  await page.getByRole('combobox', { name: 'Beginn' }).selectOption('09:00');
  await page.getByRole('checkbox', { name: displayName }).check();
  await page.getByRole('button', { name: 'Einsatz planen' }).click();
  await expect(page.getByText('Mo., 15.03.2027, 09:00–10:00')).toBeVisible();
  const warning = page
    .getByRole('status')
    .filter({ hasText: `Überschneidung: ${displayName} hat` })
    .filter({ has: page.getByRole('link', { name: first }) });
  await expect(warning).toContainText('von 08:00 bis 09:30');

  // Absagen mit Grund: der Auftrag ist wieder offen
  await page.getByRole('button', { name: 'Absagen' }).click();
  await page.getByRole('textbox', { name: 'Grund der Absage' }).fill('Termin verschoben');
  await page.getByRole('button', { name: 'Einsatz absagen' }).click();
  await expect(page.getByText('Grund: Termin verschoben', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Einsatz am Mo., 15.03.2027, 09:00 abgesagt (Grund: Termin verschoben)'),
  ).toBeVisible();
  await expect(
    page.getByText('Status Geplant → Offen (Grund: Kein Einsatz mehr geplant)'),
  ).toBeVisible();
  await expect(page.getByText('Offen', { exact: true })).toBeVisible();

  // Team wieder löschen, damit der Test wiederholbar bleibt
  await nav.getByRole('link', { name: 'Teams' }).click();
  const row = page
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: teamName }) });
  await row.getByRole('button', { name: 'Löschen' }).click();
  await row.getByRole('button', { name: 'Löschen bestätigen' }).click();
  await expect(page.getByRole('rowheader', { name: teamName })).toHaveCount(0);

  expect(problems).toEqual([]);
});
