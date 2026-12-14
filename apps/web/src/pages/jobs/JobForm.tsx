import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../api/errors';
import { useLegalEntities, useProperty } from '../../api/queries';
import { CustomerPicker } from '../../components/CustomerPicker';
import { CheckboxField, Fieldset, TextField, type FieldErrors } from '../../components/fields';
import { PropertyPicker } from '../../components/PropertyPicker';
import {
  CHANNEL_LABELS,
  PROBLEM_LABELS,
  URGENCY_LABELS,
  type Job,
  type JobChannel,
  type JobInput,
  type ProblemArea,
  type PropertyRef,
  type Urgency,
} from '../../jobs';
import type { CustomerRef } from '../../properties';

export interface JobFormValues {
  legalEntityId: string;
  client: CustomerRef | undefined;
  billToIsClient: boolean;
  billTo: CustomerRef | undefined;
  property: PropertyRef | undefined;
  unitId: string;
  siteContactName: string;
  siteContactPhone: string;
  siteContactEmail: string;
  problemArea: ProblemArea | '';
  description: string;
  urgency: Urgency;
  channel: JobChannel;
  purchaseOrderNumber: string;
  notes: string;
}

export const emptyJob = (): JobFormValues => ({
  legalEntityId: '',
  client: undefined,
  billToIsClient: true,
  billTo: undefined,
  property: undefined,
  unitId: '',
  siteContactName: '',
  siteContactPhone: '',
  siteContactEmail: '',
  problemArea: '',
  description: '',
  urgency: 'normal',
  channel: 'phone',
  purchaseOrderNumber: '',
  notes: '',
});

export function fromJob(job: Job): JobFormValues {
  return {
    legalEntityId: job.legalEntity.id,
    client: job.client,
    billToIsClient: job.billTo.id === job.client.id,
    billTo: job.billTo,
    property: job.property,
    unitId: job.unit?.id ?? '',
    siteContactName: job.siteContact?.name ?? '',
    siteContactPhone: job.siteContact?.phone ?? '',
    siteContactEmail: job.siteContact?.email ?? '',
    problemArea: job.problemArea,
    description: job.description,
    urgency: job.urgency,
    channel: job.channel,
    purchaseOrderNumber: job.purchaseOrderNumber ?? '',
    notes: job.notes ?? '',
  };
}

const given = (value: string) => value.trim() || undefined;

/** Form values → request body; missing choices stay empty so the server names the field. */
export function toInput(values: JobFormValues): JobInput {
  const billTo = values.billToIsClient ? values.client : values.billTo;
  const input = {
    legalEntityId: given(values.legalEntityId),
    clientId: values.client?.id ?? '',
    billToId: billTo?.id ?? '',
    propertyId: values.property?.id ?? '',
    unitId: given(values.unitId),
    siteContact: given(values.siteContactName)
      ? {
          name: values.siteContactName.trim(),
          phone: given(values.siteContactPhone),
          email: given(values.siteContactEmail),
        }
      : undefined,
    problemArea: values.problemArea || undefined,
    description: values.description.trim(),
    urgency: values.urgency,
    channel: values.channel,
    purchaseOrderNumber: given(values.purchaseOrderNumber),
    notes: given(values.notes),
  };
  return JSON.parse(JSON.stringify(input)) as JobInput;
}

function fieldErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError) || error.status !== 400) return {};
  return Object.fromEntries((error.problem?.errors ?? []).map((e) => [e.pointer, e.detail]));
}

function submitMessage(error: unknown): string | undefined {
  if (!error) return undefined;
  if (error instanceof ApiError && error.status === 400)
    return 'Bitte die markierten Felder prüfen.';
  if (error instanceof ApiError && error.status === 409) {
    return error.problem?.detail ?? 'Speichern war nicht möglich. Bitte neu laden.';
  }
  return 'Speichern hat nicht geklappt. Bitte erneut versuchen.';
}

/** IDs in Antworten des Servers zeigen auf Kennungen; im Formular heißen die Felder anders. */
const pick = (errors: FieldErrors, ...pointers: string[]) =>
  pointers.map((pointer) => errors[pointer]).find(Boolean);

interface JobFormProps {
  initial: JobFormValues;
  onSubmit: (input: JobInput) => void;
  pending: boolean;
  error: unknown;
  cancelTo: string;
}

export function JobForm({ initial, onSubmit, pending, error, cancelTo }: JobFormProps) {
  const [values, setValues] = useState(initial);
  const errors = fieldErrors(error);
  const message = submitMessage(error);
  const legalEntities = useLegalEntities(false);
  const property = useProperty(values.property?.id ?? '');
  const ids = { legal: useId(), unit: useId(), problem: useId(), channel: useId() };
  const set =
    <K extends keyof JobFormValues>(key: K) =>
    (value: JobFormValues[K]) =>
      setValues((current) => ({ ...current, [key]: value }));

  const entities = legalEntities.data?.items ?? [];
  const defaultEntity = entities.find((entity) => entity.isDefault);
  const legalEntityId = values.legalEntityId || defaultEntity?.id || '';

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(toInput({ ...values, legalEntityId }));
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      {message && (
        <div className="notice" role="alert">
          <p>{message}</p>
        </div>
      )}

      <Fieldset legend="Wer und wo">
        <CustomerPicker
          label="Auftraggeber"
          value={values.client}
          onChange={set('client')}
          error={errors['/clientId']}
        />
        <CheckboxField
          label="Rechnung geht an den Auftraggeber"
          checked={values.billToIsClient}
          onChange={set('billToIsClient')}
        />
        {!values.billToIsClient && (
          <CustomerPicker
            label="Rechnungsempfänger"
            value={values.billTo}
            onChange={set('billTo')}
            error={errors['/billToId']}
          />
        )}
        {values.billToIsClient && errors['/billToId'] && (
          <p className="field-error">{errors['/billToId']}</p>
        )}
        <PropertyPicker
          value={values.property}
          onChange={(value) =>
            setValues((current) => ({ ...current, property: value, unitId: '' }))
          }
          clientId={values.client?.id}
          error={errors['/propertyId']}
        />
        {property.data && property.data.units.length > 0 && (
          <div className="field">
            <label htmlFor={ids.unit}>Einheit</label>
            <select
              id={ids.unit}
              value={values.unitId}
              onChange={(event) => set('unitId')(event.target.value)}
            >
              <option value="">– ganzes Objekt –</option>
              {property.data.units.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.displayName}
                </option>
              ))}
            </select>
            {errors['/unitId'] && <p className="field-error">{errors['/unitId']}</p>}
          </div>
        )}
        <div className="field-row">
          <TextField
            label="Ansprechpartner vor Ort"
            hint="Z. B. Mieterin oder Hausbesorger"
            value={values.siteContactName}
            onChange={set('siteContactName')}
            error={errors['/siteContact/name']}
            autoComplete="off"
          />
          <TextField
            label="Telefon vor Ort"
            type="tel"
            value={values.siteContactPhone}
            onChange={set('siteContactPhone')}
            error={errors['/siteContact/phone']}
            autoComplete="off"
          />
          <TextField
            label="E-Mail vor Ort"
            hint="Bekommt Terminbestätigungen"
            type="email"
            value={values.siteContactEmail}
            onChange={set('siteContactEmail')}
            error={errors['/siteContact/email']}
            autoComplete="off"
          />
        </div>
      </Fieldset>

      <Fieldset legend="Was ist los">
        <div className="field-row">
          <div className="field">
            <label htmlFor={ids.problem}>Problem</label>
            <select
              id={ids.problem}
              value={values.problemArea}
              aria-invalid={errors['/problemArea'] ? true : undefined}
              onChange={(event) => set('problemArea')(event.target.value as ProblemArea | '')}
            >
              <option value="">– bitte wählen –</option>
              {(Object.keys(PROBLEM_LABELS) as ProblemArea[]).map((area) => (
                <option key={area} value={area}>
                  {PROBLEM_LABELS[area]}
                </option>
              ))}
            </select>
            {errors['/problemArea'] && <p className="field-error">{errors['/problemArea']}</p>}
          </div>
          <div className="field">
            <label htmlFor={ids.channel}>Herkunft</label>
            <select
              id={ids.channel}
              value={values.channel}
              onChange={(event) => set('channel')(event.target.value as JobChannel)}
            >
              {(Object.keys(CHANNEL_LABELS) as JobChannel[]).map((channel) => (
                <option key={channel} value={channel}>
                  {CHANNEL_LABELS[channel]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <fieldset className="radio-group">
          <legend>Dringlichkeit</legend>
          {(Object.keys(URGENCY_LABELS) as Urgency[]).map((urgency) => (
            <label key={urgency} className="checkbox-field">
              <input
                type="radio"
                name="urgency"
                value={urgency}
                checked={values.urgency === urgency}
                onChange={() => set('urgency')(urgency)}
              />
              {URGENCY_LABELS[urgency]}
            </label>
          ))}
        </fieldset>
        <TextField
          label="Beschreibung"
          required
          multiline
          hint="So, wie der Kunde es schildert"
          value={values.description}
          onChange={set('description')}
          error={errors['/description']}
        />
      </Fieldset>

      <Fieldset legend="Verrechnung">
        <div className="field-row">
          {entities.length > 1 ? (
            <div className="field">
              <label htmlFor={ids.legal}>Rechtsträger</label>
              <select
                id={ids.legal}
                value={legalEntityId}
                onChange={(event) => set('legalEntityId')(event.target.value)}
              >
                {!defaultEntity && <option value="">– bitte wählen –</option>}
                {entities.map((entity) => (
                  <option key={entity.id} value={entity.id}>
                    {entity.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <TextField
            label="Bestellnummer"
            hint="Pflicht, wenn der Rechnungsempfänger sie verlangt"
            value={values.purchaseOrderNumber}
            onChange={set('purchaseOrderNumber')}
            error={errors['/purchaseOrderNumber']}
          />
        </div>
        {pick(errors, '/legalEntityId') && (
          <p className="field-error">{pick(errors, '/legalEntityId')}</p>
        )}
      </Fieldset>

      <Fieldset legend="Notizen">
        <TextField
          label="Interne Notizen"
          multiline
          value={values.notes}
          onChange={set('notes')}
          error={errors['/notes']}
        />
      </Fieldset>

      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={pending}>
          {pending ? 'Wird gespeichert …' : 'Speichern'}
        </button>
        <Link to={cancelTo}>Abbrechen</Link>
      </div>
    </form>
  );
}
