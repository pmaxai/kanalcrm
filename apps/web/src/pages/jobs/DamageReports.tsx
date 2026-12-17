import { useId, useState } from 'react';
import { ApiError } from '../../api/errors';
import { useApi } from '../../api/ApiProvider';
import { useDamageReports, useSendDamageReport } from '../../api/queries';
import { PdfButton } from '../../components/PdfButton';
import { formatDateTime } from '../../format';
import type { DamageReport, Visit } from '../../visits';

/** Wer den Schadensbericht sieht und senden darf; der Server prüft selbst. */
export interface DamageReportAccess {
  visible: boolean;
  canSend: boolean;
  /** Versicherungsfall: dann auch an das Schadenpostfach der Versicherung */
  insured: boolean;
  jobNumber: string;
}

const REASONS: Record<DamageReport['reason'], string> = {
  invoice: 'mit der Rechnung',
  changed: 'nach Änderung von Bericht, Fotos oder Videos',
};

function state(report: DamageReport): string {
  if (report.mailPending) return 'wird gesendet';
  if (report.sentAt) return `gesendet am ${formatDateTime(report.sentAt)}`;
  return 'noch nicht gesendet';
}

/** „An Kunden senden“ und, bei einem Versicherungsfall, „An Versicherung senden“. */
function Send({
  report,
  jobId,
  insured,
}: {
  report: DamageReport;
  jobId: string;
  insured: boolean;
}) {
  const send = useSendDamageReport(jobId);
  const [sentTo, setSentTo] = useState<'customer' | 'insurer'>();
  const problem =
    send.error instanceof ApiError && send.error.status === 409
      ? (send.error.problem?.detail ?? 'Das ist nicht möglich.')
      : send.error
        ? 'Das hat nicht geklappt. Bitte erneut versuchen.'
        : undefined;

  function to(recipient: 'customer' | 'insurer') {
    setSentTo(undefined);
    send.mutate(
      { damageReportId: report.id, recipient },
      { onSuccess: () => setSentTo(recipient) },
    );
  }
  return (
    <>
      <div className="row-actions">
        <button type="button" disabled={send.isPending} onClick={() => to('customer')}>
          An Kunden senden
        </button>
        {insured && (
          <button type="button" disabled={send.isPending} onClick={() => to('insurer')}>
            An Versicherung senden
          </button>
        )}
      </div>
      {sentTo && (
        <p className="hint" role="status">
          Fassung {report.version} geht per E-Mail{' '}
          {sentTo === 'customer' ? 'an den Rechnungsempfänger' : 'an die Versicherung'}.
        </p>
      )}
      {problem && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

/**
 * Schadensbericht als PDF/A: die erste Fassung entsteht mit der Rechnung und geht mit ihr hinaus.
 * Ändern sich danach Bericht, Fotos oder Videos, entsteht eine neue Fassung, die das Büro hier sendet.
 */
export function DamageReports({
  visit,
  jobId,
  access,
}: {
  visit: Visit;
  jobId: string;
  access: DamageReportAccess;
}) {
  const api = useApi();
  const reports = useDamageReports(visit.id, access.visible);
  const headingId = useId();

  if (reports.isPending) return <p role="status">Schadensbericht wird geladen …</p>;
  if (reports.isError) return <p role="alert">Der Schadensbericht konnte nicht geladen werden.</p>;
  const items = reports.data.items;
  const latest = items[0];

  return (
    <section className="billing" aria-labelledby={headingId}>
      <h3 id={headingId}>Schadensbericht</h3>
      {!latest && (
        <p className="hint">
          Entsteht mit der Rechnung des Einsatzes, sobald der Bericht erfasst ist.
        </p>
      )}
      {latest && !latest.sentAt && !latest.mailPending && items.length > 1 && (
        <p className="notice" role="status">
          Fassung {latest.version} ist neuer als die gesendete und noch nicht verschickt.
        </p>
      )}
      <ul className="damage-reports">
        {items.map((report) => (
          <li key={report.id}>
            Fassung {report.version} vom {formatDateTime(report.createdAt)},{' '}
            {REASONS[report.reason]}
            {report.photoCount !== undefined &&
              ` · ${report.photoCount} ${report.photoCount === 1 ? 'Foto' : 'Fotos'}`}
            {report.videoCount !== undefined &&
              ` · ${report.videoCount} ${report.videoCount === 1 ? 'Video' : 'Videos'}`}
            <span className="meta"> · {state(report)}</span>{' '}
            <PdfButton
              label={`PDF Fassung ${report.version}`}
              fileName={`Schadensbericht-${access.jobNumber}-Fassung-${report.version}.pdf`}
              load={() =>
                api.GET('/damage-reports/{damageReportId}/pdf', {
                  params: { path: { damageReportId: report.id } },
                  parseAs: 'blob',
                })
              }
            />
            {access.canSend && report === latest && (
              <Send report={report} jobId={jobId} insured={access.insured} />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
