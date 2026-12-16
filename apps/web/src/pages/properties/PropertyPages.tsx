import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../api/errors';
import {
  useArchiveProperty,
  useCreateProperty,
  useProperties,
  useProperty,
  useUpdateProperty,
} from '../../api/queries';
import { formatAddress } from '../../customers';
import { formatDateTime } from '../../format';
import { formatCustomerRef, type Property } from '../../properties';
import { hasRole, type Role } from '../../roles';
import { useDebounced } from '../../useDebounced';
import { RelatedJobs } from '../jobs/JobPages';
import { PropertyForm, emptyProperty, fromProperty } from './PropertyForm';

/** Objektliste mit Suche. Suchbegriff und Filter stehen in der Adresse. */
export function PropertyListPage({ roles }: { roles: readonly Role[] }) {
  const [params, setParams] = useSearchParams();
  const [input, setInput] = useState(params.get('q') ?? '');
  const [includeArchived, setIncludeArchived] = useState(params.get('archiviert') === 'ja');
  const q = useDebounced(input.trim());
  const searchId = useId();
  const properties = useProperties(q, includeArchived);

  useEffect(() => {
    const next = new URLSearchParams();
    if (q) next.set('q', q);
    if (includeArchived) next.set('archiviert', 'ja');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [q, includeArchived, params, setParams]);

  return (
    <section>
      <div className="page-header">
        <h1>Objekte</h1>
        {hasRole(roles, 'dispatcher') && (
          <Link className="button button-primary" to="/objekte/neu">
            Neues Objekt
          </Link>
        )}
      </div>
      <div className="search-bar" role="search">
        <label htmlFor={searchId}>Suche</label>
        <input
          id={searchId}
          type="search"
          value={input}
          placeholder="Adresse, Bezeichnung, Objektnummer, Verwalter oder Top"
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

      {properties.isPending && <p role="status">Objekte werden geladen …</p>}
      {properties.isError && (
        <p role="alert" className="notice">
          Die Objekte konnten nicht geladen werden. Bitte später erneut versuchen.
        </p>
      )}
      {properties.data && properties.data.items.length === 0 && (
        <p role="status">{q ? 'Keine Objekte zu dieser Suche gefunden.' : 'Noch keine Objekte.'}</p>
      )}
      {properties.data && properties.data.items.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Objekt</th>
              <th scope="col">Adresse</th>
              <th scope="col">Verwalter</th>
              <th scope="col">Eigentümer</th>
              <th scope="col">Einheiten</th>
            </tr>
          </thead>
          <tbody>
            {properties.data.items.map((property) => (
              <tr key={property.id}>
                <th scope="row">
                  <Link to={`/objekte/${property.id}`}>{property.displayName}</Link>
                  {property.archivedAt && <span className="badge">Archiviert</span>}
                </th>
                <td>{formatAddress(property.address)}</td>
                <td>{property.manager ? formatCustomerRef(property.manager) : '–'}</td>
                <td>{property.owner ? formatCustomerRef(property.owner) : '–'}</td>
                <td>{property.unitCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

const degrees = new Intl.NumberFormat('de-AT', {
  minimumFractionDigits: 5,
  maximumFractionDigits: 5,
});

/** Lage aus dem Adressregister des BEV, mit der Quellenangabe, die das BEV verlangt. */
function LocationText({ location }: { location: Property['location'] }) {
  if (location.status === 'pending') {
    return <>Wird gesucht, sobald das Adressregister geladen ist.</>;
  }
  const text =
    location.status === 'found' &&
    location.latitude !== undefined &&
    location.longitude !== undefined
      ? `${degrees.format(location.latitude)}° N, ${degrees.format(location.longitude)}° O`
      : 'Im Adressregister nicht gefunden. Bitte Straße, Hausnummer und Postleitzahl prüfen.';
  return (
    <>
      {text}
      <br />
      <small>{location.source}</small>
    </>
  );
}

/** Objektkarte mit Zugangshinweisen, Verwalter, Eigentümer und Einheiten. */
export function PropertyPage({ roles }: { roles: readonly Role[] }) {
  const { propertyId = '' } = useParams();
  const property = useProperty(propertyId);

  if (property.isPending) return <p role="status">Objekt wird geladen …</p>;
  if (property.isError) {
    const missing =
      property.error instanceof ApiError && [400, 404].includes(property.error.status);
    return (
      <section>
        <h1>{missing ? 'Dieses Objekt gibt es nicht' : 'Objekt nicht verfügbar'}</h1>
        <p role="alert">
          {missing
            ? 'Vielleicht ist der Link veraltet.'
            : 'Das Objekt konnte nicht geladen werden. Bitte später erneut versuchen.'}
        </p>
        <p>
          <Link to="/objekte">Zur Objektliste</Link>
        </p>
      </section>
    );
  }
  return <PropertyCard property={property.data} roles={roles} />;
}

function CustomerLink({
  customer,
  roles,
}: {
  customer: Property['manager'];
  roles: readonly Role[];
}) {
  if (!customer) return <>–</>;
  return hasRole(roles, 'dispatcher', 'accounting', 'management') ? (
    <Link to={`/kunden/${customer.id}`}>{formatCustomerRef(customer)}</Link>
  ) : (
    <>{formatCustomerRef(customer)}</>
  );
}

function PropertyCard({ property, roles }: { property: Property; roles: readonly Role[] }) {
  const archive = useArchiveProperty(property.id);
  const archived = property.archivedAt !== undefined;
  const canEdit = hasRole(roles, 'dispatcher');

  return (
    <section>
      <p>
        <Link to="/objekte">← Objekte</Link>
      </p>
      <div className="page-header">
        <div>
          <h1>{property.displayName}</h1>
          <p className="meta">
            {property.label ? formatAddress(property.address) : 'Objekt'}
            {archived && <span className="badge">Archiviert</span>}
          </p>
        </div>
        {canEdit && (
          <div className="row-actions">
            <Link className="button" to={`/objekte/${property.id}/bearbeiten`}>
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
      {archived && property.archivedAt && (
        <p className="notice" role="status">
          Archiviert am {formatDateTime(property.archivedAt)}. Das Objekt erscheint nicht mehr in
          Liste und Suche.
        </p>
      )}

      <div className="card-grid">
        <dl className="details">
          <dt>Adresse</dt>
          <dd>{formatAddress(property.address)}</dd>
          <dt>Lage</dt>
          <dd>
            <LocationText location={property.location} />
          </dd>
          <dt>Objektnummer HV</dt>
          <dd>{property.managerReference ?? '–'}</dd>
          <dt>Verwalter</dt>
          <dd>
            <CustomerLink customer={property.manager} roles={roles} />
          </dd>
          <dt>Eigentümer</dt>
          <dd>
            <CustomerLink customer={property.owner} roles={roles} />
          </dd>
        </dl>
        <dl className="details">
          <dt>Zugangshinweise</dt>
          <dd className="notes">{property.accessNotes ?? '–'}</dd>
        </dl>
      </div>

      <h2>Einheiten</h2>
      {property.units.length === 0 ? (
        <p>Keine Einheiten.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Einheit</th>
              <th scope="col">Hinweis</th>
            </tr>
          </thead>
          <tbody>
            {property.units.map((unit) => (
              <tr key={unit.id}>
                <th scope="row">{unit.displayName}</th>
                <td>{unit.notes ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {property.notes && (
        <>
          <h2>Notizen</h2>
          <p className="notes">{property.notes}</p>
        </>
      )}

      <h2>Einsatzhistorie</h2>
      <RelatedJobs propertyId={property.id} />
    </section>
  );
}

export function NewPropertyPage() {
  const navigate = useNavigate();
  const create = useCreateProperty();
  return (
    <section>
      <h1>Neues Objekt</h1>
      <PropertyForm
        initial={emptyProperty()}
        pending={create.isPending}
        error={create.error}
        cancelTo="/objekte"
        onSubmit={(input) =>
          create.mutate(input, { onSuccess: (property) => navigate(`/objekte/${property.id}`) })
        }
      />
    </section>
  );
}

export function EditPropertyPage() {
  const { propertyId = '' } = useParams();
  const navigate = useNavigate();
  const property = useProperty(propertyId);
  const update = useUpdateProperty(propertyId);

  if (property.isPending) return <p role="status">Objekt wird geladen …</p>;
  if (property.isError) {
    return (
      <section>
        <h1>Objekt nicht verfügbar</h1>
        <p role="alert">Das Objekt konnte nicht geladen werden. Bitte später erneut versuchen.</p>
      </section>
    );
  }
  const { version, displayName } = property.data;
  return (
    <section>
      <h1>{displayName} bearbeiten</h1>
      <PropertyForm
        key={version}
        initial={fromProperty(property.data)}
        pending={update.isPending}
        error={update.error}
        cancelTo={`/objekte/${propertyId}`}
        reloadTo={`/objekte/${propertyId}`}
        onSubmit={(input) =>
          update.mutate(
            { ...input, version },
            { onSuccess: () => navigate(`/objekte/${propertyId}`) },
          )
        }
      />
    </section>
  );
}

/** Auf der Kundenkarte: Objekte, die der Kunde verwaltet oder besitzt. */
export function CustomerProperties({ customerId }: { customerId: string }) {
  const properties = useProperties('', false, customerId);
  if (properties.isPending) return <p role="status">Objekte werden geladen …</p>;
  if (properties.isError) return <p role="alert">Die Objekte konnten nicht geladen werden.</p>;
  if (properties.data.items.length === 0) return <p>Keine Objekte.</p>;
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th scope="col">Objekt</th>
          <th scope="col">Adresse</th>
          <th scope="col">Rolle</th>
        </tr>
      </thead>
      <tbody>
        {properties.data.items.map((property) => (
          <tr key={property.id}>
            <th scope="row">
              <Link to={`/objekte/${property.id}`}>{property.displayName}</Link>
            </th>
            <td>{formatAddress(property.address)}</td>
            <td>
              {[
                property.manager?.id === customerId && 'Verwalter',
                property.owner?.id === customerId && 'Eigentümer',
              ]
                .filter(Boolean)
                .join(' und ')}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
