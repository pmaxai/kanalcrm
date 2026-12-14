import { expect, test } from '@playwright/test';
import { collectProblems, signIn } from './helpers';

test('Admin ändert den Text der Terminabsage und setzt ihn auf den Standard zurück', async ({
  page,
}) => {
  const problems = collectProblems(page);
  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Bereiche' })
    .getByRole('link', { name: 'E-Mail-Vorlagen' })
    .click();
  await expect(page.getByRole('heading', { name: 'E-Mail-Vorlagen', level: 1 })).toBeVisible();
  // Im Server-Stack der CI sendet der Worker an eine Attrappe von Microsoft 365.
  await expect(page.getByText(/Der Mailversand ist (eingerichtet|noch nicht)/)).toBeVisible();

  const form = page.getByRole('form', { name: 'Terminabsage' });
  const subject = form.getByRole('textbox', { name: 'Betreff' });
  await expect(subject).toHaveValue('Termin am {datum} abgesagt – Auftrag {auftragsnummer}');
  await expect(form.getByText('Standardtext', { exact: true })).toBeVisible();

  // Ein unbekannter Platzhalter wird abgelehnt.
  await subject.fill('Absage {kunde}');
  await form.getByRole('button', { name: 'Speichern' }).click();
  await expect(form.getByText(/Enthält einen unbekannten Platzhalter/)).toBeVisible();

  await subject.fill('Ihr Termin am {datum} entfällt');
  await form.getByRole('button', { name: 'Speichern' }).click();
  await expect(form.getByText('Gespeichert.')).toBeVisible();
  await page.reload();
  const saved = page.getByRole('form', { name: 'Terminabsage' });
  await expect(saved.getByRole('textbox', { name: 'Betreff' })).toHaveValue(
    'Ihr Termin am {datum} entfällt',
  );
  await expect(saved.getByText('Geändert', { exact: true })).toBeVisible();

  // Zurück auf den Standard, damit der Test wiederholbar bleibt
  await saved.getByRole('button', { name: 'Auf Standard zurücksetzen' }).click();
  await expect(saved.getByRole('textbox', { name: 'Betreff' })).toHaveValue(
    'Termin am {datum} abgesagt – Auftrag {auftragsnummer}',
  );
  await expect(saved.getByText('Standardtext', { exact: true })).toBeVisible();

  expect(problems).toEqual([]);
});
