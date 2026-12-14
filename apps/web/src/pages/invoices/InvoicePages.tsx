import { useId, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useApi } from '../../api/ApiProvider';
import { ApiError } from '../../api/errors';
import {
  useCancelInvoice,
  useCustomer,
  useInvoice,
  useInvoices,
  useJob,
  useMails,
  useMe,
  usePaymentChange,
  usePayments,
  useReviewDecision,
  useSendInvoiceMail,
} from '../../api/queries';
import { TextField } from '../../components/fields';
import { MailList } from '../../components/MailList';
import { PdfButton } from '../../components/PdfButton';
import { InvoiceDunning } from '../dunning/DunningPages';
import { formatAddressLines } from '../../customers';
import { formatDateTime } from '../../format';
import {
  INVOICE_KIND_LABELS,
  INVOICE_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  formatIban,
  invoiceTitle,
  type Invoice,
  type InvoiceSummary,
} from '../../invoices';
import { formatDate } from '../../legalEntities';
import { monthLabel } from '../../accountingExport';
import { claimText } from '../../insurers';
import { centsToInput, formatEuro, parseEuro } from '../../money';
import { isoToVienna } from '../../viennaTime';
import { hasRole } from '../../roles';

/** „Offen 310,90 €“, „Bezahlt“ … und „Überfällig“; leer für Entwürfe und Stornorechnungen. */
function PaymentState({
  invoice,
}: {
  invoice: Pick<InvoiceSummary, 'paymentStatus' | 'openCents' | 'overdue'>;
}) {
  if (!invoice.paymentStatus) return <>–</>;
  const open =
    invoice.openCents && invoice.openCents > 0 ? ` · offen ${formatEuro(invoice.openCents)}` : '';
  return (
    <>
      {PAYMENT_STATUS_LABELS[invoice.paymentStatus]}
      {invoice.paymentStatus === 'partially_paid' || invoice.paymentStatus === 'open' ? open : ''}
      {invoice.overdue && <span className="badge badge-overdue">Überfällig</span>}
    </>
  );
}

function InvoiceRows({ items, showJob }: { items: InvoiceSummary[]; showJob: boolean }) {
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th scope="col">Nummer</th>
          <th scope="col">Datum</th>
          <th scope="col">Empfänger</th>
          {showJob && <th scope="col">Auftrag</th>}
          <th scope="col">Betrag</th>
          <th scope="col">Fällig</th>
          <th scope="col">Status</th>
          <th scope="col">Zahlung</th>
        </tr>
      </thead>
      <tbody>
        {items.map((invoice) => (
          <tr key={invoice.id}>
            <th scope="row">
              <Link to={`/rechnungen/${invoice.id}`}>{invoice.number ?? 'Entwurf'}</Link>
              {invoice.kind === 'cancellation' && <span className="badge">Storno</span>}
              {invoice.billingMonth && <span className="badge">Sammelrechnung</span>}
            </th>
            <td>{invoice.issueDate ? formatDate(invoice.issueDate) : '–'}</td>
            <td>{invoice.recipientName}</td>
            {showJob && (
              <td>
                {invoice.jobId ? (
                  <Link to={`/auftraege/${invoice.jobId}`}>{invoice.jobNumber}</Link>
                ) : (
                  `${monthLabel(invoice.billingMonth ?? '')}, ${invoice.sectionCount ?? 0} Einsätze`
                )}
              </td>
            )}
            <td>{formatEuro(invoice.grossTotalCents)}</td>
            <td>{invoice.dueDate ? formatDate(invoice.dueDate) : '–'}</td>
            <td>{INVOICE_STATUS_LABELS[invoice.status]}</td>
            <td>
              <PaymentState invoice={invoice} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Rechnungen eines Auftrags auf der Auftragskarte. */
export function JobInvoices({ jobId }: { jobId: string }) {
  const invoices = useInvoices(jobId);
  if (invoices.isPending) return <p role="status">Rechnungen werden geladen …</p>;
  if (invoices.isError) return <p role="alert">Die Rechnungen konnten nicht geladen werden.</p>;
  if (invoices.data.items.length === 0) return <p>Noch keine Rechnung.</p>;
  return <InvoiceRows items={invoices.data.items} showJob={false} />;
}

export function InvoiceListPage() {
  const [search, setSearch] = useSearchParams();
  const onlyOpen = search.get('offen') === '1';
  const invoices = useInvoices(undefined, undefined, onlyOpen);
  return (
    <section>
      <div className="page-header">
        <h1>Rechnungen</h1>
      </div>
      <p className="lead">
        Rechnungen entstehen aus der Abrechnung eines Einsatzes auf der Auftragskarte. Ab der Nummer
        sind sie unveränderlich.
      </p>
      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={onlyOpen}
          onChange={(event) => setSearch(event.target.checked ? { offen: '1' } : {})}
        />
        Nur offene, die älteste Fälligkeit zuerst
      </label>
      {invoices.isPending && <p role="status">Rechnungen werden geladen …</p>}
      {invoices.isError && (
        <p role="alert" className="notice">
          Die Rechnungen konnten nicht geladen werden. Bitte später erneut versuchen.
        </p>
      )}
      {invoices.data && invoices.data.items.length === 0 && (
        <p>{onlyOpen ? 'Keine offenen Rechnungen.' : 'Noch keine Rechnung ausgestellt.'}</p>
      )}
      {invoices.data && invoices.data.items.length > 0 && (
        <InvoiceRows items={invoices.data.items} showJob />
      )}
    </section>
  );
}

function Party({ heading, party }: { heading: string; party: Invoice['recipient'] }) {
  return (
    <div>
      <h2>{heading}</h2>
      <address>
        {party.name}
        {formatAddressLines(party.address).map((line) => (
          <span key={line}>
            <br />
            {line}
          </span>
        ))}
      </address>
      {party.customerNumber !== undefined && (
        <p className="hint">Kundennummer {party.customerNumber}</p>
      )}
      {party.vatId && <p className="hint">UID {party.vatId}</p>}
    </div>
  );
}

/** Download with the login token: fetch the PDF as blob and hand it to the browser. */
function DownloadPdf({ invoice }: { invoice: Invoice }) {
  const api = useApi();
  return (
    <PdfButton
      fileName={`${invoiceTitle(invoice).replace(/\s+/g, '-')}.pdf`}
      load={() =>
        api.GET('/invoices/{invoiceId}/pdf', {
          params: { path: { invoiceId: invoice.id } },
          parseAs: 'blob',
        })
      }
    />
  );
}

/** Prüfkorb: ausstellen mit Nummer oder verwerfen. */
function ReviewActions({ invoice }: { invoice: Invoice }) {
  const decide = useReviewDecision(invoice);
  const [discarding, setDiscarding] = useState(false);
  return (
    <>
      <button
        type="button"
        className="button-primary"
        disabled={decide.isPending}
        onClick={() => decide.mutate('release')}
      >
        Freigeben und ausstellen
      </button>
      {discarding ? (
        <span className="row-actions" role="group" aria-label="Entwurf verwerfen">
          <button
            type="button"
            disabled={decide.isPending}
            onClick={() => decide.mutate('discard')}
          >
            Verwerfen bestätigen
          </button>
          <button type="button" className="button-link" onClick={() => setDiscarding(false)}>
            Abbrechen
          </button>
        </span>
      ) : (
        <button type="button" onClick={() => setDiscarding(true)}>
          Verwerfen
        </button>
      )}
      {decide.isError && (
        <p className="notice" role="alert">
          {decide.error instanceof ApiError && decide.error.status === 409
            ? (decide.error.problem?.detail ?? 'Das ist nicht möglich.')
            : 'Das hat nicht geklappt. Bitte erneut versuchen.'}
        </p>
      )}
    </>
  );
}

/** Prüfkorb: Rechnungsentwürfe, die eine Prüfregel zurückhält. */
export function ReviewQueuePage() {
  const queue = useInvoices(undefined, 'in_review');
  return (
    <section>
      <div className="page-header">
        <h1>Prüfkorb</h1>
      </div>
      <p className="lead">
        Hier warten Rechnungen ohne Nummer, bei denen eine Prüfregel greift. Freigeben stellt sie
        aus, Verwerfen gibt die Abrechnung wieder frei.
      </p>
      {queue.isPending && <p role="status">Prüfkorb wird geladen …</p>}
      {queue.isError && (
        <p role="alert" className="notice">
          Der Prüfkorb konnte nicht geladen werden.
        </p>
      )}
      {queue.data && queue.data.items.length === 0 && <p>Der Prüfkorb ist leer.</p>}
      {queue.data && queue.data.items.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Empfänger</th>
              <th scope="col">Auftrag</th>
              <th scope="col">Betrag</th>
              <th scope="col">Gründe</th>
            </tr>
          </thead>
          <tbody>
            {queue.data.items.map((invoice) => (
              <tr key={invoice.id}>
                <th scope="row">
                  <Link to={`/rechnungen/${invoice.id}`}>{invoice.recipientName}</Link>
                </th>
                <td>
                  <Link to={`/auftraege/${invoice.jobId}`}>{invoice.jobNumber}</Link>
                </td>
                <td>{formatEuro(invoice.grossTotalCents)}</td>
                <td>{(invoice.reviewReasons ?? []).map((reason) => reason.text).join('; ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Storno mit Grund; danach geht es zur neuen Stornorechnung. */
function CancelInvoice({ invoice }: { invoice: Invoice }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const navigate = useNavigate();
  const cancel = useCancelInvoice(invoice);
  const reasonId = useId();
  const problem =
    cancel.error instanceof ApiError && cancel.error.status === 400
      ? 'Bitte einen Grund angeben.'
      : cancel.error instanceof ApiError && cancel.error.status === 409
        ? (cancel.error.problem?.detail ?? 'Das ist nicht möglich.')
        : cancel.error
          ? 'Stornieren hat nicht geklappt. Bitte erneut versuchen.'
          : undefined;

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Stornieren
      </button>
    );
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    cancel.mutate(reason.trim(), {
      onSuccess: (cancellation) => navigate(`/rechnungen/${cancellation.id}`),
    });
  }
  return (
    <form className="confirm" aria-label="Rechnung stornieren" onSubmit={submit} noValidate>
      <p>
        Das Storno ist eine eigene Rechnung mit eigener Nummer und negativen Beträgen. Danach lässt
        sich die Abrechnung des Einsatzes ändern und neu verrechnen.
      </p>
      <label htmlFor={reasonId}>Grund des Stornos</label>
      <input id={reasonId} value={reason} onChange={(event) => setReason(event.target.value)} />
      {problem && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}
      <div className="row-actions">
        <button type="submit" className="button-primary" disabled={cancel.isPending}>
          {cancel.isPending ? 'Wird storniert …' : 'Stornorechnung ausstellen'}
        </button>
        <button type="button" className="button-link" onClick={() => setOpen(false)}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

/** Adresse vorbelegt mit der aktuellen des Rechnungsempfängers. */
function SendMailForm({ invoice, onClose }: { invoice: Invoice; onClose: () => void }) {
  // A collective invoice: all its jobs share the bill-to customer.
  const job = useJob(invoice.jobId ?? invoice.sections?.[0]?.jobId ?? '');
  const customer = useCustomer(job.data?.billTo.id ?? '');
  const [to, setTo] = useState<string>();
  const send = useSendInvoiceMail(invoice);
  const inputId = useId();
  const address = to ?? customer.data?.email ?? '';
  const problem =
    send.error instanceof ApiError && send.error.status === 400
      ? 'Bitte eine gültige E-Mail-Adresse eingeben.'
      : send.error instanceof ApiError && send.error.status === 409
        ? (send.error.problem?.detail ?? 'Das ist nicht möglich.')
        : send.error
          ? 'Das hat nicht geklappt. Bitte erneut versuchen.'
          : undefined;

  function submit(event: FormEvent) {
    event.preventDefault();
    send.mutate(address.trim(), { onSuccess: onClose });
  }
  return (
    <form className="confirm" aria-label="Rechnung per E-Mail senden" onSubmit={submit} noValidate>
      <label htmlFor={inputId}>E-Mail-Adresse</label>
      <input
        id={inputId}
        type="email"
        autoComplete="off"
        value={address}
        onChange={(event) => setTo(event.target.value)}
      />
      {problem && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}
      <div className="row-actions">
        <button type="submit" className="button-primary" disabled={send.isPending}>
          {send.isPending ? 'Wird angelegt …' : 'Senden'}
        </button>
        <button type="button" className="button-link" onClick={onClose}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

/** Versand per E-Mail: was hinausging, warum nichts, und noch einmal senden. */
function InvoiceMails({ invoice }: { invoice: Invoice }) {
  const mails = useMails({ invoiceId: invoice.id });
  const me = useMe();
  const [open, setOpen] = useState(false);
  const canSend = hasRole(me.data?.roles ?? [], 'dispatcher', 'accounting');

  if (mails.isPending) return <p role="status">E-Mail-Versand wird geladen …</p>;
  if (mails.isError) {
    return <p role="alert">Der E-Mail-Versand konnte nicht geladen werden.</p>;
  }
  const { items, sendingEnabled } = mails.data;
  return (
    <section aria-label="E-Mail-Versand">
      <h2>E-Mail-Versand</h2>
      {!sendingEnabled ? (
        <p className="notice" role="status">
          Der Mailversand ist noch nicht eingerichtet. Bitte das PDF herunterladen und per Post oder
          selbst per E-Mail schicken.
        </p>
      ) : items.length === 0 ? (
        <p className="notice" role="status">
          Nicht per E-Mail verschickt, z. B. weil beim Rechnungsempfänger keine E-Mail-Adresse
          hinterlegt war. Bitte per Post schicken oder per E-Mail senden.
        </p>
      ) : (
        <MailList items={items} showKind />
      )}
      {sendingEnabled &&
        canSend &&
        (open ? (
          <SendMailForm invoice={invoice} onClose={() => setOpen(false)} />
        ) : (
          <button type="button" onClick={() => setOpen(true)}>
            Per E-Mail senden
          </button>
        ))}
    </section>
  );
}

const todayInVienna = () => isoToVienna(new Date().toISOString()).date;

/** Zahlung erfassen: Tag und Betrag, vorbelegt mit heute und dem offenen Betrag. */
function RecordPayment({ invoice, onDone }: { invoice: Invoice; onDone: () => void }) {
  const [paidOn, setPaidOn] = useState(todayInVienna);
  const [amount, setAmount] = useState(centsToInput(invoice.openCents ?? 0));
  const [note, setNote] = useState('');
  const [amountError, setAmountError] = useState<string>();
  const change = usePaymentChange(invoice);
  const serverErrors =
    change.error instanceof ApiError && change.error.status === 400
      ? Object.fromEntries(
          (change.error.problem?.errors ?? []).map((error) => [error.pointer, error.detail]),
        )
      : {};

  function submit(event: FormEvent) {
    event.preventDefault();
    const cents = parseEuro(amount);
    if (cents === undefined || cents <= 0) {
      setAmountError('Bitte einen Betrag wie 310,90 eingeben.');
      return;
    }
    setAmountError(undefined);
    change.mutate(
      { record: { paidOn, amountCents: cents, ...(note.trim() ? { note: note.trim() } : {}) } },
      { onSuccess: onDone },
    );
  }
  return (
    <form className="confirm" aria-label="Zahlung erfassen" onSubmit={submit} noValidate>
      <div className="field-row">
        <TextField
          label="Zahlungseingang am"
          type="date"
          value={paidOn}
          onChange={setPaidOn}
          error={serverErrors['/paidOn']}
        />
        <TextField
          label="Betrag (€)"
          value={amount}
          onChange={setAmount}
          error={amountError ?? serverErrors['/amountCents']}
        />
        <TextField
          label="Notiz"
          hint="Z. B. Überweisung oder bar"
          value={note}
          onChange={setNote}
        />
      </div>
      {change.isError && !(change.error instanceof ApiError && change.error.status === 400) && (
        <p className="notice" role="alert">
          {change.error instanceof ApiError && change.error.status === 409
            ? (change.error.problem?.detail ?? 'Das ist nicht möglich.')
            : 'Das hat nicht geklappt. Bitte erneut versuchen.'}
        </p>
      )}
      <div className="row-actions">
        <button type="submit" className="button-primary" disabled={change.isPending}>
          Zahlung speichern
        </button>
        <button type="button" className="button-link" onClick={onDone}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

/** Zahlungen einer Rechnung: Stand, Liste, erfassen und entfernen (Buchhaltung). */
function InvoicePayments({ invoice }: { invoice: Invoice }) {
  const payments = usePayments(invoice.id);
  const me = useMe();
  const change = usePaymentChange(invoice);
  const [open, setOpen] = useState(false);
  const accounting = hasRole(me.data?.roles ?? [], 'accounting');
  const status = invoice.paymentStatus;
  if (!status) return null;
  const owed = invoice.status === 'cancelled' ? 0 : invoice.grossTotalCents;
  return (
    <section aria-label="Zahlungen">
      <h2>Zahlungen</h2>
      <p>
        <span className="badge">{PAYMENT_STATUS_LABELS[status]}</span>
        {invoice.overdue && <span className="badge badge-overdue">Überfällig</span>} Bezahlt{' '}
        {formatEuro(invoice.paidCents ?? 0)} von {formatEuro(owed)}
        {(invoice.openCents ?? 0) > 0 && <>, offen {formatEuro(invoice.openCents ?? 0)}</>}
        {status === 'overpaid' && (
          <>
            , zu viel {formatEuro((invoice.paidCents ?? 0) - owed)}: bitte gutschreiben oder
            zurückzahlen
          </>
        )}
        .
      </p>
      {payments.isPending && <p role="status">Zahlungen werden geladen …</p>}
      {payments.isError && <p role="alert">Die Zahlungen konnten nicht geladen werden.</p>}
      {payments.data && payments.data.items.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Eingang</th>
              <th scope="col">Betrag</th>
              <th scope="col">Notiz</th>
              <th scope="col">Erfasst von</th>
              {accounting && <th scope="col">Aktion</th>}
            </tr>
          </thead>
          <tbody>
            {payments.data.items.map((payment) => (
              <tr key={payment.id}>
                <th scope="row">{formatDate(payment.paidOn)}</th>
                <td>{formatEuro(payment.amountCents)}</td>
                <td>{payment.note ?? '–'}</td>
                <td>{payment.recordedBy}</td>
                {accounting && (
                  <td>
                    {payment.exported ? (
                      'An Steuerberater übergeben'
                    ) : (
                      <button
                        type="button"
                        className="button-link"
                        disabled={change.isPending}
                        aria-label={`Zahlung vom ${formatDate(payment.paidOn)} über ${formatEuro(payment.amountCents)} entfernen`}
                        onClick={() => change.mutate({ remove: payment.id })}
                      >
                        Entfernen
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {change.isError && (
        <p className="notice" role="alert">
          {change.error instanceof ApiError && change.error.status === 409
            ? (change.error.problem?.detail ?? 'Das ist nicht möglich.')
            : 'Das hat nicht geklappt. Bitte erneut versuchen.'}
        </p>
      )}
      {accounting &&
        invoice.status === 'issued' &&
        (open ? (
          <RecordPayment invoice={invoice} onDone={() => setOpen(false)} />
        ) : (
          <button type="button" onClick={() => setOpen(true)}>
            Zahlung erfassen
          </button>
        ))}
    </section>
  );
}

export function InvoicePage() {
  const { invoiceId = '' } = useParams();
  const invoice = useInvoice(invoiceId);
  const me = useMe();

  if (invoice.isPending) return <p role="status">Rechnung wird geladen …</p>;
  if (invoice.isError) {
    const missing = invoice.error instanceof ApiError && [400, 404].includes(invoice.error.status);
    return (
      <section>
        <h1>{missing ? 'Diese Rechnung gibt es nicht' : 'Rechnung nicht verfügbar'}</h1>
        <p role="alert">
          {missing
            ? 'Vielleicht ist der Link veraltet.'
            : 'Die Rechnung konnte nicht geladen werden. Bitte später erneut versuchen.'}
        </p>
        <p>
          <Link to="/rechnungen">Zur Liste</Link>
        </p>
      </section>
    );
  }
  const data = invoice.data;
  const location = data.serviceLocation;

  return (
    <section className="invoice">
      <p>
        <Link to="/rechnungen">← Rechnungen</Link>
      </p>
      <div className="page-header">
        <div>
          <h1>{invoiceTitle(data)}</h1>
          <p className="meta">
            <span className="badge">{INVOICE_STATUS_LABELS[data.status]}</span>
            {data.issuedAt && <> Ausgestellt am {formatDateTime(data.issuedAt)}</>}
          </p>
        </div>
        <div className="row-actions">
          {data.status === 'in_review' &&
            hasRole(me.data?.roles ?? [], 'dispatcher', 'accounting') && (
              <ReviewActions invoice={data} />
            )}
          {data.number && <DownloadPdf invoice={data} />}
          {data.kind === 'invoice' &&
            data.status === 'issued' &&
            hasRole(me.data?.roles ?? [], 'accounting') && <CancelInvoice invoice={data} />}
        </div>
      </div>
      {data.status === 'in_review' && (
        <div className="notice" role="status">
          <p>Im Prüfkorb, noch ohne Nummer. Gründe:</p>
          <ul>
            {(data.reviewReasons ?? []).map((reason) => (
              <li key={reason.rule}>{reason.text}</li>
            ))}
          </ul>
        </div>
      )}
      {data.status === 'discarded' && (
        <p className="notice" role="status">
          Verworfen. Die Abrechnung des Einsatzes lässt sich wieder ändern und neu verrechnen.
        </p>
      )}
      {data.cancelledBy && (
        <p className="notice" role="status">
          Storniert mit{' '}
          <Link to={`/rechnungen/${data.cancelledBy.id}`}>
            Stornorechnung {data.cancelledBy.number}
          </Link>
          {data.cancelledBy.issueDate && ` vom ${formatDate(data.cancelledBy.issueDate)}`}.
        </p>
      )}
      {data.cancels && (
        <p className="notice" role="status">
          Hebt <Link to={`/rechnungen/${data.cancels.id}`}>Rechnung {data.cancels.number}</Link>
          {data.cancels.issueDate && ` vom ${formatDate(data.cancels.issueDate)}`} vollständig auf.
          {data.cancellationReason && ` Grund: ${data.cancellationReason}`}
        </p>
      )}

      <InvoicePayments invoice={data} />
      {data.kind === 'invoice' && data.number && <InvoiceDunning invoice={data} />}
      {data.number && <InvoiceMails invoice={data} />}

      <div className="card-grid">
        <Party heading="Rechnungsempfänger" party={data.recipient} />
        {data.client && <Party heading="Auftraggeber" party={data.client} />}
        <div>
          <h2>Angaben</h2>
          <dl className="details">
            <dt>Rechnungsdatum</dt>
            <dd>{data.issueDate ? formatDate(data.issueDate) : '–'}</dd>
            {data.billingMonth ? (
              <>
                <dt>Abrechnungsmonat</dt>
                <dd>{monthLabel(data.billingMonth)}</dd>
                <dt>Einsätze</dt>
                <dd>{data.sections?.length ?? 0}</dd>
              </>
            ) : (
              <>
                <dt>Leistungsdatum</dt>
                <dd>{formatDate(data.serviceDate)}</dd>
                <dt>Auftrag</dt>
                <dd>
                  <Link to={`/auftraege/${data.jobId}`}>{data.jobNumber}</Link>
                </dd>
              </>
            )}
            {data.purchaseOrderNumber && (
              <>
                <dt>Bestellnummer</dt>
                <dd>{data.purchaseOrderNumber}</dd>
              </>
            )}
            <dt>Leistungsort</dt>
            <dd>
              {formatAddressLines(location.address).join(', ')}
              {location.unit && `, ${location.unit}`}
              {location.managerReference && ` (Objektnummer ${location.managerReference})`}
            </dd>
            {data.insurance && (
              <>
                <dt>Versicherungsfall</dt>
                <dd>
                  {claimText(data.insurance)}, Versicherungsnehmer {data.insurance.policyholderName}
                </dd>
              </>
            )}
          </dl>
        </div>
      </div>

      <h2>Positionen</h2>
      <table className="data-table billing-table">
        <thead>
          <tr>
            <th scope="col">Position</th>
            <th scope="col">Menge</th>
            <th scope="col">Einzelpreis</th>
            <th scope="col">Betrag</th>
          </tr>
        </thead>
        {data.sections ? (
          data.sections.map((section) => (
            <tbody
              key={section.visitId}
              aria-label={`Einsatz am ${formatDate(section.serviceDate)}`}
            >
              <tr className="section-heading">
                <th scope="rowgroup" colSpan={4}>
                  {formatDate(section.serviceDate)} ·{' '}
                  <Link to={`/auftraege/${section.jobId}`}>Auftrag {section.jobNumber}</Link>
                  {section.unit && ` · ${section.unit}`}
                  {section.purchaseOrderNumber && ` · Bestellnummer ${section.purchaseOrderNumber}`}
                  {section.client && ` · Im Auftrag von ${section.client.name}`}
                </th>
              </tr>
              {section.lineItems.map((item, index) => (
                <tr key={index}>
                  <th scope="row">{item.description}</th>
                  <td>{item.quantity}</td>
                  <td>{formatEuro(item.unitPriceCents)}</td>
                  <td>{formatEuro(item.amountCents)}</td>
                </tr>
              ))}
              <tr className="subtotal">
                <th scope="row" colSpan={3}>
                  Zwischensumme netto
                </th>
                <td>{formatEuro(section.netTotalCents)}</td>
              </tr>
            </tbody>
          ))
        ) : (
          <tbody>
            {data.lineItems.map((item, index) => (
              <tr key={index}>
                <th scope="row">{item.description}</th>
                <td>{item.quantity}</td>
                <td>{formatEuro(item.unitPriceCents)}</td>
                <td>{formatEuro(item.amountCents)}</td>
              </tr>
            ))}
          </tbody>
        )}
        <tfoot>
          {data.vat.ratePercent > 0 && (
            <>
              <tr>
                <th scope="row" colSpan={3}>
                  Summe netto
                </th>
                <td>{formatEuro(data.netTotalCents)}</td>
              </tr>
              <tr>
                <th scope="row" colSpan={3}>
                  Umsatzsteuer {data.vat.ratePercent} %
                </th>
                <td>{formatEuro(data.vatCents)}</td>
              </tr>
            </>
          )}
          <tr>
            <th scope="row" colSpan={3}>
              Gesamtbetrag
            </th>
            <td>{formatEuro(data.grossTotalCents)}</td>
          </tr>
        </tfoot>
      </table>
      {data.vat.note && <p>{data.vat.note}</p>}
      {data.dueDate && (
        <p>
          Zahlbar ohne Abzug bis {formatDate(data.dueDate)}
          {data.paymentTermDays !== undefined && ` (${data.paymentTermDays} Tage)`}.
        </p>
      )}

      <h2>Rechnungssteller</h2>
      <p>
        {data.seller.name}, {formatAddressLines(data.seller.address).join(', ')}
        {data.seller.vatId && `, UID ${data.seller.vatId}`}
      </p>
      {data.bankAccount && (
        <p>
          Bankverbindung: IBAN {formatIban(data.bankAccount.iban)}
          {data.bankAccount.bic && `, BIC ${data.bankAccount.bic}`}
          {data.bankAccount.bankName && `, ${data.bankAccount.bankName}`}
        </p>
      )}
    </section>
  );
}
