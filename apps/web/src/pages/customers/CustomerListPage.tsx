import { useEffect, useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useCustomers } from '../../api/queries';
import { CUSTOMER_TYPE_LABELS, formatAddress, formatPhone } from '../../customers';
import { hasRole, type Role } from '../../roles';
import { useDebounced } from '../../useDebounced';

/** Kundenliste mit Suche. Suchbegriff und Filter stehen in der Adresse, damit „Zurück“ sie behält. */
export function CustomerListPage({ roles }: { roles: readonly Role[] }) {
  const [params, setParams] = useSearchParams();
  const [input, setInput] = useState(params.get('q') ?? '');
  const [includeArchived, setIncludeArchived] = useState(params.get('archiviert') === 'ja');
  const q = useDebounced(input.trim());
  const searchId = useId();
  const customers = useCustomers(q, includeArchived);

  // Die Adresse folgt der Suche, damit „Zurück“ sie wiederherstellt.
  useEffect(() => {
    const next = new URLSearchParams();
    if (q) next.set('q', q);
    if (includeArchived) next.set('archiviert', 'ja');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [q, includeArchived, params, setParams]);

  return (
    <section>
      <div className="page-header">
        <h1>Kunden</h1>
        {hasRole(roles, 'dispatcher') && (
          <Link className="button button-primary" to="/kunden/neu">
            Neuer Kunde
          </Link>
        )}
      </div>

      <div className="search-bar" role="search">
        <label htmlFor={searchId}>Suche</label>
        <input
          id={searchId}
          type="search"
          value={input}
          placeholder="Name, Kundennummer, Telefon, E-Mail oder Adresse"
          autoComplete="off"
          onChange={(event) => setInput(event.target.value)}
        />
        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(event) => setIncludeArchived(event.target.checked)}
          />
          Archivierte zeigen
        </label>
      </div>

      {customers.isPending && <p role="status">Kunden werden geladen …</p>}
      {customers.isError && (
        <p role="alert" className="notice">
          Die Kunden konnten nicht geladen werden. Bitte später erneut versuchen.
        </p>
      )}
      {customers.data && customers.data.items.length === 0 && (
        <p role="status">{q ? 'Keine Kunden zu dieser Suche gefunden.' : 'Noch keine Kunden.'}</p>
      )}
      {customers.data && customers.data.items.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Nr.</th>
              <th scope="col">Name</th>
              <th scope="col">Typ</th>
              <th scope="col">Adresse</th>
              <th scope="col">Telefon</th>
            </tr>
          </thead>
          <tbody>
            {customers.data.items.map((customer) => (
              <tr key={customer.id}>
                <td>{customer.number}</td>
                <th scope="row">
                  <Link to={`/kunden/${customer.id}`}>{customer.displayName}</Link>
                  {customer.archivedAt && <span className="badge">Archiviert</span>}
                </th>
                <td>{CUSTOMER_TYPE_LABELS[customer.type]}</td>
                <td>{formatAddress(customer.billingAddress)}</td>
                <td>{customer.phones[0] ? formatPhone(customer.phones[0]) : '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
