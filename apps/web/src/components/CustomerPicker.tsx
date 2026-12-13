import { useId, useState } from 'react';
import { useCustomers } from '../api/queries';
import { formatCustomerRef, type CustomerRef } from '../properties';
import { useDebounced } from '../useDebounced';

interface CustomerPickerProps {
  label: string;
  value: CustomerRef | undefined;
  onChange: (value: CustomerRef | undefined) => void;
  error?: string | undefined;
}

/** Sucht einen Kunden und verweist auf ihn, z. B. als Verwalter eines Objekts. */
export function CustomerPicker({ label, value, onChange, error }: CustomerPickerProps) {
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim());
  const id = useId();
  const results = useCustomers(q, false, !value && q.length >= 2);

  if (value) {
    return (
      <div className="field">
        <span className="field-label" id={id}>
          {label}
        </span>
        <div className="row-actions" aria-labelledby={id} role="group">
          <strong>{formatCustomerRef(value)}</strong>
          <button type="button" className="button-link" onClick={() => onChange(undefined)}>
            {label} entfernen
          </button>
        </div>
        {error && <p className="field-error">{error}</p>}
      </div>
    );
  }

  const items = q.length >= 2 ? (results.data?.items ?? []).slice(0, 6) : [];
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="search"
        value={query}
        placeholder="Name, Kundennummer oder Telefon"
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error && <p className="field-error">{error}</p>}
      {items.length > 0 && (
        <ul className="picker-results" aria-label={`Treffer für ${label}`}>
          {items.map((customer) => (
            <li key={customer.id}>
              <button
                type="button"
                className="button-link"
                onClick={() => {
                  onChange({
                    id: customer.id,
                    number: customer.number,
                    displayName: customer.displayName,
                  });
                  setQuery('');
                }}
              >
                {customer.displayName} ({customer.number}, {customer.billingAddress.city})
              </button>
            </li>
          ))}
        </ul>
      )}
      {q.length >= 2 && results.data && items.length === 0 && (
        <p className="hint">Kein Kunde gefunden. Neue Kunden zuerst unter „Kunden“ anlegen.</p>
      )}
    </div>
  );
}
