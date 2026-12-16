import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../api/errors';
import { CheckboxField, Fieldset, TextField, type FieldErrors } from '../../components/fields';
import {
  LEGAL_FORMS,
  LEGAL_FORM_LABELS,
  VAT_STATUS_LABELS,
  type LegalEntity,
  type LegalEntityInput,
  type LegalForm,
  type VatStatus,
} from '../../legalEntities';

interface VatRow {
  key: string;
  validFrom: string;
  status: VatStatus | '';
}

interface SiteRow {
  key: string;
  id?: string;
  name: string;
  street: string;
  postalCode: string;
  city: string;
  archived: boolean;
}

interface BankRow {
  key: string;
  validFrom: string;
  iban: string;
  bic: string;
  bankName: string;
}

export interface LegalEntityFormValues {
  name: string;
  legalForm: LegalForm;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  phone: string;
  email: string;
  website: string;
  vatId: string;
  companyRegisterNumber: string;
  companyRegisterCourt: string;
  defaultPaymentTermDays: string;
  isDefault: boolean;
  vatPeriods: VatRow[];
  bankAccounts: BankRow[];
  sites: SiteRow[];
  startYear: string;
  startNumber: string;
}

let nextKey = 0;
const newKey = () => `neu-${(nextKey += 1)}`;

/** Bewusst ohne vorgewählten Steuerstatus: Kein Code nimmt an, dass KanalMax Kleinunternehmer ist. */
export const emptyLegalEntity = (): LegalEntityFormValues => ({
  name: '',
  legalForm: 'sole_proprietorship',
  street: '',
  postalCode: '',
  city: '',
  country: 'AT',
  phone: '',
  email: '',
  website: '',
  vatId: '',
  companyRegisterNumber: '',
  companyRegisterCourt: '',
  defaultPaymentTermDays: '14',
  isDefault: false,
  vatPeriods: [{ key: newKey(), validFrom: '', status: '' }],
  bankAccounts: [],
  sites: [],
  startYear: '',
  startNumber: '',
});

export function fromLegalEntity(entity: LegalEntity): LegalEntityFormValues {
  return {
    name: entity.name,
    legalForm: entity.legalForm,
    street: entity.address.street,
    postalCode: entity.address.postalCode,
    city: entity.address.city,
    country: entity.address.country,
    phone: entity.phone ?? '',
    email: entity.email ?? '',
    website: entity.website ?? '',
    vatId: entity.vatId ?? '',
    companyRegisterNumber: entity.companyRegisterNumber ?? '',
    companyRegisterCourt: entity.companyRegisterCourt ?? '',
    defaultPaymentTermDays: String(entity.defaultPaymentTermDays),
    isDefault: entity.isDefault,
    vatPeriods: entity.vatPeriods.map((period) => ({ key: newKey(), ...period })),
    bankAccounts: entity.bankAccounts.map((account) => ({
      key: newKey(),
      validFrom: account.validFrom,
      iban: account.iban,
      bic: account.bic ?? '',
      bankName: account.bankName ?? '',
    })),
    sites: entity.sites.map((site) => ({
      key: newKey(),
      id: site.id,
      name: site.name,
      street: site.address.street,
      postalCode: site.address.postalCode,
      city: site.address.city,
      archived: Boolean(site.archivedAt),
    })),
    startYear: '',
    startNumber: '',
  };
}

const given = (value: string) => value.trim() || undefined;
const number = (value: string) => (value.trim() ? Number(value) : undefined);

/** Form values → request body. Empty fields are left out; the server checks everything. */
export function toInput(values: LegalEntityFormValues): LegalEntityInput {
  const startYear = number(values.startYear);
  const startNumber = number(values.startNumber);
  const input = {
    name: values.name.trim(),
    legalForm: values.legalForm,
    address: {
      street: values.street.trim(),
      postalCode: values.postalCode.trim(),
      city: values.city.trim(),
      country: values.country.trim().toUpperCase() || 'AT',
    },
    phone: given(values.phone),
    email: given(values.email),
    website: given(values.website),
    vatId: given(values.vatId),
    companyRegisterNumber: given(values.companyRegisterNumber),
    companyRegisterCourt: given(values.companyRegisterCourt),
    defaultPaymentTermDays: number(values.defaultPaymentTermDays) ?? 0,
    isDefault: values.isDefault,
    vatPeriods: values.vatPeriods.map((period) => ({
      validFrom: period.validFrom,
      status: period.status || undefined,
    })),
    bankAccounts: values.bankAccounts.map((account) => ({
      validFrom: account.validFrom,
      iban: account.iban.trim(),
      bic: given(account.bic),
      bankName: given(account.bankName),
    })),
    sites: values.sites.map((site) => ({
      id: site.id,
      name: site.name.trim(),
      address: {
        street: site.street.trim(),
        postalCode: site.postalCode.trim(),
        city: site.city.trim(),
        country: 'AT',
      },
      archived: site.archived || undefined,
    })),
    invoiceNumberStart:
      startYear !== undefined || startNumber !== undefined
        ? { year: startYear, number: startNumber }
        : undefined,
  };
  return JSON.parse(JSON.stringify(input)) as LegalEntityInput;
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
    // Die Meldung des Servers erklärt, ob jemand anderer gespeichert hat oder der Nummernkreis gesperrt ist.
    return error.problem?.detail ?? 'Speichern war nicht möglich. Bitte neu laden.';
  }
  return 'Speichern hat nicht geklappt. Bitte erneut versuchen.';
}

interface LegalEntityFormProps {
  initial: LegalEntityFormValues;
  nextInvoiceNumber?: string;
  onSubmit: (input: LegalEntityInput) => void;
  pending: boolean;
  error: unknown;
  cancelTo: string;
}

export function LegalEntityForm({
  initial,
  nextInvoiceNumber,
  onSubmit,
  pending,
  error,
  cancelTo,
}: LegalEntityFormProps) {
  const [values, setValues] = useState(initial);
  const errors = fieldErrors(error);
  const message = submitMessage(error);
  const legalFormId = useId();
  const set =
    <K extends keyof LegalEntityFormValues>(key: K) =>
    (value: LegalEntityFormValues[K]) =>
      setValues((current) => ({ ...current, [key]: value }));
  const addressError = (field: string) => errors[`/address/${field}`];

  function setRow<K extends 'vatPeriods' | 'bankAccounts' | 'sites'>(
    list: K,
    index: number,
    patch: Partial<LegalEntityFormValues[K][number]>,
  ) {
    setValues((current) => ({
      ...current,
      [list]: current[list].map((row, i) => (i === index ? { ...row, ...patch } : row)),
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
        </div>
      )}

      <Fieldset legend="Rechtsträger">
        <TextField
          label="Name"
          hint="Wie auf der Rechnung, mit Firmenwortlaut"
          required
          value={values.name}
          onChange={set('name')}
          error={errors['/name']}
        />
        <div className="field">
          <label htmlFor={legalFormId}>Rechtsform</label>
          <select
            id={legalFormId}
            value={values.legalForm}
            onChange={(event) => set('legalForm')(event.target.value as LegalForm)}
          >
            {LEGAL_FORMS.map((form) => (
              <option key={form} value={form}>
                {LEGAL_FORM_LABELS[form]}
              </option>
            ))}
          </select>
        </div>
        <TextField
          label="Straße und Hausnummer"
          required
          value={values.street}
          onChange={set('street')}
          error={addressError('street') ?? errors['/address']}
        />
        <div className="field-row">
          <TextField
            label="PLZ"
            required
            value={values.postalCode}
            onChange={set('postalCode')}
            error={addressError('postalCode')}
            className="field-narrow"
          />
          <TextField
            label="Ort"
            required
            value={values.city}
            onChange={set('city')}
            error={addressError('city')}
          />
          <TextField
            label="Land"
            value={values.country}
            onChange={set('country')}
            error={addressError('country')}
            className="field-narrow"
          />
        </div>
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
          <TextField
            label="Website"
            value={values.website}
            onChange={set('website')}
            error={errors['/website']}
          />
        </div>
        <div className="field-row">
          <TextField
            label="UID-Nummer"
            value={values.vatId}
            onChange={set('vatId')}
            error={errors['/vatId']}
          />
          <TextField
            label="Firmenbuchnummer"
            value={values.companyRegisterNumber}
            onChange={set('companyRegisterNumber')}
            error={errors['/companyRegisterNumber']}
          />
          <TextField
            label="Firmenbuchgericht"
            value={values.companyRegisterCourt}
            onChange={set('companyRegisterCourt')}
            error={errors['/companyRegisterCourt']}
          />
        </div>
      </Fieldset>

      <Fieldset legend="Umsatzsteuer">
        <p className="hint">Jeder Status gilt ab dem Datum bis zum nächsten Eintrag.</p>
        {errors['/vatPeriods'] && <p className="field-error">{errors['/vatPeriods']}</p>}
        {values.vatPeriods.map((period, index) => (
          <VatPeriodRow
            key={period.key}
            row={period}
            index={index}
            errors={errors}
            onChange={(patch) => setRow('vatPeriods', index, patch)}
            onRemove={
              values.vatPeriods.length > 1
                ? () => set('vatPeriods')(values.vatPeriods.filter((_, i) => i !== index))
                : undefined
            }
          />
        ))}
        <button
          type="button"
          className="button-link"
          onClick={() =>
            set('vatPeriods')([...values.vatPeriods, { key: newKey(), validFrom: '', status: '' }])
          }
        >
          Status-Wechsel hinzufügen
        </button>
      </Fieldset>

      <Fieldset legend="Bankverbindungen">
        <p className="hint">Jede Bankverbindung gilt ab dem Datum bis zur nächsten.</p>
        {values.bankAccounts.length === 0 && <p className="hint">Noch keine Bankverbindung.</p>}
        {values.bankAccounts.map((account, index) => (
          <div className="contact-row" key={account.key}>
            <TextField
              label="Gültig ab"
              type="date"
              required
              value={account.validFrom}
              onChange={(validFrom) => setRow('bankAccounts', index, { validFrom })}
              error={errors[`/bankAccounts/${index}/validFrom`]}
            />
            <TextField
              label="IBAN"
              required
              value={account.iban}
              onChange={(iban) => setRow('bankAccounts', index, { iban })}
              error={errors[`/bankAccounts/${index}/iban`]}
            />
            <TextField
              label="BIC"
              value={account.bic}
              onChange={(bic) => setRow('bankAccounts', index, { bic })}
              error={errors[`/bankAccounts/${index}/bic`]}
            />
            <TextField
              label="Bank"
              value={account.bankName}
              onChange={(bankName) => setRow('bankAccounts', index, { bankName })}
              error={errors[`/bankAccounts/${index}/bankName`]}
            />
            <button
              type="button"
              className="button-link"
              onClick={() => set('bankAccounts')(values.bankAccounts.filter((_, i) => i !== index))}
            >
              Bankverbindung entfernen
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button-link"
          onClick={() =>
            set('bankAccounts')([
              ...values.bankAccounts,
              { key: newKey(), validFrom: '', iban: '', bic: '', bankName: '' },
            ])
          }
        >
          Bankverbindung hinzufügen
        </button>
      </Fieldset>

      <Fieldset legend="Außenstellen">
        <p className="hint">
          Techniker fahren vom Firmensitz los, außer der Disponent wählt beim Einsatz eine
          Außenstelle. Eine Außenstelle, von der ein Einsatz startet, lässt sich nur archivieren.
        </p>
        {errors['/sites'] && (
          <p className="field-error" role="alert">
            {errors['/sites']}
          </p>
        )}
        {values.sites.length === 0 && <p className="hint">Keine Außenstellen.</p>}
        {values.sites.map((site, index) => (
          <div className="contact-row" key={site.key}>
            <TextField
              label="Name der Außenstelle"
              required
              value={site.name}
              onChange={(name) => setRow('sites', index, { name })}
              error={errors[`/sites/${index}/name`]}
            />
            <TextField
              label="Straße und Hausnummer der Außenstelle"
              required
              value={site.street}
              onChange={(street) => setRow('sites', index, { street })}
              error={errors[`/sites/${index}/address/street`]}
            />
            <TextField
              label="PLZ der Außenstelle"
              required
              value={site.postalCode}
              onChange={(postalCode) => setRow('sites', index, { postalCode })}
              error={errors[`/sites/${index}/address/postalCode`]}
              className="field-narrow"
            />
            <TextField
              label="Ort der Außenstelle"
              required
              value={site.city}
              onChange={(city) => setRow('sites', index, { city })}
              error={errors[`/sites/${index}/address/city`]}
            />
            {site.id ? (
              <CheckboxField
                label="Archiviert"
                checked={site.archived}
                onChange={(archived) => setRow('sites', index, { archived })}
              />
            ) : null}
            <button
              type="button"
              className="button-link"
              onClick={() => set('sites')(values.sites.filter((_, i) => i !== index))}
            >
              Außenstelle entfernen
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button-link"
          onClick={() =>
            set('sites')([
              ...values.sites,
              { key: newKey(), name: '', street: '', postalCode: '', city: '', archived: false },
            ])
          }
        >
          Außenstelle hinzufügen
        </button>
      </Fieldset>

      <Fieldset legend="Verrechnung">
        <TextField
          label="Standard-Zahlungsziel in Tagen"
          hint="Für Kunden ohne eigenes Zahlungsziel"
          type="number"
          required
          value={values.defaultPaymentTermDays}
          onChange={set('defaultPaymentTermDays')}
          error={errors['/defaultPaymentTermDays']}
          className="field-narrow"
        />
        <CheckboxField
          label="Standard für neue Aufträge"
          checked={values.isDefault}
          onChange={set('isDefault')}
        />
      </Fieldset>

      <Fieldset legend="Rechnungsnummern">
        {nextInvoiceNumber && (
          <p>
            Nächste Rechnungsnummer: <strong>{nextInvoiceNumber}</strong>
          </p>
        )}
        <p className="hint">
          Nur nötig im Anschluss an ein anderes Programm: Ab welcher Nummer soll ein Jahr
          weiterzählen? Geht nicht mehr, sobald in dem Jahr eine Rechnung ausgestellt wurde.
        </p>
        <div className="field-row">
          <TextField
            label="Jahr"
            type="number"
            value={values.startYear}
            onChange={set('startYear')}
            error={errors['/invoiceNumberStart/year'] ?? errors['/invoiceNumberStart']}
            className="field-narrow"
          />
          <TextField
            label="Nächste Nummer"
            type="number"
            value={values.startNumber}
            onChange={set('startNumber')}
            error={errors['/invoiceNumberStart/number']}
            className="field-narrow"
          />
        </div>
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

interface VatPeriodRowProps {
  row: VatRow;
  index: number;
  errors: FieldErrors;
  onChange: (patch: Partial<VatRow>) => void;
  onRemove: (() => void) | undefined;
}

function VatPeriodRow({ row, index, errors, onChange, onRemove }: VatPeriodRowProps) {
  const statusId = useId();
  const statusError = errors[`/vatPeriods/${index}/status`];
  return (
    <div className="field-row">
      <TextField
        label="Gültig ab"
        type="date"
        required
        value={row.validFrom}
        onChange={(validFrom) => onChange({ validFrom })}
        error={errors[`/vatPeriods/${index}/validFrom`]}
        className="field-narrow"
      />
      <div className="field">
        <label htmlFor={statusId}>Status</label>
        <select
          id={statusId}
          value={row.status}
          aria-invalid={statusError ? true : undefined}
          onChange={(event) => onChange({ status: event.target.value as VatStatus | '' })}
        >
          <option value="">– bitte wählen –</option>
          <option value="small_business">{VAT_STATUS_LABELS.small_business}</option>
          <option value="standard">{VAT_STATUS_LABELS.standard}</option>
        </select>
        {statusError && <p className="field-error">{statusError}</p>}
      </div>
      {onRemove && (
        <button type="button" className="button-link" onClick={onRemove}>
          Status entfernen
        </button>
      )}
    </div>
  );
}
