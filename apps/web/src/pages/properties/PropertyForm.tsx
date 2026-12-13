import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../api/errors';
import { CustomerPicker } from '../../components/CustomerPicker';
import { Fieldset, TextField, type FieldErrors } from '../../components/fields';
import type { CustomerRef, Property, PropertyInput } from '../../properties';

interface UnitValues {
  key: string;
  id?: string;
  staircase: string;
  door: string;
  label: string;
  notes: string;
}

export interface PropertyFormValues {
  label: string;
  managerReference: string;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  accessNotes: string;
  notes: string;
  manager: CustomerRef | undefined;
  owner: CustomerRef | undefined;
  units: UnitValues[];
}

let nextKey = 0;
const newKey = () => `neu-${(nextKey += 1)}`;
const emptyUnit = (): UnitValues => ({
  key: newKey(),
  staircase: '',
  door: '',
  label: '',
  notes: '',
});

export const emptyProperty = (): PropertyFormValues => ({
  label: '',
  managerReference: '',
  street: '',
  postalCode: '',
  city: '',
  country: 'AT',
  accessNotes: '',
  notes: '',
  manager: undefined,
  owner: undefined,
  units: [],
});

export function fromProperty(property: Property): PropertyFormValues {
  return {
    label: property.label ?? '',
    managerReference: property.managerReference ?? '',
    street: property.address.street,
    postalCode: property.address.postalCode,
    city: property.address.city,
    country: property.address.country,
    accessNotes: property.accessNotes ?? '',
    notes: property.notes ?? '',
    manager: property.manager,
    owner: property.owner,
    units: property.units.map((unit) => ({
      key: unit.id,
      id: unit.id,
      staircase: unit.staircase ?? '',
      door: unit.door ?? '',
      label: unit.label ?? '',
      notes: unit.notes ?? '',
    })),
  };
}

const given = (value: string) => value.trim() || undefined;

/** Form values → request body. Empty fields are left out; the server checks everything. */
export function toInput(values: PropertyFormValues): PropertyInput {
  const input = {
    label: given(values.label),
    managerReference: given(values.managerReference),
    address: {
      street: values.street.trim(),
      postalCode: values.postalCode.trim(),
      city: values.city.trim(),
      country: values.country.trim().toUpperCase() || 'AT',
    },
    accessNotes: given(values.accessNotes),
    notes: given(values.notes),
    managerId: values.manager?.id,
    ownerId: values.owner?.id,
    units: values.units.map((unit) => ({
      id: unit.id,
      staircase: given(unit.staircase),
      door: given(unit.door),
      label: given(unit.label),
      notes: given(unit.notes),
    })),
  };
  return JSON.parse(JSON.stringify(input)) as PropertyInput;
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
    return 'Dieses Objekt wurde inzwischen von jemand anderem geändert. Bitte den aktuellen Stand laden und die Änderung wiederholen.';
  }
  return 'Speichern hat nicht geklappt. Bitte erneut versuchen.';
}

interface PropertyFormProps {
  initial: PropertyFormValues;
  onSubmit: (input: PropertyInput) => void;
  pending: boolean;
  error: unknown;
  cancelTo: string;
  reloadTo?: string;
}

export function PropertyForm({
  initial,
  onSubmit,
  pending,
  error,
  cancelTo,
  reloadTo,
}: PropertyFormProps) {
  const [values, setValues] = useState(initial);
  const errors = fieldErrors(error);
  const message = submitMessage(error);
  const set =
    <K extends keyof PropertyFormValues>(key: K) =>
    (value: PropertyFormValues[K]) =>
      setValues((current) => ({ ...current, [key]: value }));
  const addressError = (field: string) => errors[`/address/${field}`];

  function setUnit(index: number, patch: Partial<UnitValues>) {
    setValues((current) => ({
      ...current,
      units: current.units.map((unit, i) => (i === index ? { ...unit, ...patch } : unit)),
    }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(toInput(values));
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      {message && (
        <div className="notice" role="alert">
          <p>{message}</p>
          {error instanceof ApiError && error.status === 409 && reloadTo && (
            <Link to={reloadTo}>Aktuellen Stand laden</Link>
          )}
        </div>
      )}

      <Fieldset legend="Objekt">
        <div className="field-row">
          <TextField
            label="Bezeichnung"
            hint="Optional, z. B. Wohnhausanlage Nord"
            value={values.label}
            onChange={set('label')}
            error={errors['/label']}
          />
          <TextField
            label="Objektnummer der Hausverwaltung"
            value={values.managerReference}
            onChange={set('managerReference')}
            error={errors['/managerReference']}
          />
        </div>
        <TextField
          label="Straße und Hausnummer"
          required
          value={values.street}
          onChange={set('street')}
          error={addressError('street') ?? errors['/address']}
          autoComplete="off"
        />
        <div className="field-row">
          <TextField
            label="PLZ"
            required
            value={values.postalCode}
            onChange={set('postalCode')}
            error={addressError('postalCode')}
            className="field-narrow"
            autoComplete="off"
          />
          <TextField
            label="Ort"
            required
            value={values.city}
            onChange={set('city')}
            error={addressError('city')}
            autoComplete="off"
          />
          <TextField
            label="Land"
            hint="Ländercode, z. B. AT"
            value={values.country}
            onChange={set('country')}
            error={addressError('country')}
            className="field-narrow"
            autoComplete="off"
          />
        </div>
        <TextField
          label="Zugangshinweise"
          hint="Schlüssel, Lage des Schachts, Parken"
          multiline
          value={values.accessNotes}
          onChange={set('accessNotes')}
          error={errors['/accessNotes']}
        />
      </Fieldset>

      <Fieldset legend="Verwalter und Eigentümer">
        <CustomerPicker
          label="Verwalter"
          value={values.manager}
          onChange={set('manager')}
          error={errors['/managerId']}
        />
        <CustomerPicker
          label="Eigentümer"
          value={values.owner}
          onChange={set('owner')}
          error={errors['/ownerId']}
        />
      </Fieldset>

      <Fieldset legend="Einheiten">
        {values.units.length === 0 && (
          <p className="hint">Noch keine Einheiten, z. B. bei einem Einfamilienhaus.</p>
        )}
        {values.units.map((unit, index) => (
          <div className="contact-row" key={unit.key}>
            <TextField
              label="Stiege"
              value={unit.staircase}
              onChange={(staircase) => setUnit(index, { staircase })}
              error={errors[`/units/${index}/staircase`]}
            />
            <TextField
              label="Top"
              value={unit.door}
              onChange={(door) => setUnit(index, { door })}
              error={errors[`/units/${index}/door`]}
            />
            <TextField
              label="Bezeichnung"
              value={unit.label}
              onChange={(label) => setUnit(index, { label })}
              error={errors[`/units/${index}/label`]}
            />
            <TextField
              label="Hinweis"
              value={unit.notes}
              onChange={(notes) => setUnit(index, { notes })}
              error={errors[`/units/${index}/notes`]}
            />
            <button
              type="button"
              className="button-link"
              onClick={() => set('units')(values.units.filter((_, i) => i !== index))}
            >
              Einheit entfernen
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button-link"
          onClick={() => set('units')([...values.units, emptyUnit()])}
        >
          Einheit hinzufügen
        </button>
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
