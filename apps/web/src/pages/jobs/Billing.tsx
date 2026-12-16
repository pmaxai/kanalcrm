import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../api/errors';
import { useCreateInvoice, useMe, useRecordBilling, useVisitBilling } from '../../api/queries';
import { hasRole } from '../../roles';
import { TextField, type FieldErrors } from '../../components/fields';
import { formatDate } from '../../legalEntities';
import { centsToInput, formatEuro, parseEuro } from '../../money';
import { formatVisitStart, isoToVienna, viennaToIso } from '../../viennaTime';
import {
  OUTCOME_LABELS,
  routeText,
  type Visit,
  type VisitBilling,
  type VisitBillingInput,
} from '../../visits';

interface ItemValues {
  description: string;
  quantity: string;
  unitPrice: string;
}
interface Values {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  outcome: 'success' | 'no_success';
  distanceKm: string;
  items: ItemValues[];
}

const calculatedKm = (visit: Visit) =>
  visit.route?.status === 'calculated' ? visit.route.distanceKm : undefined;

/** Woher die Kilometer kommen, für den Hinweis am Feld. */
function routeHint(visit: Visit): string | undefined {
  const { route } = visit;
  if (!route) return undefined;
  return route.status === 'calculated'
    ? `Vorschlag: ${routeText(route)} (${route.source}).`
    : routeText(route);
}

function initialValues(visit: Visit, billing: VisitBilling): Values {
  const start = isoToVienna(billing.workStartedAt ?? visit.plannedStart);
  const end = isoToVienna(billing.workEndedAt ?? visit.plannedEnd);
  return {
    startDate: start.date,
    startTime: start.time,
    endDate: end.date,
    endTime: end.time,
    outcome: billing.outcome ?? 'success',
    // Ohne erfasste Kilometer schlägt das CRM die berechneten vor (ADR 0021).
    distanceKm: String(billing.distanceKm ?? calculatedKm(visit) ?? ''),
    items: billing.customItems.map((item) => ({
      description: item.description,
      quantity: String(item.quantity),
      unitPrice: centsToInput(item.unitPriceCents),
    })),
  };
}

/** Typed values → request body; what cannot be read becomes a field error before sending. */
function toInput(
  values: Values,
  version: number,
): { input?: VisitBillingInput; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const distanceKm = Number(values.distanceKm);
  if (values.distanceKm.trim() === '' || !Number.isInteger(distanceKm)) {
    errors['/distanceKm'] = 'Bitte ganze Kilometer angeben, z. B. 28.';
  }
  if (!values.startDate || !values.startTime)
    errors['/workStartedAt'] = 'Bitte Tag und Uhrzeit angeben.';
  if (!values.endDate || !values.endTime) errors['/workEndedAt'] = 'Bitte Tag und Uhrzeit angeben.';
  const customItems = values.items.map((item, index) => {
    const unitPriceCents = parseEuro(item.unitPrice);
    if (unitPriceCents === undefined) {
      errors[`/customItems/${index}/unitPriceCents`] = 'Bitte einen Betrag wie 12,90 eingeben.';
    }
    return {
      description: item.description.trim(),
      quantity: Number(item.quantity),
      unitPriceCents: unitPriceCents ?? 0,
    };
  });
  if (Object.keys(errors).length > 0) return { errors };
  return {
    errors,
    input: {
      workStartedAt: viennaToIso(values.startDate, values.startTime),
      workEndedAt: viennaToIso(values.endDate, values.endTime),
      outcome: values.outcome,
      distanceKm,
      customItems,
      version,
    },
  };
}

function BillingForm({
  visit,
  billing,
  jobId,
  onDone,
}: {
  visit: Visit;
  billing: VisitBilling;
  jobId: string;
  onDone: () => void;
}) {
  const [values, setValues] = useState(() => initialValues(visit, billing));
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const record = useRecordBilling(jobId, visit.id);
  const ids = { startTime: useId(), endTime: useId(), outcome: useId() };
  const serverErrors: FieldErrors =
    record.error instanceof ApiError && record.error.status === 400
      ? Object.fromEntries((record.error.problem?.errors ?? []).map((e) => [e.pointer, e.detail]))
      : {};
  const errors = { ...serverErrors, ...clientErrors };
  const set = <K extends keyof Values>(key: K, value: Values[K]) =>
    setValues((current) => ({ ...current, [key]: value }));
  const setItem = (index: number, patch: Partial<ItemValues>) =>
    set(
      'items',
      values.items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );

  function submit(event: FormEvent) {
    event.preventDefault();
    const { input, errors: found } = toInput(values, billing.version);
    setClientErrors(found);
    if (input) record.mutate(input, { onSuccess: onDone });
  }

  const problem =
    record.error instanceof ApiError && [403, 409].includes(record.error.status)
      ? (record.error.problem?.detail ?? 'Das ist nicht möglich.')
      : record.error && !(record.error instanceof ApiError && record.error.status === 400)
        ? 'Speichern hat nicht geklappt. Bitte erneut versuchen.'
        : Object.keys(errors).length > 0
          ? 'Bitte die markierten Angaben prüfen.'
          : undefined;

  return (
    <form className="visit-form" aria-label="Abrechnung erfassen" onSubmit={submit} noValidate>
      {problem && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}
      <div className="field-row">
        <TextField
          className="field-narrow"
          label="Arbeitsbeginn Tag"
          type="date"
          value={values.startDate}
          onChange={(value) => set('startDate', value)}
          error={errors['/workStartedAt']}
        />
        <div className="field field-narrow">
          <label htmlFor={ids.startTime}>Arbeitsbeginn Uhrzeit</label>
          <input
            id={ids.startTime}
            type="time"
            value={values.startTime}
            onChange={(event) => set('startTime', event.target.value)}
          />
        </div>
        <TextField
          className="field-narrow"
          label="Arbeitsende Tag"
          type="date"
          value={values.endDate}
          onChange={(value) => set('endDate', value)}
          error={errors['/workEndedAt']}
        />
        <div className="field field-narrow">
          <label htmlFor={ids.endTime}>Arbeitsende Uhrzeit</label>
          <input
            id={ids.endTime}
            type="time"
            value={values.endTime}
            onChange={(event) => set('endTime', event.target.value)}
          />
        </div>
      </div>
      <p className="hint">Den Zuschlag bestimmt allein der Arbeitsbeginn vor Ort.</p>
      <div className="field-row">
        <fieldset className="radio-group">
          <legend>Ergebnis</legend>
          {(['success', 'no_success'] as const).map((outcome) => (
            <label key={outcome} className="checkbox-field">
              <input
                type="radio"
                name={ids.outcome}
                checked={values.outcome === outcome}
                onChange={() => set('outcome', outcome)}
              />
              {OUTCOME_LABELS[outcome]}
            </label>
          ))}
        </fieldset>
        <TextField
          className="field-narrow"
          label="Kilometer (einfache Strecke)"
          hint={routeHint(visit)}
          type="number"
          value={values.distanceKm}
          onChange={(value) => set('distanceKm', value)}
          error={errors['/distanceKm']}
        />
      </div>
      {values.items.map((item, index) => {
        const error = (key: string) => errors[`/customItems/${index}/${key}`];
        return (
          <fieldset key={index} className="fieldset">
            <legend>Freie Position {index + 1}</legend>
            <div className="field-row">
              <TextField
                label="Text"
                value={item.description}
                onChange={(description) => setItem(index, { description })}
                error={error('description')}
              />
              <TextField
                className="field-narrow"
                label="Menge"
                type="number"
                value={item.quantity}
                onChange={(quantity) => setItem(index, { quantity })}
                error={error('quantity')}
              />
              <TextField
                className="field-narrow"
                label="Einzelpreis (€)"
                value={item.unitPrice}
                onChange={(unitPrice) => setItem(index, { unitPrice })}
                error={error('unitPriceCents')}
              />
            </div>
            <button
              type="button"
              onClick={() =>
                set(
                  'items',
                  values.items.filter((_, i) => i !== index),
                )
              }
            >
              Freie Position {index + 1} entfernen
            </button>
          </fieldset>
        );
      })}
      <div>
        <button
          type="button"
          onClick={() =>
            set('items', [...values.items, { description: '', quantity: '1', unitPrice: '' }])
          }
        >
          Freie Position hinzufügen
        </button>
      </div>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={record.isPending}>
          {record.isPending ? 'Wird gespeichert …' : 'Abrechnung speichern'}
        </button>
        <button type="button" className="button-link" onClick={onDone}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

function workText(billing: VisitBilling): string {
  if (!billing.workStartedAt || !billing.workEndedAt) return '';
  return `${formatVisitStart(billing.workStartedAt)}–${isoToVienna(billing.workEndedAt).time} (${billing.workMinutes ?? 0} Min.)`;
}

/**
 * Ausstellen mit Rückfrage: ab der Nummer ist die Rechnung unveränderlich. `single`: Einzelrechnung
 * als Ausnahme für einen Kunden mit Sammelrechnung.
 */
function CreateInvoice({
  jobId,
  visitId,
  single = false,
}: {
  jobId: string;
  visitId: string;
  single?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const create = useCreateInvoice(jobId, visitId);
  const problem =
    create.error instanceof ApiError && create.error.status === 409
      ? (create.error.problem?.detail ?? 'Das ist nicht möglich.')
      : create.error
        ? 'Ausstellen hat nicht geklappt. Bitte erneut versuchen.'
        : undefined;
  if (!confirming) {
    return (
      <button
        type="button"
        className={single ? undefined : 'button-primary'}
        onClick={() => setConfirming(true)}
      >
        {single ? 'Einzelrechnung ausstellen' : 'Rechnung erstellen'}
      </button>
    );
  }
  return (
    <div
      className="confirm"
      role="group"
      aria-label={single ? 'Einzelrechnung ausstellen' : 'Rechnung ausstellen'}
    >
      {single ? (
        <p>
          Der Rechnungsempfänger bekommt Sammelrechnungen. Trotzdem eine Einzelrechnung für diesen
          Einsatz ausstellen? Der Einsatz fällt dann aus der Sammelrechnung. Die Rechnung bekommt
          eine Nummer und ist danach unveränderlich; Korrekturen gehen nur über ein Storno.
        </p>
      ) : (
        <p>
          Rechnung jetzt ausstellen? Sie bekommt eine Nummer und ist danach unveränderlich;
          Korrekturen gehen nur über ein Storno.
        </p>
      )}
      {problem && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}
      <div className="row-actions">
        <button
          type="button"
          className="button-primary"
          disabled={create.isPending}
          onClick={() => create.mutate({ single }, { onSuccess: () => setConfirming(false) })}
        >
          {create.isPending
            ? 'Wird ausgestellt …'
            : single
              ? 'Einzelrechnung bestätigen'
              : 'Ausstellen'}
        </button>
        <button type="button" className="button-link" onClick={() => setConfirming(false)}>
          Abbrechen
        </button>
      </div>
    </div>
  );
}

/** Abrechnung eines Einsatzes: erfasste Angaben, berechnete Positionen und Summe. */
export function Billing({
  visit,
  jobId,
  canEdit,
}: {
  visit: Visit;
  jobId: string;
  canEdit: boolean;
}) {
  const billing = useVisitBilling(visit.id);
  const me = useMe();
  const [editing, setEditing] = useState(false);
  const roles = me.data?.roles ?? [];
  const canInvoice = hasRole(roles, 'dispatcher', 'accounting');
  const accounting = hasRole(roles, 'accounting');
  const headingId = useId();

  if (billing.isPending) return <p role="status">Abrechnung wird geladen …</p>;
  if (billing.isError) return <p role="alert">Die Abrechnung konnte nicht geladen werden.</p>;
  const data = billing.data;

  return (
    <section className="billing" aria-labelledby={headingId}>
      <h3 id={headingId}>Abrechnung</h3>
      {editing ? (
        <BillingForm visit={visit} billing={data} jobId={jobId} onDone={() => setEditing(false)} />
      ) : (
        <>
          {!data.recorded && <p>Noch keine Abrechnung erfasst.</p>}
          {data.recorded && (
            <p>
              Arbeitszeit {workText(data)} · {data.outcome ? OUTCOME_LABELS[data.outcome] : ''} ·{' '}
              {data.distanceKm} km
            </p>
          )}
          {data.recorded && !data.priceList && (
            <p className="notice" role="status">
              Für den Tag, an dem der Auftrag angelegt wurde, gilt kein Preisstand.
            </p>
          )}
          {data.priceList && (
            <p className="hint">
              Preisliste {data.priceList.name}, Preisstand ab {formatDate(data.priceList.validFrom)}
              , Beträge ohne Umsatzsteuer.
            </p>
          )}
          {data.lineItems.length > 0 && (
            <table className="data-table billing-table">
              <thead>
                <tr>
                  <th scope="col">Position</th>
                  <th scope="col">Menge</th>
                  <th scope="col">Einzelpreis</th>
                  <th scope="col">Betrag</th>
                </tr>
              </thead>
              <tbody>
                {data.lineItems.map((item, index) => (
                  <tr key={index}>
                    <th scope="row">{item.description}</th>
                    <td>{item.quantity}</td>
                    <td>{formatEuro(item.unitPriceCents)}</td>
                    <td>{formatEuro(item.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={3}>
                    Summe netto
                  </th>
                  <td>{formatEuro(data.netTotalCents)}</td>
                </tr>
              </tfoot>
            </table>
          )}
          {data.collectiveInvoice && data.recorded && data.priceList && !data.invoice && (
            <p className="invoice-ref" role="status">
              Kommt in die Sammelrechnung seines Monats; die Buchhaltung stellt sie unter
              „Sammelrechnungen“ aus.
            </p>
          )}
          {data.invoice && data.invoice.status === 'in_review' && (
            <p className="invoice-ref">
              <Link to={`/rechnungen/${data.invoice.id}`}>Rechnungsentwurf im Prüfkorb</Link>
            </p>
          )}
          {data.invoice && data.invoice.status !== 'in_review' && (
            <p className="invoice-ref">
              <Link to={`/rechnungen/${data.invoice.id}`}>Rechnung {data.invoice.number}</Link>
              {data.invoice.issueDate && ` vom ${formatDate(data.invoice.issueDate)}`}
            </p>
          )}
          <div className="row-actions">
            {canEdit && !data.invoice && (
              <button type="button" onClick={() => setEditing(true)}>
                {data.recorded ? 'Abrechnung ändern' : 'Abrechnung erfassen'}
              </button>
            )}
            {canInvoice &&
              !data.collectiveInvoice &&
              data.recorded &&
              data.priceList &&
              !data.invoice && <CreateInvoice jobId={jobId} visitId={visit.id} />}
            {accounting &&
              data.collectiveInvoice &&
              data.recorded &&
              data.priceList &&
              !data.invoice && <CreateInvoice jobId={jobId} visitId={visit.id} single />}
          </div>
        </>
      )}
    </section>
  );
}
