import { Link, useParams } from 'react-router';
import { ApiError } from '../../api/errors';
import { useArchiveCustomer, useCustomer, usePriceLists } from '../../api/queries';
import {
  CUSTOMER_TYPE_LABELS,
  SALUTATION_LABELS,
  formatAddress,
  formatPhone,
  type Customer,
} from '../../customers';
import { formatDateTime } from '../../format';
import { hasRole, type Role } from '../../roles';
import { RelatedJobs } from '../jobs/JobPages';
import { CustomerProperties } from '../properties/PropertyPages';

function Phones({ phones }: { phones: string[] }) {
  if (phones.length === 0) return <>–</>;
  return (
    <ul className="plain-list">
      {phones.map((phone) => (
        <li key={phone}>
          <a href={`tel:${phone}`}>{formatPhone(phone)}</a>
        </li>
      ))}
    </ul>
  );
}

const yesNo = (value: boolean) => (value ? 'Ja' : 'Nein');

/** Kundenkarte mit Stammdaten und Kontaktpersonen. */
export function CustomerPage({ roles }: { roles: readonly Role[] }) {
  const { customerId = '' } = useParams();
  const customer = useCustomer(customerId);

  if (customer.isPending) return <p role="status">Kunde wird geladen …</p>;
  if (customer.isError) {
    const missing =
      customer.error instanceof ApiError && [400, 404].includes(customer.error.status);
    return (
      <section>
        <h1>{missing ? 'Diesen Kunden gibt es nicht' : 'Kunde nicht verfügbar'}</h1>
        <p role="alert">
          {missing
            ? 'Vielleicht ist der Link veraltet.'
            : 'Der Kunde konnte nicht geladen werden. Bitte später erneut versuchen.'}
        </p>
        <p>
          <Link to="/kunden">Zur Kundenliste</Link>
        </p>
      </section>
    );
  }
  return <CustomerCard customer={customer.data} canEdit={hasRole(roles, 'dispatcher')} />;
}

function CustomerCard({ customer, canEdit }: { customer: Customer; canEdit: boolean }) {
  const archive = useArchiveCustomer(customer.id);
  const archived = customer.archivedAt !== undefined;

  return (
    <section>
      <p>
        <Link to="/kunden">← Kunden</Link>
      </p>
      <div className="page-header">
        <div>
          <h1>{customer.displayName}</h1>
          <p className="meta">
            Kundennummer {customer.number} · {CUSTOMER_TYPE_LABELS[customer.type]}
            {archived && <span className="badge">Archiviert</span>}
          </p>
        </div>
        {canEdit && (
          <div className="row-actions">
            <Link className="button" to={`/kunden/${customer.id}/bearbeiten`}>
              Bearbeiten
            </Link>
            <button
              type="button"
              disabled={archive.isPending}
              onClick={() => archive.mutate(!archived)}
            >
              {archived ? 'Wiederherstellen' : 'Archivieren'}
            </button>
          </div>
        )}
      </div>
      {archive.isError && (
        <p className="notice" role="alert">
          Das hat nicht geklappt. Bitte erneut versuchen.
        </p>
      )}
      {archived && customer.archivedAt && (
        <p className="notice" role="status">
          Archiviert am {formatDateTime(customer.archivedAt)}. Der Kunde erscheint nicht mehr in
          Liste und Suche.
        </p>
      )}

      <div className="card-grid">
        <dl className="details">
          {customer.type === 'private' && (customer.salutation || customer.title) && (
            <>
              <dt>Anrede</dt>
              <dd>
                {[customer.salutation && SALUTATION_LABELS[customer.salutation], customer.title]
                  .filter(Boolean)
                  .join(' ')}
              </dd>
            </>
          )}
          <dt>Rechnungsadresse</dt>
          <dd>{formatAddress(customer.billingAddress)}</dd>
          <dt>Telefon</dt>
          <dd>
            <Phones phones={customer.phones} />
          </dd>
          <dt>E-Mail</dt>
          <dd>
            {customer.email ? <a href={`mailto:${customer.email}`}>{customer.email}</a> : '–'}
          </dd>
        </dl>
        <dl className="details">
          {customer.type !== 'private' && (
            <>
              <dt>UID-Nummer</dt>
              <dd>{customer.vatId ?? '–'}</dd>
            </>
          )}
          <dt>Zahlungsziel</dt>
          <dd>
            {customer.paymentTermDays === undefined
              ? 'Standard'
              : `${customer.paymentTermDays} Tage`}
          </dd>
          <dt>Sammelrechnung</dt>
          <dd>{yesNo(customer.collectiveInvoice)}</dd>
          <dt>Bestellnummer verpflichtend</dt>
          <dd>{yesNo(customer.purchaseOrderRequired)}</dd>
          <dt>Sonderkondition</dt>
          <dd>
            <PricingText
              priceListId={customer.priceListId}
              discountPercent={customer.discountPercent}
            />
          </dd>
        </dl>
      </div>

      {customer.notes && (
        <>
          <h2>Notizen</h2>
          <p className="notes">{customer.notes}</p>
        </>
      )}

      <h2>Aufträge</h2>
      <RelatedJobs customerId={customer.id} />

      <h2>Objekte</h2>
      <CustomerProperties customerId={customer.id} />

      <h2>Kontaktpersonen</h2>
      {customer.contacts.length === 0 ? (
        <p>Keine Kontaktpersonen.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Funktion</th>
              <th scope="col">Telefon</th>
              <th scope="col">E-Mail</th>
            </tr>
          </thead>
          <tbody>
            {customer.contacts.map((contact) => (
              <tr key={contact.id}>
                <th scope="row">{contact.name}</th>
                <td>{contact.jobTitle ?? '–'}</td>
                <td>
                  <Phones phones={contact.phones} />
                </td>
                <td>
                  {contact.email ? <a href={`mailto:${contact.email}`}>{contact.email}</a> : '–'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function PricingText({
  priceListId,
  discountPercent,
}: {
  priceListId?: string;
  discountPercent?: number;
}) {
  const lists = usePriceLists(true);
  if (discountPercent) return <>Abschlag {discountPercent} %</>;
  if (!priceListId) return <>Keine</>;
  const list = lists.data?.items.find((item) => item.id === priceListId);
  return <>Preisliste {list?.name ?? '…'}</>;
}
