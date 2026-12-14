import { useEffect, useState, type FormEvent } from 'react';
import { useReviewRules, useSaveReviewRules } from '../api/queries';
import { TextField } from '../components/fields';
import { REVIEW_RULE_LABELS, type ReviewRule } from '../invoices';
import { centsToInput, parseEuro } from '../money';

/** Admin-Portal: wann eine Rechnung in den Prüfkorb geht. */
export function ReviewRulesPage() {
  const rules = useReviewRules();
  const save = useSaveReviewRules();
  const [values, setValues] = useState<ReviewRule[]>([]);
  const [threshold, setThreshold] = useState('');
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!rules.data) return;
    setValues(rules.data.items);
    const amount = rules.data.items.find((rule) => rule.key === 'amount_threshold');
    setThreshold(centsToInput(amount?.thresholdCents ?? 0));
  }, [rules.data]);

  function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const cents = parseEuro(threshold);
    if (cents === undefined) {
      setError('Bitte einen Betrag wie 400,00 eingeben.');
      return;
    }
    setError(undefined);
    save.mutate(
      values.map((rule) =>
        rule.key === 'amount_threshold' ? { ...rule, thresholdCents: cents } : rule,
      ),
      { onSuccess: () => setSaved(true) },
    );
  }

  return (
    <section>
      <div className="page-header">
        <h1>Prüfregeln</h1>
      </div>
      <p className="lead">
        Greift eine eingeschaltete Regel, entsteht die Rechnung ohne Nummer im Prüfkorb. Das Büro
        gibt sie dort frei oder verwirft sie. Änderungen gelten für alle neuen Rechnungen.
      </p>
      {rules.isPending && <p role="status">Prüfregeln werden geladen …</p>}
      {rules.isError && (
        <p role="alert" className="notice">
          Die Prüfregeln konnten nicht geladen werden.
        </p>
      )}
      {values.length > 0 && (
        <form className="form" onSubmit={submit} noValidate>
          {save.isError && (
            <p className="notice" role="alert">
              Speichern hat nicht geklappt. Bitte erneut versuchen.
            </p>
          )}
          {saved && (
            <p className="notice" role="status">
              Gespeichert.
            </p>
          )}
          {values.map((rule) => (
            <div key={rule.key} className="field-row">
              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(event) =>
                    setValues((current) =>
                      current.map((item) =>
                        item.key === rule.key ? { ...item, enabled: event.target.checked } : item,
                      ),
                    )
                  }
                />
                {REVIEW_RULE_LABELS[rule.key]}
              </label>
              {rule.key === 'amount_threshold' && (
                <TextField
                  className="field-narrow"
                  label="Schwellwert brutto (€)"
                  value={threshold}
                  onChange={setThreshold}
                  error={error}
                />
              )}
            </div>
          ))}
          <div className="form-actions">
            <button type="submit" className="button-primary" disabled={save.isPending}>
              Speichern
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
