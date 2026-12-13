import { useId, useState } from 'react';
import { useCreateProperty, useCustomer, useProperties } from '../api/queries';
import { formatAddress } from '../customers';
import type { PropertyRef } from '../jobs';
import { useDebounced } from '../useDebounced';

interface PropertyPickerProps {
  value: PropertyRef | undefined;
  onChange: (value: PropertyRef | undefined) => void;
  /** Auftraggeber: seine Objekte stehen zur Auswahl, seine Adresse lässt sich als Objekt anlegen. */
  clientId: string | undefined;
  error?: string | undefined;
}

/** Wählt das Objekt eines Auftrags: Objekte des Auftraggebers, Suche oder neu aus seiner Adresse. */
export function PropertyPicker({ value, onChange, clientId, error }: PropertyPickerProps) {
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim());
  const id = useId();
  const searching = q.length >= 2;
  const results = useProperties(q, false, undefined, searching);
  const ofClient = useProperties('', false, clientId, clientId !== undefined);
  const client = useCustomer(clientId ?? '');
  const createProperty = useCreateProperty();

  if (value) {
    return (
      <div className="field">
        <span className="field-label" id={id}>
          Objekt
        </span>
        <div className="row-actions" role="group" aria-labelledby={id}>
          <strong>{value.displayName}</strong>
          {value.displayName !== formatAddress(value.address) && (
            <span>{formatAddress(value.address)}</span>
          )}
          <button type="button" className="button-link" onClick={() => onChange(undefined)}>
            Objekt ändern
          </button>
        </div>
        {error && <p className="field-error">{error}</p>}
      </div>
    );
  }

  const choose = (property: PropertyRef) => {
    onChange({ id: property.id, displayName: property.displayName, address: property.address });
    setQuery('');
  };
  const suggestions = (
    searching ? results.data?.items : clientId ? ofClient.data?.items : []
  )?.slice(0, 6);
  const clientAddress = clientId && client.data ? client.data.billingAddress : undefined;

  return (
    <div className="field">
      <label htmlFor={id}>Objekt</label>
      <input
        id={id}
        type="search"
        value={query}
        placeholder="Adresse, Bezeichnung oder Objektnummer"
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error && <p className="field-error">{error}</p>}
      {suggestions && suggestions.length > 0 && (
        <ul className="picker-results" aria-label="Vorschläge für das Objekt">
          {suggestions.map((property) => (
            <li key={property.id}>
              <button type="button" className="button-link" onClick={() => choose(property)}>
                {property.displayName === formatAddress(property.address)
                  ? property.displayName
                  : `${property.displayName}, ${formatAddress(property.address)}`}
              </button>
            </li>
          ))}
        </ul>
      )}
      {clientAddress && (
        <p>
          <button
            type="button"
            className="button-link"
            disabled={createProperty.isPending}
            onClick={() =>
              createProperty.mutate(
                { address: clientAddress, units: [] },
                { onSuccess: (property) => choose(property) },
              )
            }
          >
            Neues Objekt an der Adresse des Auftraggebers ({formatAddress(clientAddress)})
          </button>
        </p>
      )}
      {createProperty.isError && (
        <p className="field-error">Das Objekt konnte nicht angelegt werden.</p>
      )}
    </div>
  );
}
