import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  EXPORT_ACCOUNT_FIELDS,
  exportFileName,
  monthLabel,
  monthsUpTo,
  type AccountingExport,
  type ExportSettings,
} from '../../accountingExport';
import { useApi } from '../../api/ApiProvider';
import { ApiError } from '../../api/errors';
import {
  useAccountingExports,
  useCreateAccountingExport,
  useExportSettings,
  useMe,
  usePendingExport,
  useSaveExportSettings,
} from '../../api/queries';
import { DownloadButton } from '../../components/DownloadButton';
import { TextField } from '../../components/fields';
import { hasRole } from '../../roles';
import { viennaToday } from '../../viennaTime';

const dateTime = new Intl.DateTimeFormat('de-AT', {
  timeZone: 'Europe/Vienna',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "3 Rechnungen, 1 Zahlung, davon 1 Nachtrag" */
function contents(item: { invoiceCount: number; paymentCount: number; lateCount: number }) {
  const parts = [
    count(item.invoiceCount, 'Rechnung', 'Rechnungen'),
    count(item.paymentCount, 'Zahlung', 'Zahlungen'),
  ].join(', ');
  return item.lateCount > 0
    ? `${parts}, davon ${count(item.lateCount, 'Nachtrag', 'Nachträge')}`
    : parts;
}

function ExportZip({ item }: { item: AccountingExport }) {
  const api = useApi();
  return (
    <DownloadButton
      label={`ZIP ${monthLabel(item.month)}`}
      busyLabel="ZIP wird erstellt …"
      failure="Das ZIP konnte nicht erstellt werden. Bitte erneut versuchen."
      fileName={exportFileName(item.month)}
      load={() =>
        api.GET('/accounting-exports/{exportId}/zip', {
          params: { path: { exportId: item.id } },
          parseAs: 'blob',
        })
      }
    />
  );
}

/** Export an den Steuerberater: Monat wählen, übergeben, ZIP herunterladen. */
export function AccountingExportPage() {
  const me = useMe();
  const canCreate = hasRole(me.data?.roles ?? [], 'accounting');
  const months = monthsUpTo(viennaToday(), 25);
  const [month, setMonth] = useState(months[1] ?? '');
  const monthId = useId();
  const pending = usePendingExport(month);
  const exports = useAccountingExports();
  const create = useCreateAccountingExport();
  const [created, setCreated] = useState<AccountingExport | undefined>();

  function submit(event: FormEvent) {
    event.preventDefault();
    setCreated(undefined);
    create.mutate(month, { onSuccess: setCreated });
  }

  const nothing = pending.data && pending.data.invoiceCount + pending.data.paymentCount === 0;

  return (
    <section>
      <div className="page-header">
        <h1>Export an den Steuerberater</h1>
      </div>
      <p className="lead">
        Ein Export übergibt alle Rechnungen, Stornorechnungen und Zahlungen bis zum Ende des Monats,
        die noch nicht übergeben sind. Was nachträglich mit älterem Datum dazukommt, geht als
        Nachtrag mit dem nächsten Export. Das ZIP enthält die BMD-Buchungsdatei, das
        Rechnungsausgangsbuch, die Zahlungen und alle Rechnungen als PDF.
      </p>
      <form className="form" aria-label="Export erstellen" onSubmit={submit}>
        <div className="field field-narrow">
          <label htmlFor={monthId}>Monat</label>
          <select
            id={monthId}
            value={month}
            onChange={(event) => {
              setMonth(event.target.value);
              setCreated(undefined);
              create.reset();
            }}
          >
            {months.map((value) => (
              <option key={value} value={value}>
                {monthLabel(value)}
              </option>
            ))}
          </select>
        </div>
        {pending.isPending && <p role="status">Wird gezählt …</p>}
        {pending.isError && (
          <p className="notice" role="alert">
            Es konnte nicht gezählt werden, was offen ist.
          </p>
        )}
        {pending.data && (
          <p role="status" aria-label="Noch nicht übergeben">
            {nothing
              ? `Bis Ende ${monthLabel(month)} ist alles übergeben.`
              : `Noch nicht übergeben bis Ende ${monthLabel(month)}: ${contents(pending.data)}.`}
          </p>
        )}
        {create.isError && (
          <p className="notice" role="alert">
            {create.error instanceof ApiError &&
            (create.error.status === 409 || create.error.status === 400)
              ? (create.error.problem?.errors?.[0]?.detail ??
                create.error.problem?.detail ??
                'Das ist nicht möglich.')
              : 'Der Export hat nicht geklappt. Bitte erneut versuchen.'}
          </p>
        )}
        {created && (
          <div className="notice" role="status" aria-label="Export erstellt">
            <p>
              Export {monthLabel(created.month)} erstellt: {contents(created)}. Bitte das ZIP
              herunterladen und dem Steuerberater schicken.
            </p>
            <ExportZip item={created} />
          </div>
        )}
        {canCreate && (
          <div className="form-actions">
            <button
              type="submit"
              className="button-primary"
              disabled={create.isPending || !pending.data || nothing}
            >
              Export {monthLabel(month)} erstellen
            </button>
          </div>
        )}
      </form>

      <h2>Bisherige Exporte</h2>
      {exports.isPending && <p role="status">Exporte werden geladen …</p>}
      {exports.isError && (
        <p className="notice" role="alert">
          Die Exporte konnten nicht geladen werden.
        </p>
      )}
      {exports.data && exports.data.items.length === 0 && <p>Noch kein Export.</p>}
      {exports.data && exports.data.items.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Monat</th>
              <th scope="col">Inhalt</th>
              <th scope="col">Erstellt</th>
              <th scope="col">Datei</th>
            </tr>
          </thead>
          <tbody>
            {exports.data.items.map((item) => (
              <tr key={item.id}>
                <th scope="row">{monthLabel(item.month)}</th>
                <td>{contents(item)}</td>
                <td>
                  {dateTime.format(new Date(item.createdAt))}, {item.createdBy}
                </td>
                <td>
                  <ExportZip item={item} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Admin-Portal: Konten und Steuercodes für die BMD-Buchungsdatei. */
export function ExportSettingsPage() {
  const settings = useExportSettings();
  const save = useSaveExportSettings();
  const [values, setValues] = useState<Partial<ExportSettings>>({});
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (settings.data) setValues(settings.data);
  }, [settings.data]);

  const errors =
    save.error instanceof ApiError && save.error.status === 400
      ? Object.fromEntries(
          (save.error.problem?.errors ?? []).map((error) => [error.pointer, error.detail]),
        )
      : {};

  function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const body = Object.fromEntries(
      EXPORT_ACCOUNT_FIELDS.map(([key]) => [key, (values[key] ?? '').trim()]),
    ) as unknown as ExportSettings;
    save.mutate(body, { onSuccess: () => setSaved(true) });
  }

  return (
    <section>
      <div className="page-header">
        <h1>Konten für den Export</h1>
      </div>
      <p className="lead">
        Konten und Steuercodes, mit denen die BMD-Buchungsdatei für den Steuerberater entsteht. Alle
        Kunden laufen über ein Sammelkonto, der Kundenname steht im Buchungstext. Die Werte bitte
        mit dem Steuerberater abstimmen. Änderungen gelten für Exporte, die danach entstehen.
      </p>
      {settings.isPending && <p role="status">Einstellungen werden geladen …</p>}
      {settings.isError && (
        <p className="notice" role="alert">
          Die Einstellungen konnten nicht geladen werden.
        </p>
      )}
      {settings.data && (
        <form className="form" aria-label="Konten für den Export" onSubmit={submit} noValidate>
          {save.isError && !(save.error instanceof ApiError && save.error.status === 400) && (
            <p className="notice" role="alert">
              Speichern hat nicht geklappt. Bitte erneut versuchen.
            </p>
          )}
          {saved && (
            <p className="notice" role="status">
              Gespeichert.
            </p>
          )}
          {EXPORT_ACCOUNT_FIELDS.map(([key, label, hint]) => (
            <TextField
              key={key}
              className="field-narrow"
              label={label}
              hint={hint}
              value={values[key] ?? ''}
              onChange={(value) => {
                setSaved(false);
                setValues((current) => ({ ...current, [key]: value }));
              }}
              error={errors[`/${key}`]}
            />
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
