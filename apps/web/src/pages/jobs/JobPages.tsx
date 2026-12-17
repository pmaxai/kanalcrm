import type { DamageReportAccess } from './DamageReports';
import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../api/errors';
import {
  useChangeJobStatus,
  useCreateJob,
  useJob,
  useJobHistory,
  useJobs,
  useMails,
  useUpdateJob,
  type JobFilters,
} from '../../api/queries';
import { formatAddress, formatPhone } from '../../customers';
import { MailList } from '../../components/MailList';
import { formatEuro } from '../../money';
import { DUNNING_LEVEL_LABELS } from '../../dunning';
import { MAIL_KIND_LABELS } from '../../mails';
import { formatDateTime } from '../../format';
import { formatDate } from '../../legalEntities';
import {
  ACTIVE_STATUSES,
  CHANNEL_LABELS,
  EDITABLE_STATUSES,
  JOB_FIELD_LABELS,
  JOB_STATUS_LABELS,
  PROBLEM_LABELS,
  TRANSITIONS,
  TRANSITION_LABELS,
  URGENCY_LABELS,
  type Job,
  type JobHistoryEntry,
  type JobStatus,
  type JobSummary,
  type Urgency,
} from '../../jobs';
import { formatCustomerRef } from '../../properties';
import { hasRole, type Role } from '../../roles';
import { useDebounced } from '../../useDebounced';
import { PROGRESS_LABELS, VISIT_FIELD_LABELS } from '../../visits';
import { formatVisitStart, isoToVienna } from '../../viennaTime';
import { JobForm, emptyJob, fromJob } from './JobForm';
import { JobInvoices } from '../invoices/InvoicePages';
import { InsuranceClaimSection } from './InsuranceClaim';
import { Visits } from './Visits';

const STATUS_FILTERS: Record<string, { label: string; statuses?: JobStatus[] }> = {
  aktiv: { label: 'Aktive', statuses: ACTIVE_STATUSES },
  alle: { label: 'Alle' },
  ...Object.fromEntries(
    (Object.keys(JOB_STATUS_LABELS) as JobStatus[]).map((status) => [
      status,
      { label: JOB_STATUS_LABELS[status], statuses: [status] },
    ]),
  ),
};

function UrgencyBadge({ urgency }: { urgency: Urgency }) {
  if (urgency === 'normal') return <>{URGENCY_LABELS.normal}</>;
  return <span className={`badge badge-${urgency}`}>{URGENCY_LABELS[urgency]}</span>;
}

/** Tabelle von Aufträgen, auch auf Kunden- und Objektkarte. */
export function JobsTable({ jobs }: { jobs: JobSummary[] }) {
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th scope="col">Nr.</th>
          <th scope="col">Dringlichkeit</th>
          <th scope="col">Problem</th>
          <th scope="col">Auftraggeber</th>
          <th scope="col">Objekt</th>
          <th scope="col">Status</th>
          <th scope="col">Angelegt</th>
        </tr>
      </thead>
      <tbody>
        {jobs.map((job) => (
          <tr key={job.id}>
            <th scope="row">
              <Link to={`/auftraege/${job.id}`}>{job.number}</Link>
            </th>
            <td>
              <UrgencyBadge urgency={job.urgency} />
            </td>
            <td>{PROBLEM_LABELS[job.problemArea]}</td>
            <td>{formatCustomerRef(job.client)}</td>
            <td>
              {job.property.displayName}
              {job.unit && `, ${job.unit.displayName}`}
            </td>
            <td>{JOB_STATUS_LABELS[job.status]}</td>
            <td>{formatDateTime(job.createdAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Aufträge eines Kunden oder Objekts, z. B. als Einsatzhistorie. */
export function RelatedJobs(filters: Pick<JobFilters, 'customerId' | 'propertyId'>) {
  const jobs = useJobs(filters);
  if (jobs.isPending) return <p role="status">Aufträge werden geladen …</p>;
  if (jobs.isError) return <p role="alert">Die Aufträge konnten nicht geladen werden.</p>;
  if (jobs.data.items.length === 0) return <p>Keine Aufträge.</p>;
  return <JobsTable jobs={jobs.data.items} />;
}

export function JobListPage({ roles }: { roles: readonly Role[] }) {
  const [params, setParams] = useSearchParams();
  const [input, setInput] = useState(params.get('q') ?? '');
  const [statusFilter, setStatusFilter] = useState(params.get('status') ?? 'aktiv');
  const [urgency, setUrgency] = useState(params.get('dringlichkeit') ?? '');
  const q = useDebounced(input.trim());
  const ids = { search: useId(), status: useId(), urgency: useId() };
  const filter = STATUS_FILTERS[statusFilter] ?? STATUS_FILTERS.aktiv;
  const jobs = useJobs({
    q,
    status: filter?.statuses,
    urgency: (urgency || undefined) as Urgency | undefined,
  });

  useEffect(() => {
    const next = new URLSearchParams();
    if (q) next.set('q', q);
    if (statusFilter !== 'aktiv') next.set('status', statusFilter);
    if (urgency) next.set('dringlichkeit', urgency);
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [q, statusFilter, urgency, params, setParams]);

  return (
    <section>
      <div className="page-header">
        <h1>Aufträge</h1>
        {hasRole(roles, 'dispatcher') && (
          <Link className="button button-primary" to="/auftraege/neu">
            Neuer Auftrag
          </Link>
        )}
      </div>
      <div className="search-bar" role="search">
        <label htmlFor={ids.search}>Suche</label>
        <input
          id={ids.search}
          type="search"
          value={input}
          placeholder="Auftragsnummer, Kunde oder Adresse"
          autoComplete="off"
          onChange={(event) => setInput(event.target.value)}
        />
        <label htmlFor={ids.status}>Status</label>
        <select
          id={ids.status}
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
        >
          {Object.entries(STATUS_FILTERS).map(([key, option]) => (
            <option key={key} value={key}>
              {option.label}
            </option>
          ))}
        </select>
        <label htmlFor={ids.urgency}>Dringlichkeit</label>
        <select
          id={ids.urgency}
          value={urgency}
          onChange={(event) => setUrgency(event.target.value)}
        >
          <option value="">Alle</option>
          {(Object.keys(URGENCY_LABELS) as Urgency[]).map((key) => (
            <option key={key} value={key}>
              {URGENCY_LABELS[key]}
            </option>
          ))}
        </select>
      </div>

      {jobs.isPending && <p role="status">Aufträge werden geladen …</p>}
      {jobs.isError && (
        <p role="alert" className="notice">
          Die Aufträge konnten nicht geladen werden. Bitte später erneut versuchen.
        </p>
      )}
      {jobs.data && jobs.data.items.length === 0 && <p role="status">Keine Aufträge gefunden.</p>}
      {jobs.data && jobs.data.items.length > 0 && <JobsTable jobs={jobs.data.items} />}
    </section>
  );
}

export function JobPage({ roles }: { roles: readonly Role[] }) {
  const { jobId = '' } = useParams();
  const job = useJob(jobId);

  if (job.isPending) return <p role="status">Auftrag wird geladen …</p>;
  if (job.isError) {
    const missing = job.error instanceof ApiError && [400, 404].includes(job.error.status);
    return (
      <section>
        <h1>{missing ? 'Diesen Auftrag gibt es nicht' : 'Auftrag nicht verfügbar'}</h1>
        <p role="alert">
          {missing
            ? 'Vielleicht ist der Link veraltet.'
            : 'Der Auftrag konnte nicht geladen werden. Bitte später erneut versuchen.'}
        </p>
        <p>
          <Link to="/auftraege">Zur Auftragsliste</Link>
        </p>
      </section>
    );
  }
  return (
    <JobCard
      job={job.data}
      canEdit={hasRole(roles, 'dispatcher')}
      damageReports={{
        visible: hasRole(roles, 'dispatcher', 'accounting', 'management'),
        canSend: hasRole(roles, 'dispatcher', 'accounting'),
        insured: job.data.insuranceClaim !== undefined,
        jobNumber: job.data.number,
      }}
    />
  );
}

function StatusActions({ job }: { job: Job }) {
  const change = useChangeJobStatus(job.id);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  const next = TRANSITIONS[job.status].filter((status) => status !== 'invoiced');
  if (next.length === 0) return null;

  return (
    <div className="status-actions">
      <div className="row-actions">
        {next.map((status) =>
          status === 'cancelled' ? (
            <button
              key={status}
              type="button"
              disabled={change.isPending}
              onClick={() => setCancelling(true)}
            >
              {TRANSITION_LABELS.cancelled}
            </button>
          ) : (
            <button
              key={status}
              type="button"
              disabled={change.isPending}
              onClick={() => change.mutate({ status })}
            >
              {TRANSITION_LABELS[status]}
            </button>
          ),
        )}
      </div>
      {cancelling && (
        <form
          className="cancel-form"
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate(
              { status: 'cancelled', reason },
              { onSuccess: () => setCancelling(false) },
            );
          }}
        >
          <label htmlFor={reasonId}>Grund der Stornierung</label>
          <input id={reasonId} value={reason} onChange={(event) => setReason(event.target.value)} />
          <button type="submit" disabled={change.isPending}>
            Auftrag stornieren
          </button>
          <button type="button" className="button-link" onClick={() => setCancelling(false)}>
            Abbrechen
          </button>
        </form>
      )}
      {change.isError && (
        <p className="error-text" role="alert">
          {change.error instanceof ApiError && change.error.status === 400
            ? 'Bitte einen Grund angeben.'
            : change.error instanceof ApiError && change.error.status === 409
              ? (change.error.problem?.detail ?? 'Dieser Statuswechsel ist nicht möglich.')
              : 'Das hat nicht geklappt. Bitte erneut versuchen.'}
        </p>
      )}
    </div>
  );
}

function visitTime(entry: JobHistoryEntry): string {
  return entry.visitStart ? formatVisitStart(entry.visitStart) : '';
}

/** Rechnung, die beim Abschluss eines Einsatzes von selbst entstanden ist. */
const AUTOMATIC = ' – automatisch beim Abschluss des Einsatzes';

function historyText(entry: JobHistoryEntry): string {
  if (entry.action === 'created') return 'angelegt';
  if (entry.action === 'visit_planned') return `Einsatz geplant für ${visitTime(entry)}`;
  if (entry.action === 'visit_changed') {
    const fields = (entry.fields ?? []).map((field) => VISIT_FIELD_LABELS[field] ?? field);
    return `Einsatz geändert (${fields.join(', ')}), jetzt ${visitTime(entry)}`;
  }
  if (entry.action === 'visit_progress' && entry.progressStep) {
    const at = entry.progressAt ? ` um ${isoToVienna(entry.progressAt).time}` : '';
    return `Einsatz am ${visitTime(entry)}: ${PROGRESS_LABELS[entry.progressStep]}${at}`;
  }
  if (entry.action === 'invoice_held') {
    return `Rechnung in den Prüfkorb (${entry.reason ?? ''})${entry.automatic ? AUTOMATIC : ''}`;
  }
  if (entry.action === 'invoice_not_issued') {
    return `Beim Abschluss keine Rechnung entstanden (${entry.reason ?? ''})`;
  }
  if (entry.action === 'invoice_discarded') return 'Rechnungsentwurf verworfen';
  if (entry.action === 'invoice_cancelled') {
    return `Rechnung ${entry.invoiceNumber ?? ''} storniert mit Stornorechnung ${entry.cancellationNumber ?? ''}${entry.reason ? ` (Grund: ${entry.reason})` : ''}`;
  }
  if (entry.action === 'invoice_issued') {
    return `Rechnung ${entry.invoiceNumber ?? ''} ausgestellt${entry.automatic ? AUTOMATIC : ''}`;
  }
  if (entry.action === 'payment_recorded' || entry.action === 'payment_removed') {
    const amount = entry.amountCents !== undefined ? formatEuro(entry.amountCents) : '';
    return `Zahlung ${amount} zu Rechnung ${entry.invoiceNumber ?? ''} ${entry.action === 'payment_recorded' ? 'erfasst' : 'entfernt'}`;
  }
  if (entry.action === 'dunning_hold_set') {
    const until = entry.holdUntil ? formatDate(entry.holdUntil) : '';
    return `Mahnsperre zu Rechnung ${entry.invoiceNumber ?? ''} bis ${until} gesetzt (Grund: ${entry.reason ?? ''})`;
  }
  if (entry.action === 'dunning_hold_lifted') {
    return `Mahnsperre zu Rechnung ${entry.invoiceNumber ?? ''} aufgehoben`;
  }
  if (entry.action === 'dunning_issued') {
    const level = entry.dunningLevel ? DUNNING_LEVEL_LABELS[entry.dunningLevel] : 'Mahnung';
    const amount = entry.amountCents !== undefined ? ` über ${formatEuro(entry.amountCents)}` : '';
    return `${level} zu Rechnung ${entry.invoiceNumber ?? ''}${amount} erstellt`;
  }
  if (entry.action === 'mail_queued') {
    const what = entry.mailKind ? MAIL_KIND_LABELS[entry.mailKind] : 'E-Mail';
    return `${what}${entry.invoiceNumber ? ` ${entry.invoiceNumber}` : ''} per E-Mail an ${entry.recipient ?? ''}`;
  }
  if (entry.action === 'insurance_claim_set') {
    return `Versicherungsfall ${entry.insurerName ? `bei ${entry.insurerName} ` : ''}erfasst oder geändert`;
  }
  if (entry.action === 'insurance_claim_removed') {
    return `Versicherungsfall${entry.insurerName ? ` bei ${entry.insurerName}` : ''} entfernt`;
  }
  if (entry.action === 'billing_recorded')
    return `Abrechnung für Einsatz am ${visitTime(entry)} erfasst`;
  if (entry.action === 'report_recorded')
    return `Bericht für Einsatz am ${visitTime(entry)} erfasst`;
  if (
    entry.action === 'work_report_signed' ||
    entry.action === 'order_signed' ||
    entry.action === 'assignment_signed'
  ) {
    const what = {
      work_report_signed: 'Arbeitsbericht',
      order_signed: 'Auftrag mit Preisinfo',
      assignment_signed: 'Abtretungserklärung',
    }[entry.action];
    const who = entry.customerSigned
      ? 'vom Kunden unterschrieben'
      : `ohne Unterschrift des Kunden (${entry.reason ?? ''})`;
    return `${what} für Einsatz am ${visitTime(entry)}: Fassung ${entry.documentVersion ?? ''} ${who}`;
  }
  if (entry.action === 'damage_report_created') {
    return `Schadensbericht für Einsatz am ${visitTime(entry)}: Fassung ${entry.damageReportVersion ?? ''} erstellt`;
  }
  if (entry.action === 'visit_cancelled') {
    return `Einsatz am ${visitTime(entry)} abgesagt${entry.reason ? ` (Grund: ${entry.reason})` : ''}`;
  }
  if (entry.action === 'updated') {
    const fields = (entry.fields ?? []).map((field) => JOB_FIELD_LABELS[field] ?? field);
    return `geändert: ${fields.join(', ')}`;
  }
  const from = entry.fromStatus ? JOB_STATUS_LABELS[entry.fromStatus] : '?';
  const to = entry.toStatus ? JOB_STATUS_LABELS[entry.toStatus] : '?';
  return `Status ${from} → ${to}${entry.reason ? ` (Grund: ${entry.reason})` : ''}`;
}

/** Alle E-Mails des Auftrags: Terminmails und Rechnungen. */
function JobMails({ jobId }: { jobId: string }) {
  const mails = useMails({ jobId });
  return (
    <section aria-label="E-Mails">
      <h2>E-Mails</h2>
      {mails.isPending ? (
        <p role="status">E-Mails werden geladen …</p>
      ) : mails.isError ? (
        <p role="alert">Die E-Mails konnten nicht geladen werden.</p>
      ) : mails.data.items.length > 0 ? (
        <MailList items={mails.data.items} showKind />
      ) : (
        <p className="meta">
          {mails.data.sendingEnabled
            ? 'Noch keine E-Mails.'
            : 'Der Mailversand ist noch nicht eingerichtet.'}
        </p>
      )}
    </section>
  );
}

function History({ jobId }: { jobId: string }) {
  const history = useJobHistory(jobId);
  if (history.isPending) return <p role="status">Verlauf wird geladen …</p>;
  if (history.isError) return <p role="alert">Der Verlauf konnte nicht geladen werden.</p>;
  return (
    <ol className="history">
      {history.data.items.map((entry, index) => (
        <li key={index}>
          <span className="meta">
            {formatDateTime(entry.occurredAt)} · {entry.actor}
          </span>{' '}
          {historyText(entry)}
        </li>
      ))}
    </ol>
  );
}

function JobCard({
  job,
  canEdit,
  damageReports,
}: {
  job: Job;
  canEdit: boolean;
  damageReports: DamageReportAccess;
}) {
  return (
    <section>
      <p>
        <Link to="/auftraege">← Aufträge</Link>
      </p>
      <div className="page-header">
        <div>
          <h1>Auftrag {job.number}</h1>
          <p className="meta">
            {PROBLEM_LABELS[job.problemArea]} · <UrgencyBadge urgency={job.urgency} /> ·{' '}
            <span className="badge">{JOB_STATUS_LABELS[job.status]}</span>
          </p>
        </div>
        {canEdit && EDITABLE_STATUSES.includes(job.status) && (
          <Link className="button" to={`/auftraege/${job.id}/bearbeiten`}>
            Bearbeiten
          </Link>
        )}
      </div>
      {canEdit && <StatusActions job={job} />}
      {job.status === 'cancelled' && job.cancellationReason && (
        <p className="notice" role="status">
          Storniert: {job.cancellationReason}
        </p>
      )}

      <div className="card-grid">
        <dl className="details">
          <dt>Auftraggeber</dt>
          <dd>
            <Link to={`/kunden/${job.client.id}`}>{formatCustomerRef(job.client)}</Link>
          </dd>
          <dt>Rechnungsempfänger</dt>
          <dd>
            <Link to={`/kunden/${job.billTo.id}`}>{formatCustomerRef(job.billTo)}</Link>
          </dd>
          <dt>Objekt</dt>
          <dd>
            <Link to={`/objekte/${job.property.id}`}>{job.property.displayName}</Link>
            {job.property.displayName !== formatAddress(job.property.address) && (
              <>, {formatAddress(job.property.address)}</>
            )}
            {job.unit && <>, {job.unit.displayName}</>}
          </dd>
          <dt>Vor Ort</dt>
          <dd>
            {job.siteContact ? (
              <>
                {job.siteContact.name}
                {job.siteContact.phone && (
                  <>
                    ,{' '}
                    <a href={`tel:${job.siteContact.phone}`}>
                      {formatPhone(job.siteContact.phone)}
                    </a>
                  </>
                )}
                {job.siteContact.email && (
                  <>
                    , <a href={`mailto:${job.siteContact.email}`}>{job.siteContact.email}</a>
                  </>
                )}
              </>
            ) : (
              '–'
            )}
          </dd>
        </dl>
        <dl className="details">
          <dt>Herkunft</dt>
          <dd>{CHANNEL_LABELS[job.channel]}</dd>
          <dt>Bestellnummer</dt>
          <dd>{job.purchaseOrderNumber ?? '–'}</dd>
          <dt>Rechtsträger</dt>
          <dd>{job.legalEntity.name}</dd>
          <dt>Angelegt</dt>
          <dd>{formatDateTime(job.createdAt)}</dd>
        </dl>
      </div>

      <InsuranceClaimSection job={job} />

      <h2>Einsätze</h2>
      <Visits
        jobId={job.id}
        legalEntityId={job.legalEntity.id}
        canEdit={canEdit}
        canPlan={['open', 'scheduled', 'in_progress'].includes(job.status)}
        damageReports={damageReports}
      />

      <h2>Rechnungen</h2>
      <JobInvoices jobId={job.id} />

      <JobMails jobId={job.id} />

      <h2>Beschreibung</h2>
      <p className="notes">{job.description}</p>
      {job.notes && (
        <>
          <h2>Notizen</h2>
          <p className="notes">{job.notes}</p>
        </>
      )}

      <h2>Verlauf</h2>
      <History jobId={job.id} />
    </section>
  );
}

export function NewJobPage() {
  const navigate = useNavigate();
  const create = useCreateJob();
  return (
    <section>
      <h1>Neuer Auftrag</h1>
      <JobForm
        initial={emptyJob()}
        pending={create.isPending}
        error={create.error}
        cancelTo="/auftraege"
        onSubmit={(input) =>
          create.mutate(input, { onSuccess: (job) => navigate(`/auftraege/${job.id}`) })
        }
      />
    </section>
  );
}

export function EditJobPage() {
  const { jobId = '' } = useParams();
  const navigate = useNavigate();
  const job = useJob(jobId);
  const update = useUpdateJob(jobId);

  if (job.isPending) return <p role="status">Auftrag wird geladen …</p>;
  if (job.isError) {
    return (
      <section>
        <h1>Auftrag nicht verfügbar</h1>
        <p role="alert">Der Auftrag konnte nicht geladen werden. Bitte später erneut versuchen.</p>
      </section>
    );
  }
  const { version, number } = job.data;
  return (
    <section>
      <h1>Auftrag {number} bearbeiten</h1>
      <JobForm
        key={version}
        initial={fromJob(job.data)}
        pending={update.isPending}
        error={update.error}
        cancelTo={`/auftraege/${jobId}`}
        onSubmit={(input) =>
          update.mutate({ ...input, version }, { onSuccess: () => navigate(`/auftraege/${jobId}`) })
        }
      />
    </section>
  );
}
