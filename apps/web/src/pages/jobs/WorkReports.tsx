import { useId } from 'react';
import { useApi } from '../../api/ApiProvider';
import { useVisitDocuments } from '../../api/queries';
import { PdfButton } from '../../components/PdfButton';
import { formatDateTime } from '../../format';
import { formatEuro } from '../../money';
import type { SignedDocument, Visit } from '../../visits';

function signers(document: SignedDocument): string {
  const { technician, customer, customerAbsentReason } = document.signatures;
  const tech = `Techniker ${technician.name}`;
  return customer
    ? `Kunde ${customer.name}, ${tech}`
    : `${tech}; Kunde hat nicht unterschrieben: ${customerAbsentReason ?? ''}`;
}

/**
 * Arbeitsbericht mit den Unterschriften von Kunde und Techniker, so wie er auf dem iPhone entstand.
 * Unterschriebenes ist unveränderlich; eine Korrektur ist eine neue Fassung, die alte bleibt hier.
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
  const api = useApi();
  const documents = useVisitDocuments(visit.id, visible);
  const headingId = useId();

  if (documents.isPending) return <p role="status">Arbeitsbericht wird geladen …</p>;
  if (documents.isError) {
    return <p role="alert">Der Arbeitsbericht konnte nicht geladen werden.</p>;
  }
  const items = documents.data.items.filter((item) => item.kind === 'work_report');

  return (
    <section className="billing" aria-labelledby={headingId}>
      <h3 id={headingId}>Arbeitsbericht</h3>
      {items.length === 0 && (
        <p className="hint">
          Der Kunde unterschreibt ihn auf dem iPhone, bevor der Einsatz abschließt.
        </p>
      )}
      <ul className="damage-reports">
        {items.map((item) => (
          <li key={item.id}>
            Fassung {item.version} vom {formatDateTime(item.createdAt)} · {signers(item)}
            {item.grossTotalCents !== undefined && ` · ${formatEuro(item.grossTotalCents)} brutto`}
            {item.replaced && <span className="meta"> · ersetzt</span>}{' '}
            {item.uploaded ? (
              <PdfButton
                label={`PDF Fassung ${item.version}`}
                fileName={`Arbeitsbericht-${jobNumber}-Fassung-${item.version}.pdf`}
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
    </section>
  );
}
