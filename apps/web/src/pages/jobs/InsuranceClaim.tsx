import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../api/errors';
import { useInsuranceClaim, useInsurers, useMe } from '../../api/queries';
import { CustomerPicker } from '../../components/CustomerPicker';
import { CheckboxField, TextField } from '../../components/fields';
import type { InsuranceClaim } from '../../insurers';
import type { Job } from '../../jobs';
import { formatDate } from '../../legalEntities';
import { formatCustomerRef, type CustomerRef } from '../../properties';
import { hasRole } from '../../roles';

function ClaimForm({ job, onDone }: { job: Job; onDone: () => void }) {
  const claim = job.insuranceClaim;
  const insurers = useInsurers();
  const save = useInsuranceClaim(job.id);
  const insurerId = useId();
  const [values, setValues] = useState({
    insurerId: claim?.insurer.id ?? '',
    policyNumber: claim?.policyNumber ?? '',
    claimNumber: claim?.claimNumber ?? '',
    damageDate: claim?.damageDate ?? '',
  });
  const [policyholder, setPolicyholder] = useState<CustomerRef | undefined>(
    claim?.policyholder ?? job.client,
  );
  const [directSettlement, setDirectSettlement] = useState(claim?.directSettlement ?? false);
  const set = (key: keyof typeof values) => (value: string) =>
    setValues((current) => ({ ...current, [key]: value }));
  const errors =
    save.error instanceof ApiError && save.error.status === 400
      ? Object.fromEntries(
          (save.error.problem?.errors ?? []).map((error) => [error.pointer, error.detail]),
        )
      : {};
  const problem =
    save.error instanceof ApiError && save.error.status === 409
      ? (save.error.problem?.detail ?? 'Das ist nicht möglich.')
      : save.error && !(save.error instanceof ApiError && save.error.status === 400)
        ? 'Speichern hat nicht geklappt. Bitte erneut versuchen.'
        : undefined;

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = (value: string) => value.trim() || undefined;
    save.mutate(
      Object.fromEntries(
        Object.entries({
          insurerId: values.insurerId,
          policyNumber: text(values.policyNumber),
          claimNumber: text(values.claimNumber),
          damageDate: text(values.damageDate),
          policyholderId: policyholder?.id ?? '',
          directSettlement,
        }).filter(([, value]) => value !== undefined),
      ) as { insurerId: string; policyholderId: string; directSettlement: boolean },
      { onSuccess: onDone },
    );
  }

  return (
    <form className="form" aria-label="Versicherungsfall" onSubmit={submit} noValidate>
      {problem && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}
      <div className="field">
        <label htmlFor={insurerId}>Versicherer</label>
        <select
          id={insurerId}
          value={values.insurerId}
          aria-invalid={errors['/insurerId'] ? true : undefined}
          onChange={(event) => set('insurerId')(event.target.value)}
        >
          <option value="">Bitte wählen</option>
          {(insurers.data?.items ?? []).map((insurer) => (
            <option key={insurer.id} value={insurer.id}>
              {insurer.name}
            </option>
          ))}
        </select>
        {errors['/insurerId'] && <p className="field-error">{errors['/insurerId']}</p>}
        <p className="hint">
          Nicht dabei? <Link to="/versicherer/neu">Neuen Versicherer anlegen</Link>
        </p>
      </div>
      <div className="field-row">
        <TextField
          label="Polizzennummer"
          value={values.policyNumber}
          onChange={set('policyNumber')}
          error={errors['/policyNumber']}
        />
        <TextField
          label="Schadennummer"
          value={values.claimNumber}
          onChange={set('claimNumber')}
          error={errors['/claimNumber']}
        />
        <TextField
          className="field-narrow"
          label="Schadendatum"
          type="date"
          value={values.damageDate}
          onChange={set('damageDate')}
          error={errors['/damageDate']}
        />
      </div>
      <CustomerPicker
        label="Versicherungsnehmer"
        value={policyholder}
        onChange={setPolicyholder}
        error={errors['/policyholderId']}
      />
      <CheckboxField
        label="Direktabwicklung gewünscht: Der Kunde unterschreibt vor Ort die Abtretungserklärung"
        checked={directSettlement}
        onChange={setDirectSettlement}
      />
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={save.isPending}>
          Versicherungsfall speichern
        </button>
        <button type="button" className="button-link" onClick={onDone}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

function ClaimDetails({ claim }: { claim: InsuranceClaim }) {
  return (
    <dl className="details">
      <dt>Versicherer</dt>
      <dd>{claim.insurer.name}</dd>
      <dt>Polizzennummer</dt>
      <dd>{claim.policyNumber ?? '–'}</dd>
      <dt>Schadennummer</dt>
      <dd>{claim.claimNumber ?? '–'}</dd>
      <dt>Schadendatum</dt>
      <dd>{claim.damageDate ? formatDate(claim.damageDate) : '–'}</dd>
      <dt>Versicherungsnehmer</dt>
      <dd>
        <Link to={`/kunden/${claim.policyholder.id}`}>{formatCustomerRef(claim.policyholder)}</Link>
      </dd>
      <dt>Direktabwicklung</dt>
      <dd>{claim.directSettlement ? 'gewünscht, mit Abtretungserklärung' : 'nein'}</dd>
    </dl>
  );
}

/** Versicherungsfall am Auftrag; Rechnungen nennen die Schadendaten zum Einreichen. */
export function InsuranceClaimSection({ job }: { job: Job }) {
  const me = useMe();
  const canEdit =
    hasRole(me.data?.roles ?? [], 'dispatcher', 'accounting') && job.status !== 'cancelled';
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const remove = useInsuranceClaim(job.id);
  const headingId = useId();
  const claim = job.insuranceClaim;

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>Versicherungsfall</h2>
      {editing ? (
        <ClaimForm job={job} onDone={() => setEditing(false)} />
      ) : (
        <>
          {claim ? <ClaimDetails claim={claim} /> : <p>Kein Versicherungsfall.</p>}
          {claim && (
            <p className="hint">
              Rechnungen nennen Versicherer, Polizzen- und Schadennummer, damit der Kunde bei seiner
              Versicherung einreicht.
            </p>
          )}
          {remove.isError && (
            <p className="notice" role="alert">
              Entfernen hat nicht geklappt. Bitte erneut versuchen.
            </p>
          )}
          {canEdit && (
            <div className="row-actions">
              <button type="button" onClick={() => setEditing(true)}>
                {claim ? 'Versicherungsfall ändern' : 'Versicherungsfall erfassen'}
              </button>
              {claim &&
                (removing ? (
                  <span
                    className="row-actions"
                    role="group"
                    aria-label="Versicherungsfall entfernen"
                  >
                    <button
                      type="button"
                      disabled={remove.isPending}
                      onClick={() =>
                        remove.mutate(undefined, { onSuccess: () => setRemoving(false) })
                      }
                    >
                      Entfernen bestätigen
                    </button>
                    <button
                      type="button"
                      className="button-link"
                      onClick={() => setRemoving(false)}
                    >
                      Abbrechen
                    </button>
                  </span>
                ) : (
                  <button type="button" className="button-link" onClick={() => setRemoving(true)}>
                    Versicherungsfall entfernen
                  </button>
                ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
