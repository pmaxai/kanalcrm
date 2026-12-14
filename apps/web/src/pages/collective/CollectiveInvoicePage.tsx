import { useId, useState } from 'react';
import { Link } from 'react-router';
import type { components } from '@kanalcrm/contracts';
import { monthLabel, monthsUpTo } from '../../accountingExport';
import { ApiError } from '../../api/errors';
import { useCollectivePending, useCreateCollectiveInvoice, useMe } from '../../api/queries';
import { formatAddressLines } from '../../customers';
import { invoiceTitle } from '../../invoices';
import { formatDate } from '../../legalEntities';
import { formatEuro } from '../../money';
import { hasRole } from '../../roles';
import { viennaToday } from '../../viennaTime';

type Group = components['schemas']['CollectiveInvoiceGroup'];
type Invoice = components['schemas']['Invoice'];

function placeOf(group: Group): string {
  const { address, managerReference } = group.serviceLocation;
  return `${formatAddressLines(address).join(', ')}${managerReference ? ` (Objektnummer ${managerReference})` : ''}`;
}

/** Ausstellen mit Rückfrage: ab der Nummer ist die Sammelrechnung unveränderlich. */
function IssueGroup({
  group,
  month,
  onIssued,
}: {
  group: Group;
  month: string;
  onIssued: (invoice: Invoice) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const create = useCreateCollectiveInvoice();
  const problem =
    create.error instanceof ApiError && create.error.status === 409
      ? (create.error.problem?.detail ?? 'Das ist nicht möglich.')
      : create.error
        ? 'Ausstellen hat nicht geklappt. Bitte erneut versuchen.'
        : undefined;
  if (!confirming) {
    return (
      <button type="button" className="button-primary" onClick={() => setConfirming(true)}>
        Sammelrechnung ausstellen
      </button>
    );
  }
  return (
    <div className="confirm" role="group" aria-label="Sammelrechnung ausstellen">
      <p>
        Sammelrechnung über {group.visits.length}{' '}
        {group.visits.length === 1 ? 'Einsatz' : 'Einsätze'} jetzt ausstellen? Sie bekommt eine
        Nummer, geht per E-Mail an den Kunden und ist danach unveränderlich; Korrekturen gehen nur
        über ein Storno.
      </p>
      {problem && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}
      <div className="row-actions">
        <button
          type="button"
          className="button-primary"
          disabled={create.isPending}
          onClick={() =>
            create.mutate(
              {
                month,
                legalEntityId: group.legalEntityId,
                billToId: group.billToId,
                propertyId: group.propertyId,
                vatStatus: group.vatStatus,
              },
              { onSuccess: onIssued },
            )
          }
        >
          {create.isPending ? 'Wird ausgestellt …' : 'Ausstellen'}
        </button>
        <button type="button" className="button-link" onClick={() => setConfirming(false)}>
          Abbrechen
        </button>
      </div>
    </div>
  );
}

function GroupCard({
  group,
  month,
  canIssue,
  onIssued,
}: {
  group: Group;
  month: string;
  canIssue: boolean;
  onIssued: (invoice: Invoice) => void;
}) {
  const headingId = useId();
  const missing = group.visits.filter((visit) => visit.purchaseOrderMissing).length;
  return (
    <section className="collective-group" aria-labelledby={headingId}>
      <h2 id={headingId}>
        {group.billToName}
        {group.billToNumber !== undefined && (
          <span className="meta"> · Kundennummer {group.billToNumber}</span>
        )}
      </h2>
      <p>Objekt: {placeOf(group)}</p>
      {missing > 0 && (
        <p className="notice" role="status">
          Bei {missing === 1 ? 'einem Einsatz' : `${missing} Einsätzen`} fehlt die verpflichtende
          Bestellnummer. Bitte vor dem Ausstellen beim Auftrag nachtragen.
        </p>
      )}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Datum</th>
            <th scope="col">Auftrag</th>
            <th scope="col">Top</th>
            <th scope="col">Bestellnummer</th>
            <th scope="col">Netto</th>
          </tr>
        </thead>
        <tbody>
          {group.visits.map((visit) => (
            <tr key={visit.visitId}>
              <th scope="row">
                {formatDate(visit.serviceDate)}
                {visit.late && <span className="badge">Nachzügler</span>}
              </th>
              <td>
                <Link to={`/auftraege/${visit.jobId}`}>{visit.jobNumber}</Link>
              </td>
              <td>{visit.unit ?? '–'}</td>
              <td>
                {visit.purchaseOrderNumber ??
                  (visit.purchaseOrderMissing ? (
                    <span className="badge badge-overdue">fehlt</span>
                  ) : (
                    '–'
                  ))}
              </td>
              <td>{formatEuro(visit.netTotalCents)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={4}>
              Summe netto{group.vatStatus === 'standard' && ', zuzüglich 20 % Umsatzsteuer'}
            </th>
            <td>{formatEuro(group.netTotalCents)}</td>
          </tr>
        </tfoot>
      </table>
      {canIssue && (
        <div className="row-actions">
          <IssueGroup group={group} month={month} onIssued={onIssued} />
        </div>
      )}
    </section>
  );
}

/** Sammelrechnungen: je Kunde und Objekt die Einsätze bis Monatsende, ausstellen per Knopf. */
export function CollectiveInvoicePage() {
  const me = useMe();
  const canIssue = hasRole(me.data?.roles ?? [], 'accounting');
  const months = monthsUpTo(viennaToday(), 25);
  const [month, setMonth] = useState(months[1] ?? '');
  const [issued, setIssued] = useState<Invoice[]>([]);
  const monthId = useId();
  const pending = useCollectivePending(month);

  return (
    <section>
      <div className="page-header">
        <h1>Sammelrechnungen</h1>
      </div>
      <p className="lead">
        Kunden mit Sammelrechnung bekommen je Monat und Objekt eine Rechnung über alle Einsätze, je
        Einsatz ein Abschnitt mit Zwischensumme. Hier stehen die abgerechneten, noch nicht
        verrechneten Einsätze bis zum Monatsende; Nachzügler aus früheren Monaten kommen mit.
      </p>
      <div className="field field-narrow">
        <label htmlFor={monthId}>Monat</label>
        <select
          id={monthId}
          value={month}
          onChange={(event) => {
            setMonth(event.target.value);
            setIssued([]);
          }}
        >
          {months.map((value) => (
            <option key={value} value={value}>
              {monthLabel(value)}
            </option>
          ))}
        </select>
      </div>
      {issued.length > 0 && (
        <div className="notice" role="status" aria-label="Ausgestellt">
          <ul>
            {issued.map((invoice) => (
              <li key={invoice.id}>
                <Link to={`/rechnungen/${invoice.id}`}>{invoiceTitle(invoice)}</Link> an{' '}
                {invoice.recipient.name} ausgestellt, {formatEuro(invoice.grossTotalCents)}.
              </li>
            ))}
          </ul>
        </div>
      )}
      {pending.isPending && <p role="status">Einsätze werden geladen …</p>}
      {pending.isError && (
        <p className="notice" role="alert">
          Die Einsätze konnten nicht geladen werden.
        </p>
      )}
      {pending.data && pending.data.groups.length === 0 && (
        <p>Bis Ende {monthLabel(month)} wartet kein Einsatz auf eine Sammelrechnung.</p>
      )}
      {pending.data?.groups.map((group) => (
        <GroupCard
          key={`${group.legalEntityId}-${group.billToId}-${group.propertyId}-${group.vatStatus}`}
          group={group}
          month={month}
          canIssue={canIssue}
          onIssued={(invoice) => setIssued((current) => [...current, invoice])}
        />
      ))}
    </section>
  );
}
