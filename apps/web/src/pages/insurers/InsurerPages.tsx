import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ApiError } from '../../api/errors';
import { useInsurer, useInsurers, useMe, useSaveInsurer } from '../../api/queries';
import { TextField } from '../../components/fields';
import { formatPhone } from '../../customers';
import type { Insurer, InsurerInput } from '../../insurers';
import { hasRole } from '../../roles';

const BASE = '/versicherer';
/** Decision of the product owner: dispatcher and accounting keep the insurers. */
const WRITERS = ['dispatcher', 'accounting'] as const;

interface Values {
  name: string;
  phone: string;
  email: string;
  claimsEmail: string;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  reportRequirements: string;
}

function valuesOf(insurer?: Insurer): Values {
  return {
    name: insurer?.name ?? '',
    phone: insurer?.phone ? formatPhone(insurer.phone) : '',
    email: insurer?.email ?? '',
    claimsEmail: insurer?.claimsEmail ?? '',
    street: insurer?.address?.street ?? '',
    postalCode: insurer?.address?.postalCode ?? '',
    city: insurer?.address?.city ?? '',
    country: insurer?.address?.country ?? 'AT',
    reportRequirements: insurer?.reportRequirements ?? '',
  };
}

/** Empty fields are left out; an address only with street, postal code and place. */
function inputOf(values: Values): InsurerInput {
  const text = (value: string) => value.trim() || undefined;
  const address =
    text(values.street) || text(values.postalCode) || text(values.city)
      ? {
          street: values.street.trim(),
          postalCode: values.postalCode.trim(),
          city: values.city.trim(),
          country: values.country.trim() || 'AT',
        }
      : undefined;
  return Object.fromEntries(
    Object.entries({
      name: values.name.trim(),
      phone: text(values.phone),
      email: text(values.email),
      claimsEmail: text(values.claimsEmail),
      address,
      reportRequirements: text(values.reportRequirements),
    }).filter(([, value]) => value !== undefined),
  ) as InsurerInput;
}

function InsurerForm({ insurer }: { insurer?: Insurer }) {
  const navigate = useNavigate();
  const save = useSaveInsurer(insurer?.id);
  const [values, setValues] = useState<Values>(() => valuesOf(insurer));
  const set = (key: keyof Values) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));
  const errors =
    save.error instanceof ApiError && save.error.status === 400
      ? Object.fromEntries(
          (save.error.problem?.errors ?? []).map((error) => [error.pointer, error.detail]),
        )
      : {};
  const conflict =
    save.error instanceof ApiError && save.error.status === 409
      ? (save.error.problem?.detail ?? 'Das ist nicht möglich.')
      : undefined;

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate(
      { ...inputOf(values), ...(insurer ? { version: insurer.version } : {}) },
      { onSuccess: () => navigate(BASE) },
    );
  }

  return (
    <form className="form" aria-label="Versicherer" onSubmit={submit} noValidate>
      {conflict && (
        <p className="notice" role="alert">
          {conflict}
        </p>
      )}
      {save.isError &&
        !conflict &&
        !(save.error instanceof ApiError && save.error.status === 400) && (
          <p className="notice" role="alert">
            Speichern hat nicht geklappt. Bitte erneut versuchen.
          </p>
        )}
      <TextField label="Name" value={values.name} onChange={set('name')} error={errors['/name']} />
      <TextField
        label="Schadenpostfach"
        type="email"
        hint="E-Mail-Adresse für Schadensmeldungen und Deckungsanfragen"
        value={values.claimsEmail}
        onChange={set('claimsEmail')}
        error={errors['/claimsEmail']}
      />
      <div className="field-row">
        <TextField
          label="Telefon"
          type="tel"
          value={values.phone}
          onChange={set('phone')}
          error={errors['/phone']}
        />
        <TextField
          label="E-Mail"
          type="email"
          value={values.email}
          onChange={set('email')}
          error={errors['/email']}
        />
      </div>
      <TextField
        label="Straße und Hausnummer"
        value={values.street}
        onChange={set('street')}
        error={errors['/address/street']}
      />
      <div className="field-row">
        <TextField
          className="field-narrow"
          label="PLZ"
          value={values.postalCode}
          onChange={set('postalCode')}
          error={errors['/address/postalCode']}
        />
        <TextField
          label="Ort"
          value={values.city}
          onChange={set('city')}
          error={errors['/address/city']}
        />
      </div>
      <TextField
        label="Anforderungen an den Bericht"
        multiline
        hint="Was der Versicherer im Schadensbericht sehen will, z. B. Fotos vor und nach der Arbeit"
        value={values.reportRequirements}
        onChange={set('reportRequirements')}
        error={errors['/reportRequirements']}
      />
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={save.isPending}>
          Speichern
        </button>
        <Link to={BASE} className="button-link">
          Abbrechen
        </Link>
      </div>
    </form>
  );
}

export function InsurerListPage() {
  const me = useMe();
  const canEdit = hasRole(me.data?.roles ?? [], ...WRITERS);
  const insurers = useInsurers();
  return (
    <section>
      <div className="page-header">
        <h1>Versicherer</h1>
        {canEdit && (
          <Link className="button" to={`${BASE}/neu`}>
            Neuer Versicherer
          </Link>
        )}
      </div>
      <p className="lead">
        Versicherer für den Versicherungsfall am Auftrag. Rechnung und Rechnungsmail nennen die
        Schadendaten, damit der Kunde leichter einreicht.
      </p>
      {insurers.isPending && <p role="status">Versicherer werden geladen …</p>}
      {insurers.isError && (
        <p className="notice" role="alert">
          Die Versicherer konnten nicht geladen werden.
        </p>
      )}
      {insurers.data && insurers.data.items.length === 0 && <p>Noch kein Versicherer angelegt.</p>}
      {insurers.data && insurers.data.items.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Schadenpostfach</th>
              <th scope="col">Telefon</th>
              <th scope="col">Anforderungen an den Bericht</th>
            </tr>
          </thead>
          <tbody>
            {insurers.data.items.map((insurer) => (
              <tr key={insurer.id}>
                <th scope="row">
                  {canEdit ? (
                    <Link to={`${BASE}/${insurer.id}/bearbeiten`}>{insurer.name}</Link>
                  ) : (
                    insurer.name
                  )}
                </th>
                <td>{insurer.claimsEmail ?? '–'}</td>
                <td>{insurer.phone ? formatPhone(insurer.phone) : '–'}</td>
                <td>{insurer.reportRequirements ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function NewInsurerPage() {
  return (
    <section>
      <h1>Neuer Versicherer</h1>
      <InsurerForm />
    </section>
  );
}

export function EditInsurerPage() {
  const { insurerId = '' } = useParams();
  const insurer = useInsurer(insurerId);
  if (insurer.isPending) return <p role="status">Versicherer wird geladen …</p>;
  if (insurer.isError) {
    return (
      <p className="notice" role="alert">
        Der Versicherer konnte nicht geladen werden.
      </p>
    );
  }
  return (
    <section>
      <h1>{insurer.data.name} bearbeiten</h1>
      <InsurerForm key={insurer.data.version} insurer={insurer.data} />
    </section>
  );
}
