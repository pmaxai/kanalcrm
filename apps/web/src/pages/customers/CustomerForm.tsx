import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../api/errors';
import { usePriceLists } from '../../api/queries';
import { CheckboxField, Fieldset, TextField, type FieldErrors } from '../../components/fields';
import {
  CUSTOMER_TYPES,
  CUSTOMER_TYPE_LABELS,
  type Customer,
  type CustomerInput,
  type CustomerType,
  type Salutation,
} from '../../customers';

interface ContactValues {
  /** Stable key for React; also new contacts need one. */
  key: string;
  id?: string;
  name: string;
  jobTitle: string;
  phones: string;
  email: string;
}

export interface CustomerFormValues {
  type: CustomerType;
  salutation: Salutation | '';
  title: string;
  firstName: string;
  lastName: string;
  companyName: string;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  phones: string[];
  email: string;
  vatId: string;
  paymentTermDays: string;
  collectiveInvoice: boolean;
  purchaseOrderRequired: boolean;
  /** Sonderkondition: keine, eigene Preisliste oder Abschlag in Prozent. */
  pricing: 'none' | 'price_list' | 'discount';
  priceListId: string;
  discountPercent: string;
  notes: string;
  contacts: ContactValues[];
}

let nextKey = 0;
const newKey = () => `neu-${(nextKey += 1)}`;

export const emptyCustomer = (): CustomerFormValues => ({
  type: 'private',
  salutation: '',
  title: '',
  firstName: '',
  lastName: '',
  companyName: '',
  street: '',
  postalCode: '',
  city: '',
  country: 'AT',
  phones: [''],
  email: '',
  vatId: '',
  paymentTermDays: '',
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  pricing: 'none',
  priceListId: '',
  discountPercent: '',
  notes: '',
  contacts: [],
});

export function fromCustomer(customer: Customer): CustomerFormValues {
  return {
    type: customer.type,
    salutation: customer.salutation ?? '',
    title: customer.title ?? '',
    firstName: customer.firstName ?? '',
    lastName: customer.lastName ?? '',
    companyName: customer.companyName ?? '',
    street: customer.billingAddress.street,
    postalCode: customer.billingAddress.postalCode,
    city: customer.billingAddress.city,
    country: customer.billingAddress.country,
    phones: customer.phones.length > 0 ? [...customer.phones] : [''],
    email: customer.email ?? '',
    vatId: customer.vatId ?? '',
    paymentTermDays: customer.paymentTermDays === undefined ? '' : String(customer.paymentTermDays),
    collectiveInvoice: customer.collectiveInvoice,
    purchaseOrderRequired: customer.purchaseOrderRequired,
    pricing: customer.priceListId ? 'price_list' : customer.discountPercent ? 'discount' : 'none',
    priceListId: customer.priceListId ?? '',
    discountPercent: customer.discountPercent === undefined ? '' : String(customer.discountPercent),
    notes: customer.notes ?? '',
    contacts: customer.contacts.map((contact) => ({
      key: contact.id,
      id: contact.id,
      name: contact.name,
      jobTitle: contact.jobTitle ?? '',
      phones: contact.phones.join(', '),
      email: contact.email ?? '',
    })),
  };
}

const given = (value: string) => value.trim() || undefined;
const list = (value: string) =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

/** Form values → request body. Empty fields are left out; the server checks everything. */
export function toInput(values: CustomerFormValues): CustomerInput {
  const isPrivate = values.type === 'private';
  const input: CustomerInput = {
    type: values.type,
    billingAddress: {
      street: values.street.trim(),
      postalCode: values.postalCode.trim(),
      city: values.city.trim(),
      country: values.country.trim().toUpperCase() || 'AT',
    },
    phones: values.phones.map((phone) => phone.trim()).filter(Boolean),
    collectiveInvoice: values.collectiveInvoice,
    purchaseOrderRequired: values.purchaseOrderRequired,
    contacts: values.contacts.map((contact) => {
      const result: CustomerInput['contacts'][number] = {
        name: contact.name.trim(),
        phones: list(contact.phones),
      };
      if (contact.id) result.id = contact.id;
      const jobTitle = given(contact.jobTitle);
      if (jobTitle) result.jobTitle = jobTitle;
      const email = given(contact.email);
      if (email) result.email = email;
      return result;
    }),
  };
  const optional: Partial<CustomerInput> = isPrivate
    ? {
        salutation: values.salutation || undefined,
        title: given(values.title),
        firstName: given(values.firstName),
        lastName: given(values.lastName),
      }
    : { companyName: given(values.companyName), vatId: given(values.vatId) };
  Object.assign(input, optional, {
    priceListId: values.pricing === 'price_list' ? values.priceListId || undefined : undefined,
    discountPercent:
      values.pricing === 'discount' && values.discountPercent.trim()
        ? Number(values.discountPercent)
        : undefined,
    email: given(values.email),
    notes: given(values.notes),
    paymentTermDays: values.paymentTermDays.trim() ? Number(values.paymentTermDays) : undefined,
  });
  return JSON.parse(JSON.stringify(input)) as CustomerInput;
}

function fieldErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError) || error.status !== 400) return {};
  return Object.fromEntries(
    (error.problem?.errors ?? []).map((entry) => [entry.pointer, entry.detail]),
  );
}

function submitMessage(error: unknown): string | undefined {
  if (!error) return undefined;
  if (error instanceof ApiError && error.status === 400)
    return 'Bitte die markierten Felder prüfen.';
  if (error instanceof ApiError && error.status === 409) {
    return 'Dieser Kunde wurde inzwischen von jemand anderem geändert. Bitte den aktuellen Stand laden und die Änderung wiederholen.';
  }
  return 'Speichern hat nicht geklappt. Bitte erneut versuchen.';
}

interface CustomerFormProps {
  initial: CustomerFormValues;
  onSubmit: (input: CustomerInput) => void;
  pending: boolean;
  error: unknown;
  cancelTo: string;
  /** Shown with a 409, to reload the current state. */
  reloadTo?: string;
}

export function CustomerForm({
  initial,
  onSubmit,
  pending,
  error,
  cancelTo,
  reloadTo,
}: CustomerFormProps) {
  const [values, setValues] = useState(initial);
  const errors = fieldErrors(error);
  const message = submitMessage(error);
  const typeId = useId();
  const salutationId = useId();
  const set =
    <K extends keyof CustomerFormValues>(key: K) =>
    (value: CustomerFormValues[K]) =>
      setValues((current) => ({ ...current, [key]: value }));
  const isPrivate = values.type === 'private';
  const addressError = (field: string) =>
    errors[`/billingAddress/${field}`] ??
    (field === 'street' ? errors['/billingAddress'] : undefined);

  function setContact(index: number, patch: Partial<ContactValues>) {
    setValues((current) => ({
      ...current,
      contacts: current.contacts.map((contact, i) =>
        i === index ? { ...contact, ...patch } : contact,
      ),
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

      <Fieldset legend="Kunde">
        <div className="field">
          <label htmlFor={typeId}>Kundentyp</label>
          <select
            id={typeId}
            value={values.type}
            onChange={(event) => set('type')(event.target.value as CustomerType)}
          >
            {CUSTOMER_TYPES.map((type) => (
              <option key={type} value={type}>
                {CUSTOMER_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>
        {isPrivate ? (
          <div className="field-row">
            <div className="field field-narrow">
              <label htmlFor={salutationId}>Anrede</label>
              <select
                id={salutationId}
                value={values.salutation}
                onChange={(event) => set('salutation')(event.target.value as Salutation | '')}
              >
                <option value="">–</option>
                <option value="ms">Frau</option>
                <option value="mr">Herr</option>
              </select>
            </div>
            <TextField
              label="Titel"
              value={values.title}
              onChange={set('title')}
              error={errors['/title']}
              className="field-narrow"
            />
            <TextField
              label="Vorname"
              value={values.firstName}
              onChange={set('firstName')}
              error={errors['/firstName']}
              autoComplete="off"
            />
            <TextField
              label="Nachname"
              required
              value={values.lastName}
              onChange={set('lastName')}
              error={errors['/lastName']}
              autoComplete="off"
            />
          </div>
        ) : (
          <TextField
            label="Name"
            required
            value={values.companyName}
            onChange={set('companyName')}
            error={errors['/companyName']}
            autoComplete="off"
          />
        )}
      </Fieldset>

      <Fieldset legend="Rechnungsadresse">
        <TextField
          label="Straße und Hausnummer"
          hint="Mit Stiege und Top, z. B. Hauptstraße 12/3/5"
          required
          value={values.street}
          onChange={set('street')}
          error={addressError('street')}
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
      </Fieldset>

      <Fieldset legend="Erreichbarkeit">
        {values.phones.map((phone, index) => (
          <div className="field-row" key={index}>
            <TextField
              label={index === 0 ? 'Telefon' : `Telefon ${index + 1}`}
              type="tel"
              hint={index === 0 ? 'Z. B. 0664 1234567; wird international gespeichert' : undefined}
              value={phone}
              onChange={(value) =>
                set('phones')(values.phones.map((entry, i) => (i === index ? value : entry)))
              }
              error={errors[`/phones/${index}`]}
              autoComplete="off"
            />
            {values.phones.length > 1 && (
              <button
                type="button"
                className="button-link"
                onClick={() => set('phones')(values.phones.filter((_, i) => i !== index))}
              >
                Nummer entfernen
              </button>
            )}
          </div>
        ))}
        {values.phones.length < 5 && (
          <button
            type="button"
            className="button-link"
            onClick={() => set('phones')([...values.phones, ''])}
          >
            Weitere Telefonnummer
          </button>
        )}
        <TextField
          label="E-Mail"
          type="email"
          value={values.email}
          onChange={set('email')}
          error={errors['/email']}
          autoComplete="off"
        />
      </Fieldset>

      <Fieldset legend="Verrechnung">
        <div className="field-row">
          {!isPrivate && (
            <TextField
              label="UID-Nummer"
              hint="Z. B. ATU12345678"
              value={values.vatId}
              onChange={set('vatId')}
              error={errors['/vatId']}
            />
          )}
          <TextField
            label="Zahlungsziel in Tagen"
            hint="Leer lassen für das Standard-Zahlungsziel"
            type="number"
            value={values.paymentTermDays}
            onChange={set('paymentTermDays')}
            error={errors['/paymentTermDays']}
            className="field-narrow"
          />
        </div>
        <CheckboxField
          label="Sammelrechnung"
          checked={values.collectiveInvoice}
          onChange={set('collectiveInvoice')}
        />
        <CheckboxField
          label="Bestellnummer verpflichtend"
          checked={values.purchaseOrderRequired}
          onChange={set('purchaseOrderRequired')}
        />
      </Fieldset>

      <PricingFields values={values} setValues={setValues} errors={errors} />

      <Fieldset legend="Kontaktpersonen">
        {values.contacts.length === 0 && <p className="hint">Noch keine Kontaktpersonen.</p>}
        {values.contacts.map((contact, index) => (
          <div className="contact-row" key={contact.key}>
            <TextField
              label="Name"
              required
              value={contact.name}
              onChange={(name) => setContact(index, { name })}
              error={errors[`/contacts/${index}/name`]}
              autoComplete="off"
            />
            <TextField
              label="Funktion"
              value={contact.jobTitle}
              onChange={(jobTitle) => setContact(index, { jobTitle })}
              error={errors[`/contacts/${index}/jobTitle`]}
            />
            <TextField
              label="Telefon"
              hint="Mehrere mit Komma trennen"
              type="tel"
              value={contact.phones}
              onChange={(phones) => setContact(index, { phones })}
              error={
                Object.entries(errors).find(([pointer]) =>
                  pointer.startsWith(`/contacts/${index}/phones`),
                )?.[1]
              }
              autoComplete="off"
            />
            <TextField
              label="E-Mail"
              type="email"
              value={contact.email}
              onChange={(email) => setContact(index, { email })}
              error={errors[`/contacts/${index}/email`]}
              autoComplete="off"
            />
            <button
              type="button"
              className="button-link"
              onClick={() => set('contacts')(values.contacts.filter((_, i) => i !== index))}
            >
              Kontaktperson entfernen
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button-link"
          onClick={() =>
            set('contacts')([
              ...values.contacts,
              { key: newKey(), name: '', jobTitle: '', phones: '', email: '' },
            ])
          }
        >
          Kontaktperson hinzufügen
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

const PRICING_LABELS = {
  none: 'Keine',
  price_list: 'Eigene Preisliste',
  discount: 'Abschlag',
} as const;

/** Sonderkondition: eigene Preisliste oder Abschlag, gilt für Aufträge mit diesem Rechnungsempfänger. */
function PricingFields({
  values,
  setValues,
  errors,
}: {
  values: CustomerFormValues;
  setValues: (update: (current: CustomerFormValues) => CustomerFormValues) => void;
  errors: FieldErrors;
}) {
  const lists = usePriceLists(false);
  const name = useId();
  const listSelect = useId();
  const own = (lists.data?.items ?? []).filter((list) => !list.isDefault);
  return (
    <Fieldset legend="Sonderkondition">
      <p className="hint">
        Gilt, wenn der Kunde Rechnungsempfänger ist, und wird beim ersten Erfassen der Abrechnung am
        Einsatz festgehalten.
      </p>
      <div className="radio-group">
        {(['none', 'price_list', 'discount'] as const).map((pricing) => (
          <label key={pricing} className="checkbox-field">
            <input
              type="radio"
              name={name}
              checked={values.pricing === pricing}
              onChange={() => setValues((current) => ({ ...current, pricing }))}
            />
            {PRICING_LABELS[pricing]}
          </label>
        ))}
      </div>
      {values.pricing === 'price_list' && (
        <div className="field">
          <label htmlFor={listSelect}>Preisliste</label>
          <select
            id={listSelect}
            value={values.priceListId}
            onChange={(event) =>
              setValues((current) => ({ ...current, priceListId: event.target.value }))
            }
          >
            <option value="">– bitte wählen –</option>
            {own.map((list) => (
              <option key={list.id} value={list.id}>
                {list.name}
              </option>
            ))}
          </select>
          {errors['/priceListId'] && <p className="field-error">{errors['/priceListId']}</p>}
          {lists.data && own.length === 0 && (
            <p className="hint">
              Noch keine eigene Preisliste; Admins legen sie im Admin-Portal an.
            </p>
          )}
        </div>
      )}
      {values.pricing === 'discount' && (
        <TextField
          className="field-narrow"
          label="Abschlag in %"
          type="number"
          value={values.discountPercent}
          onChange={(discountPercent) => setValues((current) => ({ ...current, discountPercent }))}
          error={errors['/discountPercent']}
        />
      )}
    </Fieldset>
  );
}
