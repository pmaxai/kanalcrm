import { useId } from 'react';
import { useApi } from '../../api/ApiProvider';
import { useVisitDocuments } from '../../api/queries';
import { PdfButton } from '../../components/PdfButton';
import { formatDateTime } from '../../format';
import { formatEuro } from '../../money';
import { DOCUMENT_LABELS, type SignedDocument, type Visit } from '../../visits';

const FILE_NAMES: Record<SignedDocument['kind'], string> = {
  work_report: 'Arbeitsbericht',
  order: 'Auftrag',
  assignment: 'Abtretungserklaerung',
};
/** Auftrag und Abtretung entstehen vor der Arbeit, der Arbeitsbericht danach. */
const BEFORE_WORK: SignedDocument['kind'][] = ['order', 'assignment'];

function signers(document: SignedDocument): string {
  const { technician, customer, customerAbsentReason } = document.signatures;
  const tech = `Techniker ${technician.name}`;
  return customer
    ? `Kunde ${customer.name}, ${tech}`
    : `${tech}; Kunde hat nicht unterschrieben: ${customerAbsentReason ?? ''}`;
}

function DocumentList({ items, jobNumber }: { items: SignedDocument[]; jobNumber: string }) {
  const api = useApi();
  return (
    <ul className="damage-reports">
      {items.map((item) => (
        <li key={item.id}>
          Fassung {item.version} vom {formatDateTime(item.createdAt)} · {signers(item)}
          {item.grossTotalCents !== undefined && ` · ${formatEuro(item.grossTotalCents)} brutto`}
          {item.legalTextVersion !== undefined && ` · Text Fassung ${item.legalTextVersion}`}
          {item.replaced && <span className="meta"> · ersetzt</span>}{' '}
          {item.uploaded ? (
            <PdfButton
              label={`PDF ${DOCUMENT_LABELS[item.kind]} Fassung ${item.version}`}
              fileName={`${FILE_NAMES[item.kind]}-${jobNumber}-Fassung-${item.version}.pdf`}
              load={() =>
                api.GET('/documents/{documentId}/content', {
                  params: { path: { documentId: item.id } },
                  parseAs: 'blob',
                })
              }
            />
          ) : (
            <span className="hint">Wird vom iPhone hochgeladen …</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Unterschriebene Dokumente des Einsatzes, so wie sie auf dem iPhone entstanden: der Arbeitsbericht,
 * dazu Auftrag mit Preisinfo und Abtretungserklärung, je mit den Unterschriften von Kunde und
 * Techniker. Unterschriebenes ist unveränderlich; eine Korrektur ist eine neue Fassung.
 */
export function WorkReports({
  visit,
  jobNumber,
  visible,
}: {
  visit: Visit;
  jobNumber: string;
  visible: boolean;
}) {
  const documents = useVisitDocuments(visit.id, visible);
  const headingId = useId();

  if (documents.isPending) return <p role="status">Arbeitsbericht wird geladen …</p>;
  if (documents.isError) {
    return <p role="alert">Der Arbeitsbericht konnte nicht geladen werden.</p>;
  }
  const items = documents.data.items;
  const reports = items.filter((item) => item.kind === 'work_report');

  return (
    <>
      {BEFORE_WORK.filter((kind) => items.some((item) => item.kind === kind)).map((kind) => (
        <section key={kind} className="billing" aria-label={DOCUMENT_LABELS[kind]}>
          <h3>{DOCUMENT_LABELS[kind]}</h3>
          <DocumentList items={items.filter((item) => item.kind === kind)} jobNumber={jobNumber} />
        </section>
      ))}
      <section className="billing" aria-labelledby={headingId}>
        <h3 id={headingId}>Arbeitsbericht</h3>
        {reports.length === 0 && (
          <p className="hint">
            Der Kunde unterschreibt ihn auf dem iPhone, bevor der Einsatz abschließt.
          </p>
        )}
        <DocumentList items={reports} jobNumber={jobNumber} />
      </section>
    </>
  );
}
