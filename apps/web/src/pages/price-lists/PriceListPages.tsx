import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ApiError } from '../../api/errors';
import {
  useArchivePriceList,
  useCreatePriceList,
  usePriceList,
  usePriceLists,
  useUpdatePriceList,
} from '../../api/queries';
import { CheckboxField, TextField, type FieldErrors } from '../../components/fields';
import { formatDateTime } from '../../format';
import { formatDate } from '../../legalEntities';
import { centsToInput, formatEuro, parseEuro } from '../../money';
import {
  MONEY_FIELDS,
  websitePrices,
  type PriceList,
  type PriceListInput,
  type PriceListPeriod,
} from '../../priceLists';
import { QUARTER_TIMES } from '../../viennaTime';

const BASE = '/admin/preislisten';

type MoneyKey = (typeof MONEY_FIELDS)[number][0];
/** Form state: amounts as typed ("185,00"), everything else as in the contract. */
type PeriodValues = Omit<PriceListPeriod, MoneyKey> & Record<MoneyKey, string>;
interface Values {
  name: string;
  isDefault: boolean;
  periods: PeriodValues[];
}

function toValues(period: PriceListPeriod): PeriodValues {
  const values = { ...period } as unknown as PeriodValues;
  for (const [key] of MONEY_FIELDS) values[key] = centsToInput(period[key]);
  return values;
}

function fromList(list: PriceList): Values {
  return { name: list.name, isDefault: list.isDefault, periods: list.periods.map(toValues) };
}

/** Amounts typed in euros → cents; unreadable amounts become field errors before sending. */
function toInput(values: Values): { input?: PriceListInput; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const periods = values.periods.map((period, index) => {
    const result = { ...period } as unknown as PriceListPeriod;
    for (const [key] of MONEY_FIELDS) {
      const cents = parseEuro(period[key]);
      if (cents === undefined)
        errors[`/periods/${index}/${key}`] = 'Bitte einen Betrag wie 185,00 eingeben.';
      else result[key] = cents;
    }
    return result;
  });
  if (Object.keys(errors).length > 0) return { errors };
  return { input: { name: values.name.trim(), isDefault: values.isDefault, periods }, errors };
}

function serverErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError) || error.status !== 400) return {};
  return Object.fromEntries((error.problem?.errors ?? []).map((e) => [e.pointer, e.detail]));
}

function NumberField({
  label,
  value,
  onChange,
  error,
  unit,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  error?: string | undefined;
  unit: string;
}) {
  return (
    <TextField
      className="field-narrow"
      label={`${label} (${unit})`}
      type="number"
      value={String(value)}
      onChange={(text) => onChange(Number(text))}
      error={error}
    />
  );
}

function TimeSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="field field-narrow">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {QUARTER_TIMES.map((time) => (
          <option key={time} value={time}>
            {time}
          </option>
        ))}
      </select>
    </div>
  );
}

interface FormProps {
  initial: Values;
  pending: boolean;
  error: unknown;
  cancelTo: string;
  onSubmit: (input: PriceListInput) => void;
}

function PriceListForm({ initial, pending, error, cancelTo, onSubmit }: FormProps) {
  const [values, setValues] = useState(initial);
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const errors = { ...serverErrors(error), ...clientErrors };
  const conflict = error instanceof ApiError && error.status === 409;

  const setPeriod = (index: number, patch: Partial<PeriodValues>) =>
    setValues((current) => ({
      ...current,
      periods: current.periods.map((period, i) => (i === index ? { ...period, ...patch } : period)),
    }));

  function submit(event: FormEvent) {
    event.preventDefault();
    const { input, errors: found } = toInput(values);
    setClientErrors(found);
    if (input) onSubmit(input);
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      {(Object.keys(errors).length > 0 || Boolean(error)) && (
        <p className="notice" role="alert">
          {conflict
            ? 'Die Preisliste wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.'
            : Object.keys(errors).length > 0
              ? 'Bitte die markierten Angaben prüfen.'
              : 'Speichern hat nicht geklappt. Bitte erneut versuchen.'}
        </p>
      )}
      <TextField
        label="Name"
        required
        value={values.name}
        onChange={(name) => setValues((current) => ({ ...current, name }))}
        error={errors['/name']}
        hint="Zum Beispiel „Website“ oder „Rahmenvertrag Hausverwaltung“."
      />
      <CheckboxField
        label="Standard-Preisliste für alle Kunden ohne Sonderkondition"
        checked={values.isDefault}
        onChange={(isDefault) => setValues((current) => ({ ...current, isDefault }))}
      />
      <p className="hint">
        Beträge ohne Umsatzsteuer. Welcher Preisstand gilt, entscheidet der Tag, an dem der Auftrag
        angelegt wurde.
      </p>
      {errors['/periods'] && <p className="field-error">{errors['/periods']}</p>}
      {values.periods.map((period, index) => {
        const error = (key: string) => errors[`/periods/${index}/${key}`];
        return (
          <fieldset key={index} className="fieldset">
            <legend>Preisstand {index + 1}</legend>
            <div className="field-row">
              <TextField
                className="field-narrow"
                label="Gültig ab"
                type="date"
                required
                value={period.validFrom}
                onChange={(validFrom) => setPeriod(index, { validFrom })}
                error={error('validFrom')}
              />
            </div>
            <div className="field-row">
              {MONEY_FIELDS.map(([key, label]) => (
                <TextField
                  key={key}
                  className="field-narrow"
                  label={`${label} (€)`}
                  value={period[key]}
                  onChange={(text) => setPeriod(index, { [key]: text })}
                  error={error(key)}
                />
              ))}
            </div>
            <div className="field-row">
              <NumberField
                label="Im Fixpreis enthalten"
                unit="Minuten"
                value={period.includedMinutes}
                onChange={(includedMinutes) => setPeriod(index, { includedMinutes })}
                error={error('includedMinutes')}
              />
              <NumberField
                label="Enthaltene Strecke"
                unit="km"
                value={period.includedKilometers}
                onChange={(includedKilometers) => setPeriod(index, { includedKilometers })}
                error={error('includedKilometers')}
              />
              <NumberField
                label="Zuschlag"
                unit="%"
                value={period.surchargePercent}
                onChange={(surchargePercent) => setPeriod(index, { surchargePercent })}
                error={error('surchargePercent')}
              />
              <TimeSelect
                label="Nachtzeit ab"
                value={period.nightStart}
                onChange={(nightStart) => setPeriod(index, { nightStart })}
              />
              <TimeSelect
                label="Nachtzeit bis"
                value={period.nightEnd}
                onChange={(nightEnd) => setPeriod(index, { nightEnd })}
              />
            </div>
            {values.periods.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setValues((current) => ({
                    ...current,
                    periods: current.periods.filter((_, i) => i !== index),
                  }))
                }
              >
                Preisstand {index + 1} entfernen
              </button>
            )}
          </fieldset>
        );
      })}
      <button
        type="button"
        onClick={() =>
          setValues((current) => {
            const last = current.periods.at(-1);
            const next = last ? { ...last, validFrom: '' } : toValues(websitePrices());
            return { ...current, periods: [...current.periods, next] };
          })
        }
      >
        Preisstand hinzufügen
      </button>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={pending}>
          {pending ? 'Wird gespeichert …' : 'Speichern'}
        </button>
        <Link to={cancelTo}>Abbrechen</Link>
      </div>
    </form>
  );
}

/** Admin-Portal: alle Preislisten, die Standard-Preisliste zuerst. */
export function PriceListListPage() {
  const [includeArchived, setIncludeArchived] = useState(false);
  const lists = usePriceLists(includeArchived);

  return (
    <section>
      <div className="page-header">
        <h1>Preislisten</h1>
        <Link className="button button-primary" to={`${BASE}/neu`}>
          Neue Preisliste
        </Link>
      </div>
      <p className="lead">
        Preise für die Abrechnung der Einsätze, mit Preisständen ab einem Tag. Die
        Standard-Preisliste gilt für alle Kunden ohne Sonderkondition.
      </p>
      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={includeArchived}
          onChange={(event) => setIncludeArchived(event.target.checked)}
        />
        Archivierte zeigen
      </label>
      {lists.isPending && <p role="status">Preislisten werden geladen …</p>}
      {lists.isError && (
        <p role="alert" className="notice">
          Die Preislisten konnten nicht geladen werden. Bitte später erneut versuchen.
        </p>
      )}
      {lists.data && lists.data.items.length === 0 && (
        <p role="status">Noch keine Preisliste angelegt.</p>
      )}
      {lists.data && lists.data.items.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Gilt heute seit</th>
              <th scope="col">Fixpreis</th>
              <th scope="col">Kein Erfolg</th>
              <th scope="col">Viertelstunde</th>
              <th scope="col">Je km</th>
              <th scope="col">Zuschlag</th>
            </tr>
          </thead>
          <tbody>
            {lists.data.items.map((list) => {
              const current = list.currentPeriod;
              return (
                <tr key={list.id}>
                  <th scope="row">
                    <Link to={`${BASE}/${list.id}`}>{list.name}</Link>
                    {list.isDefault && <span className="badge">Standard</span>}
                    {list.archivedAt && <span className="badge">Archiviert</span>}
                  </th>
                  <td>{current ? formatDate(current.validFrom) : 'noch nicht gültig'}</td>
                  <td>{current ? formatEuro(current.flatRateCents) : '–'}</td>
                  <td>{current ? formatEuro(current.noSuccessCents) : '–'}</td>
                  <td>{current ? formatEuro(current.extraQuarterHourCents) : '–'}</td>
                  <td>{current ? formatEuro(current.perKilometerCents) : '–'}</td>
                  <td>{current ? `${current.surchargePercent} %` : '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Unavailable({ error }: { error: unknown }) {
  const missing = error instanceof ApiError && [400, 404].includes(error.status);
  return (
    <section>
      <h1>{missing ? 'Diese Preisliste gibt es nicht' : 'Preisliste nicht verfügbar'}</h1>
      <p role="alert">
        {missing
          ? 'Vielleicht ist der Link veraltet.'
          : 'Die Preisliste konnte nicht geladen werden. Bitte später erneut versuchen.'}
      </p>
      <p>
        <Link to={BASE}>Zur Liste</Link>
      </p>
    </section>
  );
}

export function PriceListPage() {
  const { priceListId = '' } = useParams();
  const list = usePriceList(priceListId);
  const archive = useArchivePriceList(priceListId);

  if (list.isPending) return <p role="status">Preisliste wird geladen …</p>;
  if (list.isError) return <Unavailable error={list.error} />;
  const data = list.data;
  const archived = data.archivedAt !== undefined;

  return (
    <section>
      <p>
        <Link to={BASE}>← Preislisten</Link>
      </p>
      <div className="page-header">
        <div>
          <h1>{data.name}</h1>
          <p className="meta">
            {data.isDefault && <span className="badge">Standard-Preisliste</span>}
            {archived && <span className="badge">Archiviert</span>}
          </p>
        </div>
        <div className="row-actions">
          <Link className="button" to={`${BASE}/${data.id}/bearbeiten`}>
            Bearbeiten
          </Link>
          <button
            type="button"
            disabled={archive.isPending}
            onClick={() => archive.mutate(!archived)}
          >
            {archived ? 'Wiederherstellen' : 'Archivieren'}
          </button>
        </div>
      </div>
      {archive.isError && (
        <p className="notice" role="alert">
          Das hat nicht geklappt. Bitte erneut versuchen.
        </p>
      )}
      {archived && data.archivedAt && (
        <p className="notice" role="status">
          Archiviert am {formatDateTime(data.archivedAt)}.
        </p>
      )}
      <h2>Preisstände</h2>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Gültig ab</th>
            <th scope="col">Fixpreis</th>
            <th scope="col">Kein Erfolg</th>
            <th scope="col">Weitere Viertelstunde</th>
            <th scope="col">Je km</th>
            <th scope="col">Zuschlag</th>
            <th scope="col">Nachtzeit</th>
          </tr>
        </thead>
        <tbody>
          {data.periods.map((period) => (
            <tr key={period.validFrom}>
              <th scope="row">
                {formatDate(period.validFrom)}
                {data.currentPeriod?.validFrom === period.validFrom && (
                  <span className="badge">Aktuell</span>
                )}
              </th>
              <td>
                {formatEuro(period.flatRateCents)}
                <span className="hint">
                  {' '}
                  inkl. {period.includedMinutes} Min. und {period.includedKilometers} km
                </span>
              </td>
              <td>{formatEuro(period.noSuccessCents)}</td>
              <td>{formatEuro(period.extraQuarterHourCents)}</td>
              <td>{formatEuro(period.perKilometerCents)}</td>
              <td>{period.surchargePercent} %</td>
              <td>
                {period.nightStart}–{period.nightEnd} Uhr
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function NewPriceListPage() {
  const navigate = useNavigate();
  const create = useCreatePriceList();
  const existing = usePriceLists(false);
  if (existing.isPending) return <p role="status">Preislisten werden geladen …</p>;
  const hasDefault = existing.data?.items.some((list) => list.isDefault) ?? false;
  return (
    <section>
      <h1>Neue Preisliste</h1>
      <PriceListForm
        initial={{ name: '', isDefault: !hasDefault, periods: [toValues(websitePrices())] }}
        pending={create.isPending}
        error={create.error}
        cancelTo={BASE}
        onSubmit={(input) =>
          create.mutate(input, { onSuccess: (list) => navigate(`${BASE}/${list.id}`) })
        }
      />
    </section>
  );
}

export function EditPriceListPage() {
  const { priceListId = '' } = useParams();
  const navigate = useNavigate();
  const list = usePriceList(priceListId);
  const update = useUpdatePriceList(priceListId);

  if (list.isPending) return <p role="status">Preisliste wird geladen …</p>;
  if (list.isError) return <Unavailable error={list.error} />;
  const { version, name } = list.data;
  return (
    <section>
      <h1>{name} bearbeiten</h1>
      <PriceListForm
        key={version}
        initial={fromList(list.data)}
        pending={update.isPending}
        error={update.error}
        cancelTo={`${BASE}/${priceListId}`}
        onSubmit={(input) =>
          update.mutate(
            { ...input, version },
            { onSuccess: () => navigate(`${BASE}/${priceListId}`) },
          )
        }
      />
    </section>
  );
}
