import { LocationText } from '../../components/LocationText';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ApiError } from '../../api/errors';
import {
  useArchiveLegalEntity,
  useCreateLegalEntity,
  useLegalEntities,
  useLegalEntity,
  useUpdateLegalEntity,
} from '../../api/queries';
import { formatAddress, formatPhone } from '../../customers';
import { formatDateTime } from '../../format';
import {
  LEGAL_FORM_LABELS,
  VAT_STATUS_LABELS,
  formatDate,
  formatIban,
  type LegalEntity,
} from '../../legalEntities';
import { ExternalRevenues } from './ExternalRevenues';
import { LegalEntityForm, emptyLegalEntity, fromLegalEntity } from './LegalEntityForm';

const BASE = '/admin/rechtstraeger';

/** Admin-Portal: alle Rechtsträger, der Standard zuerst. */
export function LegalEntityListPage() {
  const [includeArchived, setIncludeArchived] = useState(false);
  const entities = useLegalEntities(includeArchived);

  return (
    <section>
      <div className="page-header">
        <h1>Rechtsträger</h1>
        <Link className="button button-primary" to={`${BASE}/neu`}>
          Neuer Rechtsträger
        </Link>
      </div>
      <p className="lead">
        Firmen, für die Aufträge angenommen und Rechnungen gestellt werden, mit Umsatzsteuer-Status,
        Bankverbindung und Nummernkreis.
      </p>
      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={includeArchived}
          onChange={(event) => setIncludeArchived(event.target.checked)}
        />
        Archivierte zeigen
      </label>

      {entities.isPending && <p role="status">Rechtsträger werden geladen …</p>}
      {entities.isError && (
        <p role="alert" className="notice">
          Die Rechtsträger konnten nicht geladen werden. Bitte später erneut versuchen.
        </p>
      )}
      {entities.data && entities.data.items.length === 0 && (
        <p role="status">Noch kein Rechtsträger angelegt.</p>
      )}
      {entities.data && entities.data.items.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Rechtsform</th>
              <th scope="col">Umsatzsteuer heute</th>
              <th scope="col">Nächste Rechnungsnummer</th>
            </tr>
          </thead>
          <tbody>
            {entities.data.items.map((entity) => (
              <tr key={entity.id}>
                <th scope="row">
                  <Link to={`${BASE}/${entity.id}`}>{entity.name}</Link>
                  {entity.isDefault && <span className="badge">Standard</span>}
                  {entity.archivedAt && <span className="badge">Archiviert</span>}
                </th>
                <td>{LEGAL_FORM_LABELS[entity.legalForm]}</td>
                <td>{VAT_STATUS_LABELS[entity.currentVatStatus]}</td>
                <td>{entity.nextInvoiceNumber}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function LegalEntityPage() {
  const { legalEntityId = '' } = useParams();
  const entity = useLegalEntity(legalEntityId);

  if (entity.isPending) return <p role="status">Rechtsträger wird geladen …</p>;
  if (entity.isError) {
    const missing = entity.error instanceof ApiError && [400, 404].includes(entity.error.status);
    return (
      <section>
        <h1>{missing ? 'Diesen Rechtsträger gibt es nicht' : 'Rechtsträger nicht verfügbar'}</h1>
        <p role="alert">
          {missing
            ? 'Vielleicht ist der Link veraltet.'
            : 'Der Rechtsträger konnte nicht geladen werden. Bitte später erneut versuchen.'}
        </p>
        <p>
          <Link to={BASE}>Zur Liste</Link>
        </p>
      </section>
    );
  }
  return <LegalEntityCard entity={entity.data} />;
}

function LegalEntityCard({ entity }: { entity: LegalEntity }) {
  const archive = useArchiveLegalEntity(entity.id);
  const archived = entity.archivedAt !== undefined;
  const register = [entity.companyRegisterNumber, entity.companyRegisterCourt]
    .filter(Boolean)
    .join(', ');

  return (
    <section>
      <p>
        <Link to={BASE}>← Rechtsträger</Link>
      </p>
      <div className="page-header">
        <div>
          <h1>{entity.name}</h1>
          <p className="meta">
            {LEGAL_FORM_LABELS[entity.legalForm]}
            {entity.isDefault && <span className="badge">Standard für neue Aufträge</span>}
            {archived && <span className="badge">Archiviert</span>}
          </p>
        </div>
        <div className="row-actions">
          <Link className="button" to={`${BASE}/${entity.id}/bearbeiten`}>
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
      </div>
      {archive.isError && (
        <p className="notice" role="alert">
          Das hat nicht geklappt. Bitte erneut versuchen.
        </p>
      )}
      {archived && entity.archivedAt && (
        <p className="notice" role="status">
          Archiviert am {formatDateTime(entity.archivedAt)}.
        </p>
      )}

      <div className="card-grid">
        <dl className="details">
          <dt>Anschrift</dt>
          <dd>{formatAddress(entity.address)}</dd>
          <dt>Lage</dt>
          <dd>
            <LocationText location={entity.location} />
          </dd>
          <dt>Telefon</dt>
          <dd>{entity.phone ? formatPhone(entity.phone) : '–'}</dd>
          <dt>E-Mail</dt>
          <dd>{entity.email ?? '–'}</dd>
          <dt>Website</dt>
          <dd>{entity.website ?? '–'}</dd>
        </dl>
        <dl className="details">
          <dt>UID-Nummer</dt>
          <dd>{entity.vatId ?? '–'}</dd>
          <dt>Firmenbuch</dt>
          <dd>{register || '–'}</dd>
          <dt>Umsatzsteuer heute</dt>
          <dd>{VAT_STATUS_LABELS[entity.currentVatStatus]}</dd>
          <dt>Standard-Zahlungsziel</dt>
          <dd>{entity.defaultPaymentTermDays} Tage</dd>
          <dt>Nächste Rechnungsnummer</dt>
          <dd>{entity.nextInvoiceNumber}</dd>
        </dl>
      </div>

      <h2>Umsatzsteuer</h2>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Gültig ab</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {entity.vatPeriods.map((period) => (
            <tr key={period.validFrom}>
              <th scope="row">{formatDate(period.validFrom)}</th>
              <td>{VAT_STATUS_LABELS[period.status]}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Bankverbindungen</h2>
      {entity.bankAccounts.length === 0 ? (
        <p>Keine Bankverbindung.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Gültig ab</th>
              <th scope="col">IBAN</th>
              <th scope="col">BIC</th>
              <th scope="col">Bank</th>
            </tr>
          </thead>
          <tbody>
            {entity.bankAccounts.map((account) => (
              <tr key={account.validFrom}>
                <th scope="row">
                  {formatDate(account.validFrom)}
                  {entity.currentBankAccount?.validFrom === account.validFrom && (
                    <span className="badge">Aktuell</span>
                  )}
                </th>
                <td>{formatIban(account.iban)}</td>
                <td>{account.bic ?? '–'}</td>
                <td>{account.bankName ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>Außenstellen</h2>
      {entity.sites.length === 0 ? (
        <p>Keine Außenstellen. Techniker fahren vom Firmensitz los.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Außenstelle</th>
              <th scope="col">Anschrift</th>
              <th scope="col">Lage</th>
            </tr>
          </thead>
          <tbody>
            {entity.sites.map((site) => (
              <tr key={site.id}>
                <th scope="row">
                  {site.name}
                  {site.archivedAt && <span className="badge">Archiviert</span>}
                </th>
                <td>{formatAddress(site.address)}</td>
                <td>
                  <LocationText location={site.location} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <ExternalRevenues legalEntityId={entity.id} />
    </section>
  );
}

export function NewLegalEntityPage() {
  const navigate = useNavigate();
  const create = useCreateLegalEntity();
  return (
    <section>
      <h1>Neuer Rechtsträger</h1>
      <LegalEntityForm
        initial={emptyLegalEntity()}
        pending={create.isPending}
        error={create.error}
        cancelTo={BASE}
        onSubmit={(input) =>
          create.mutate(input, { onSuccess: (entity) => navigate(`${BASE}/${entity.id}`) })
        }
      />
    </section>
  );
}

export function EditLegalEntityPage() {
  const { legalEntityId = '' } = useParams();
  const navigate = useNavigate();
  const entity = useLegalEntity(legalEntityId);
  const update = useUpdateLegalEntity(legalEntityId);

  if (entity.isPending) return <p role="status">Rechtsträger wird geladen …</p>;
  if (entity.isError) {
    return (
      <section>
        <h1>Rechtsträger nicht verfügbar</h1>
        <p role="alert">
          Der Rechtsträger konnte nicht geladen werden. Bitte später erneut versuchen.
        </p>
      </section>
    );
  }
  const { version, name, nextInvoiceNumber } = entity.data;
  return (
    <section>
      <h1>{name} bearbeiten</h1>
      <LegalEntityForm
        key={version}
        initial={fromLegalEntity(entity.data)}
        nextInvoiceNumber={nextInvoiceNumber}
        pending={update.isPending}
        error={update.error}
        cancelTo={`${BASE}/${legalEntityId}`}
        onSubmit={(input) =>
          update.mutate(
            { ...input, version },
            { onSuccess: () => navigate(`${BASE}/${legalEntityId}`) },
          )
        }
      />
    </section>
  );
}
