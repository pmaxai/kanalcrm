import { expect, test } from '@playwright/test';
import {
  collectProblems,
  createJobForNewCustomer,
  displayName,
  ensureDefaultLegalEntity,
  ensureRole,
  signIn,
} from './helpers';

// Der ganze Tag ohne Scrollen: Playwright scrollt sonst mitten im Ziehen, und der Browser bricht ab.
test.use({ viewport: { width: 1400, height: 1800 } });

test('Dispatcher zieht einen Auftrag in den Plan und verschiebt den Einsatz', async ({ page }) => {
  const problems = collectProblems(page);
  await signIn(page);
  await ensureRole(page, 'Dispatcher');
  await ensureRole(page, 'Techniker');
  await ensureDefaultLegalEntity(page);
  const stamp = Date.now();
  const number = await createJobForNewCustomer(page, `Plankundin${stamp}`);
  // Ein eigener Tag pro Lauf, damit sich Wiederholungen nicht in die Quere kommen.
  const day = new Date(Date.UTC(2030, 0, 1) + (Math.floor(stamp / 1000) % 3000) * 86_400_000)
    .toISOString()
    .slice(0, 10);

  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'Disposition' })
    .click();
  await page.getByLabel('Datum').fill(day);
  const unplanned = page.getByRole('list', { name: 'Ohne Einsatz' });
  const job = unplanned
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name: number, exact: true }) });

  // Auftrag in den Plan ziehen
  await job.dragTo(page.getByTestId(`slot ${displayName} 09:00`));
  const card = (range: string) =>
    page.getByRole('article', { name: `Einsatz ${number}, ${range}, ${displayName}` });
  await expect(card('09:00–10:00')).toBeVisible();
  await expect(job).toHaveCount(0);

  // Einsatz auf eine andere Zeit ziehen
  await card('09:00–10:00').dragTo(page.getByTestId(`slot ${displayName} 11:30`));
  await expect(card('11:30–12:30')).toBeVisible();

  // Ohne Maus verschieben
  await card('11:30–12:30').getByRole('button', { name: 'Verschieben' }).click();
  const form = page.getByRole('form', { name: `Einsatz ${number} verschieben` });
  await form.getByRole('combobox', { name: 'Beginn' }).selectOption('14:00');
  await form.getByRole('button', { name: 'Verschieben' }).click();
  await expect(card('14:00–15:00')).toBeVisible();
  await expect(form).toHaveCount(0);

  // Die Woche zeigt den Einsatz am richtigen Tag
  await page.getByRole('button', { name: 'Woche', exact: true }).click();
  await expect(
    page
      .getByTestId(`day ${displayName} ${day}`)
      .getByRole('article', { name: new RegExp(number) }),
  ).toBeVisible();

  // Der Auftrag ist geplant, der Verlauf zeigt die Verschiebung
  await card('14:00–15:00').getByRole('link', { name: number }).click();
  await expect(page.getByText('Geplant', { exact: true })).toBeVisible();
  await expect(
    page.getByText(/Einsatz geändert \(Beginn\), jetzt .*, 14:00$/).first(),
  ).toBeVisible();

  expect(problems).toEqual([]);
});
