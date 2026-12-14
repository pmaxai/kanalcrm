import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/errors';
import { useExternalRevenues, useSetExternalRevenue } from '../../api/queries';
import { TextField } from '../../components/fields';
import { centsToInput, formatEuro, parseEuro } from '../../money';
import { viennaToday } from '../../viennaTime';

/** Admin-Portal: Umsätze außerhalb des CRM je Jahr, für die Kleinunternehmergrenze. */
export function ExternalRevenues({ legalEntityId }: { legalEntityId: string }) {
  const revenues = useExternalRevenues(legalEntityId);
  const save = useSetExternalRevenue(legalEntityId);
  const currentYear = Number(viennaToday().slice(0, 4));
  const [year, setYear] = useState(String(currentYear));
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<string | undefined>();

  const serverErrors =
    save.error instanceof ApiError && save.error.status === 400
      ? Object.fromEntries(
          (save.error.problem?.errors ?? []).map((error) => [error.pointer, error.detail]),
        )
      : {};
  const errorAt = (pointer: string) => errors[pointer] ?? serverErrors[pointer];

  function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(undefined);
    const found: Record<string, string> = {};
    const chosen = Number(year);
    if (!Number.isInteger(chosen) || chosen < 2000 || chosen > currentYear) {
      found['/year'] = `Bitte ein Jahr von 2000 bis ${currentYear} angeben.`;
    }
    const cents = parseEuro(amount);
    if (cents === undefined) found['/amountCents'] = 'Bitte einen Betrag wie 12.000,00 eingeben.';
    setErrors(found);
    if (Object.keys(found).length > 0 || cents === undefined) return;
    save.mutate(
      { year: chosen, amountCents: cents, note: note.trim() || undefined },
      {
        onSuccess: (result) => {
          setSaved(`Umsatz außerhalb des CRM ${result.year} gespeichert.`);
          setAmount('');
          setNote('');
        },
      },
    );
  }

  return (
    <section aria-label="Umsatz außerhalb des CRM">
      <h2>Umsatz außerhalb des CRM</h2>
      <p>
        Zählt für die Kleinunternehmergrenze zu den Rechnungen aus dem CRM dazu, z. B. Umsätze vor
        dem Start des CRM oder aus anderen Tätigkeiten. Brutto je Kalenderjahr; ein neuer Betrag
        ersetzt den alten.
      </p>
      {revenues.isPending && <p role="status">Umsätze werden geladen …</p>}
      {revenues.isError && (
        <p className="notice" role="alert">
          Die Umsätze konnten nicht geladen werden.
        </p>
      )}
      {revenues.data && revenues.data.items.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Jahr</th>
              <th scope="col">Betrag</th>
              <th scope="col">Notiz</th>
            </tr>
          </thead>
          <tbody>
            {revenues.data.items.map((item) => (
              <tr key={item.year}>
                <th scope="row">{item.year}</th>
                <td>{formatEuro(item.amountCents)}</td>
                <td>{item.note ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form className="form" aria-label="Umsatz außerhalb eintragen" onSubmit={submit} noValidate>
        {saved && (
          <p className="notice" role="status">
            {saved}
          </p>
        )}
        {save.isError && !(save.error instanceof ApiError && save.error.status === 400) && (
          <p className="notice" role="alert">
            Speichern hat nicht geklappt. Bitte erneut versuchen.
          </p>
        )}
        <div className="field-row">
          <TextField
            className="field-narrow"
            label="Jahr"
            type="number"
            value={year}
            onChange={(value) => {
              setYear(value);
              const existing = revenues.data?.items.find((item) => String(item.year) === value);
              if (existing) {
                setAmount(centsToInput(existing.amountCents));
                setNote(existing.note ?? '');
              }
            }}
            error={errorAt('/year')}
          />
          <TextField
            className="field-narrow"
            label="Betrag (€)"
            value={amount}
            onChange={setAmount}
            error={errorAt('/amountCents')}
          />
          <TextField label="Notiz" value={note} onChange={setNote} error={errorAt('/note')} />
        </div>
        <div className="form-actions">
          <button type="submit" className="button-primary" disabled={save.isPending}>
            Umsatz speichern
          </button>
        </div>
      </form>
    </section>
  );
}
