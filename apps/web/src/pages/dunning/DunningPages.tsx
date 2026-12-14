import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useApi } from '../../api/ApiProvider';
import { ApiError } from '../../api/errors';
import {
  useCreateDunningNotice,
  useDueDunning,
  useDunningHold,
  useDunningNotices,
  useDunningSettings,
  useMe,
  useSaveDunningSettings,
} from '../../api/queries';
import { PdfButton } from '../../components/PdfButton';
import { CheckboxField, TextField } from '../../components/fields';
import {
  basisPointsToInput,
  DUNNING_LEVEL_LABELS,
  DUNNING_STAGE_LABELS,
  noticeFileName,
  parsePercent,
  type DunningDue,
  type DunningNotice,
  type DunningSettings,
} from '../../dunning';
import { formatDate } from '../../legalEntities';
import type { Invoice } from '../../invoices';
import { formatEuro } from '../../money';
import { hasRole } from '../../roles';

/** Erinnerung oder Mahnung als PDF, z. B. für den Postweg. */
export function NoticePdf({ notice }: { notice: DunningNotice }) {
  const api = useApi();
  return (
    <PdfButton
      label={`PDF: ${DUNNING_LEVEL_LABELS[notice.level]}`}
      fileName={noticeFileName(notice)}
      load={() =>
        api.GET('/dunning-notices/{dunningNoticeId}/pdf', {
          params: { path: { dunningNoticeId: notice.id } },
          parseAs: 'blob',
        })
      }
    />
  );
}

function DueRows({
  items,
  canCreate,
  onCreated,
}: {
  items: DunningDue[];
  canCreate: boolean;
  onCreated: (notice: DunningNotice) => void;
}) {
  const create = useCreateDunningNotice();
  return (
    <>
      {create.isError && (
        <p className="notice" role="alert">
          {create.error instanceof ApiError && create.error.status === 409
            ? (create.error.problem?.detail ?? 'Das ist nicht möglich.')
            : 'Das hat nicht geklappt. Bitte erneut versuchen.'}
        </p>
      )}
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">Rechnung</th>
            <th scope="col">Empfänger</th>
            <th scope="col">Fällig seit</th>
            <th scope="col">Tage</th>
            <th scope="col">Offen</th>
            <th scope="col">Zuletzt</th>
            <th scope="col">Versand</th>
            {canCreate && <th scope="col">Aktion</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.invoiceId}>
              <th scope="row">
                <Link to={`/rechnungen/${item.invoiceId}`}>{item.invoiceNumber}</Link>
              </th>
              <td>{item.recipientName}</td>
              <td>{formatDate(item.dueDate)}</td>
              <td>{item.daysOverdue}</td>
              <td>{formatEuro(item.openCents)}</td>
              <td>
                {item.lastLevel && item.lastIssueDate
                  ? `${DUNNING_LEVEL_LABELS[item.lastLevel]} vom ${formatDate(item.lastIssueDate)}`
                  : '–'}
              </td>
              <td>{item.delivery === 'mail' ? 'per E-Mail' : 'per Post'}</td>
              {canCreate && (
                <td>
                  {item.stage !== 'collection' && (
                    <button
                      type="button"
                      disabled={create.isPending}
                      aria-label={`${DUNNING_STAGE_LABELS[item.stage]} zu Rechnung ${item.invoiceNumber} erstellen`}
                      onClick={() =>
                        create.mutate(
                          { invoiceId: item.invoiceId, jobId: item.jobId },
                          { onSuccess: onCreated },
                        )
                      }
                    >
                      {DUNNING_STAGE_LABELS[item.stage]} erstellen
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** Mahnungen: was heute fällig ist, und was an Inkasso oder Anwalt geht. */
export function DunningPage() {
  const due = useDueDunning();
  const me = useMe();
  const [created, setCreated] = useState<DunningNotice[]>([]);
  const canCreate = hasRole(me.data?.roles ?? [], 'accounting');
  const items = due.data?.items ?? [];
  const held = items.filter((item) => item.hold);
  const letters = items.filter((item) => !item.hold && item.stage !== 'collection');
  const collection = items.filter((item) => !item.hold && item.stage === 'collection');
  const onCreated = (notice: DunningNotice) => setCreated((list) => [notice, ...list]);

  return (
    <section>
      <div className="page-header">
        <h1>Mahnungen</h1>
      </div>
      <p className="lead">
        Ausgestellte Rechnungen mit offenem Betrag, bei denen heute eine Zahlungserinnerung oder
        Mahnung fällig ist. Die Erinnerung ist kostenlos, Mahnungen verlangen Verzugszinsen und bei
        Unternehmen 40 € Pauschale. Erfasste Zahlungen zählen bis heute.
      </p>
      {created.length > 0 && (
        <div className="notice" role="status">
          <ul>
            {created.map((notice) => (
              <li key={notice.id}>
                {DUNNING_LEVEL_LABELS[notice.level]} zu Rechnung {notice.invoiceNumber} über{' '}
                {formatEuro(notice.totalCents)} erstellt, Frist {formatDate(notice.deadline)}.{' '}
                {notice.mailRecipient
                  ? `Geht per E-Mail an ${notice.mailRecipient}.`
                  : 'Bitte das PDF per Post schicken.'}{' '}
                <NoticePdf notice={notice} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {due.isPending && <p role="status">Mahnungen werden geladen …</p>}
      {due.isError && (
        <p className="notice" role="alert">
          Die Mahnungen konnten nicht geladen werden.
        </p>
      )}
      {due.data && (
        <>
          <h2>Heute fällig</h2>
          {letters.length === 0 ? (
            <p>Keine Erinnerung oder Mahnung fällig.</p>
          ) : (
            <DueRows items={letters} canCreate={canCreate} onCreated={onCreated} />
          )}
          {held.length > 0 && (
            <section aria-label="Mit Mahnsperre">
              <h2>Mit Mahnsperre</h2>
              <p>Fällig, aber gesperrt; am Tag nach dem Enddatum stehen sie wieder oben.</p>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Rechnung</th>
                    <th scope="col">Empfänger</th>
                    <th scope="col">Offen</th>
                    <th scope="col">Gesperrt bis</th>
                    <th scope="col">Grund</th>
                  </tr>
                </thead>
                <tbody>
                  {held.map((item) => (
                    <tr key={item.invoiceId}>
                      <th scope="row">
                        <Link to={`/rechnungen/${item.invoiceId}`}>{item.invoiceNumber}</Link>
                      </th>
                      <td>{item.recipientName}</td>
                      <td>{formatEuro(item.openCents)}</td>
                      <td>{item.hold ? formatDate(item.hold.until) : ''}</td>
                      <td>{item.hold?.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {collection.length > 0 && (
            <section aria-label="Für Inkasso oder Anwalt">
              <h2>Für Inkasso oder Anwalt</h2>
              <p>Alle Mahnstufen sind verschickt und die letzte Frist ist vorbei.</p>
              <DueRows items={collection} canCreate={false} onCreated={onCreated} />
            </section>
          )}
        </>
      )}
    </section>
  );
}

/** Mahnsperre setzen oder ändern: Grund und letzter gesperrter Tag. */
function HoldForm({ invoice, onDone }: { invoice: Invoice; onDone: () => void }) {
  const [reason, setReason] = useState(invoice.dunningHold?.reason ?? '');
  const [until, setUntil] = useState(invoice.dunningHold?.until ?? '');
  const change = useDunningHold(invoice);
  const errors =
    change.error instanceof ApiError && change.error.status === 400
      ? Object.fromEntries(
          (change.error.problem?.errors ?? []).map((error) => [error.pointer, error.detail]),
        )
      : {};
  function submit(event: FormEvent) {
    event.preventDefault();
    change.mutate({ reason: reason.trim(), until }, { onSuccess: onDone });
  }
  return (
    <form className="confirm" aria-label="Mahnsperre" onSubmit={submit} noValidate>
      <p>
        Bis einschließlich zum Enddatum entsteht keine Erinnerung oder Mahnung. Am Tag danach ist
        eine fällige Stufe sofort wieder dran. Höchstens 180 Tage.
      </p>
      <div className="field-row">
        <TextField
          label="Grund"
          hint="Z. B. Kunde reklamiert, Ratenzahlung vereinbart"
          value={reason}
          onChange={setReason}
          error={errors['/reason']}
        />
        <TextField
          label="Gesperrt bis"
          type="date"
          value={until}
          onChange={setUntil}
          error={errors['/until']}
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
          Mahnsperre speichern
        </button>
        <button type="button" className="button-link" onClick={onDone}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

/** Erinnerungen, Mahnungen und Mahnsperre auf der Rechnungskarte. */
export function InvoiceDunning({ invoice }: { invoice: Invoice }) {
  const notices = useDunningNotices(invoice.id);
  const me = useMe();
  const lift = useDunningHold(invoice);
  const [editing, setEditing] = useState(false);
  const accounting = hasRole(me.data?.roles ?? [], 'accounting');
  const hold = invoice.dunningHold;
  const items = notices.data?.items ?? [];
  const canHold = accounting && invoice.status === 'issued' && (invoice.openCents ?? 0) > 0;
  if (items.length === 0 && !hold && !canHold) return null;
  return (
    <section aria-label="Mahnungen">
      <h2>Mahnungen</h2>
      {hold && (
        <p className="notice" role="status">
          Mahnsperre bis {formatDate(hold.until)}: {hold.reason} (gesetzt von {hold.setBy})
        </p>
      )}
      {items.length > 0 && (
        <ul className="dunning-list">
          {items.map((notice) => (
            <li key={notice.id}>
              {DUNNING_LEVEL_LABELS[notice.level]} vom {formatDate(notice.issueDate)} über{' '}
              {formatEuro(notice.totalCents)}
              {notice.interestCents > 0 && <> (Zinsen {formatEuro(notice.interestCents)})</>}
              {notice.feeCents > 0 && <> (Pauschale {formatEuro(notice.feeCents)})</>}, Frist{' '}
              {formatDate(notice.deadline)},{' '}
              {notice.mailRecipient ? `per E-Mail an ${notice.mailRecipient}` : 'per Post'}{' '}
              <NoticePdf notice={notice} />
            </li>
          ))}
        </ul>
      )}
      {canHold &&
        (editing ? (
          <HoldForm invoice={invoice} onDone={() => setEditing(false)} />
        ) : (
          <div className="row-actions">
            <button type="button" onClick={() => setEditing(true)}>
              {hold ? 'Mahnsperre ändern' : 'Mahnsperre setzen'}
            </button>
            {hold && (
              <button
                type="button"
                className="button-link"
                disabled={lift.isPending}
                onClick={() => lift.mutate('lift')}
              >
                Mahnsperre aufheben
              </button>
            )}
          </div>
        ))}
    </section>
  );
}

const DAY_FIELDS = [
  ['reminderDays', 'Zahlungserinnerung, Tage nach der Fälligkeit'],
  ['firstDunningDays', '1. Mahnung, Tage nach der Erinnerung'],
  ['secondDunningDays', '2. Mahnung, Tage nach der 1. Mahnung'],
  ['collectionDays', 'Inkasso oder Anwalt, Tage nach der 2. Mahnung'],
] as const;

/** Admin-Portal: Fristen, Zinsen, Pauschale und Basiszinssätze. */
export function DunningSettingsPage() {
  const settings = useDunningSettings();
  const save = useSaveDunningSettings();
  const [days, setDays] = useState<Record<string, string>>({});
  const [interest, setInterest] = useState(true);
  const [lumpSum, setLumpSum] = useState(true);
  const [rates, setRates] = useState<{ validFrom: string; percent: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!settings.data) return;
    const data = settings.data;
    setDays(Object.fromEntries(DAY_FIELDS.map(([key]) => [key, String(data[key])])));
    setInterest(data.interestEnabled);
    setLumpSum(data.lumpSumEnabled);
    setRates(
      data.baseRates.map((rate) => ({
        validFrom: rate.validFrom,
        percent: basisPointsToInput(rate.basisPoints),
      })),
    );
  }, [settings.data]);

  const serverErrors =
    save.error instanceof ApiError && save.error.status === 400
      ? Object.fromEntries(
          (save.error.problem?.errors ?? []).map((error) => [error.pointer, error.detail]),
        )
      : {};
  const errorAt = (pointer: string) => errors[pointer] ?? serverErrors[pointer];

  function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const found: Record<string, string> = {};
    const baseRates = rates.map((rate, index) => {
      const basisPoints = parsePercent(rate.percent);
      if (basisPoints === undefined) {
        found[`/baseRates/${index}/basisPoints`] = 'Bitte einen Satz wie 1,53 eingeben.';
      }
      return { validFrom: rate.validFrom, basisPoints: basisPoints ?? 0 };
    });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const body = {
      ...(Object.fromEntries(DAY_FIELDS.map(([key]) => [key, Number(days[key] ?? '')])) as Pick<
        DunningSettings,
        'reminderDays' | 'firstDunningDays' | 'secondDunningDays' | 'collectionDays'
      >),
      interestEnabled: interest,
      lumpSumEnabled: lumpSum,
      baseRates,
    };
    save.mutate(body, { onSuccess: () => setSaved(true) });
  }

  return (
    <section>
      <div className="page-header">
        <h1>Mahnwesen</h1>
      </div>
      <p className="lead">
        Wann Zahlungserinnerung und Mahnungen fällig sind, was sie verlangen und welcher
        Basiszinssatz gilt. Jede Erinnerung und Mahnung nennt als neue Frist den Tag, an dem die
        nächste Stufe fällig wird. Änderungen gelten für alles, was danach entsteht. Kein Rechtsrat:
        Sätze und Pauschale bitte bei Bedarf mit dem Steuerberater abstimmen.
      </p>
      {settings.isPending && <p role="status">Einstellungen werden geladen …</p>}
      {settings.isError && (
        <p className="notice" role="alert">
          Die Einstellungen konnten nicht geladen werden.
        </p>
      )}
      {settings.data && (
        <form className="form" aria-label="Mahnwesen" onSubmit={submit} noValidate>
          {save.isError && !(save.error instanceof ApiError && save.error.status === 400) && (
            <p className="notice" role="alert">
              Speichern hat nicht geklappt. Bitte erneut versuchen.
            </p>
          )}
          {saved && (
            <p className="notice" role="status">
              Gespeichert.
            </p>
          )}
          <div className="field-row">
            {DAY_FIELDS.map(([key, label]) => (
              <TextField
                key={key}
                className="field-narrow"
                label={label}
                type="number"
                value={days[key] ?? ''}
                onChange={(value) => setDays((current) => ({ ...current, [key]: value }))}
                error={errorAt(`/${key}`)}
              />
            ))}
          </div>
          <CheckboxField
            label="Mahnungen verlangen gesetzliche Verzugszinsen (Private 4 %, Unternehmen Basiszinssatz plus 9,2 Prozentpunkte)"
            checked={interest}
            onChange={setInterest}
          />
          <CheckboxField
            label="Mahnungen an Unternehmen verlangen 40 € Pauschale (§ 458 UGB)"
            checked={lumpSum}
            onChange={setLumpSum}
          />
          <h2>Basiszinssätze</h2>
          <p>
            Die OeNB legt den Basiszinssatz jedes Halbjahr fest. Maßgeblich ist der Satz am ersten
            Tag des Halbjahres.
          </p>
          {rates.map((rate, index) => (
            <div
              key={index}
              className="field-row"
              role="group"
              aria-label={`Basiszinssatz ${index + 1}`}
            >
              <TextField
                label="Gültig ab"
                type="date"
                value={rate.validFrom}
                onChange={(value) =>
                  setRates((list) =>
                    list.map((item, at) => (at === index ? { ...item, validFrom: value } : item)),
                  )
                }
                error={errorAt(`/baseRates/${index}/validFrom`)}
              />
              <TextField
                className="field-narrow"
                label="Satz (%)"
                value={rate.percent}
                onChange={(value) =>
                  setRates((list) =>
                    list.map((item, at) => (at === index ? { ...item, percent: value } : item)),
                  )
                }
                error={errorAt(`/baseRates/${index}/basisPoints`)}
              />
              <button
                type="button"
                className="button-link"
                onClick={() => setRates((list) => list.filter((_, at) => at !== index))}
              >
                Entfernen
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setRates((list) => [...list, { validFrom: '', percent: '' }])}
          >
            Basiszinssatz hinzufügen
          </button>
          <div className="form-actions">
            <button type="submit" className="button-primary" disabled={save.isPending}>
              Speichern
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
