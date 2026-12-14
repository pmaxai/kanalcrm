import { useSmallBusinessLimits } from '../api/queries';
import { formatEuro } from '../money';
import { hasRole, type Role } from '../roles';
import {
  isUrgent,
  limitMessage,
  LIMIT_VIEWERS,
  shareOfLimit,
  type SmallBusinessLimit,
} from '../smallBusinessLimit';

/** Deutliche Warnung oben auf jeder Seite, sobald der Jahresumsatz über der Grenze liegt. */
export function SmallBusinessWarning({ roles }: { roles: readonly Role[] }) {
  const limits = useSmallBusinessLimits(hasRole(roles, ...LIMIT_VIEWERS));
  const urgent = (limits.data ?? []).filter(isUrgent);
  if (urgent.length === 0) return null;
  return (
    <section className="notice" aria-label="Warnung zur Kleinunternehmergrenze">
      <div>
        {urgent.map((item) => (
          <p key={item.legalEntityId}>
            <strong>{item.legalEntityName}:</strong> {limitMessage(item)}
          </p>
        ))}
      </div>
    </section>
  );
}

function LimitRow({ item }: { item: SmallBusinessLimit }) {
  const message = limitMessage(item);
  return (
    <div className="limit">
      <h3>{item.legalEntityName}</h3>
      <p>
        Jahresumsatz {formatEuro(item.totalCents)} von {formatEuro(item.limitCents)} (
        {shareOfLimit(item)} %)
      </p>
      <meter
        aria-label={`Jahresumsatz ${item.legalEntityName}`}
        min={0}
        max={item.toleranceCents}
        low={item.noticeCents}
        high={item.limitCents}
        optimum={0}
        value={Math.max(0, Math.min(item.totalCents, item.toleranceCents))}
      />
      <p className="meta">
        Rechnungen aus dem CRM {formatEuro(item.revenueCents)}, außerhalb des CRM{' '}
        {formatEuro(item.externalRevenueCents)}; Vorjahr {formatEuro(item.previousYearTotalCents)}.
      </p>
      {message && <p className="notice">{message}</p>}
    </div>
  );
}

/** Startseite: Jahresumsatz je Rechtsträger gegen die Kleinunternehmergrenze. */
export function SmallBusinessCard({ roles }: { roles: readonly Role[] }) {
  const visible = hasRole(roles, ...LIMIT_VIEWERS);
  const limits = useSmallBusinessLimits(visible);
  if (!visible) return null;
  return (
    <section aria-label="Kleinunternehmergrenze">
      <h2>Kleinunternehmergrenze</h2>
      <p>
        Ausgestellte Rechnungen und Stornos des Jahres nach Leistungsdatum, brutto, dazu Umsätze
        außerhalb des CRM. Grenze 55.000 €, bis 60.500 € bleibt das Jahr steuerfrei. Kein Rechtsrat:
        bitte mit dem Steuerberater abstimmen.
      </p>
      {limits.isPending && <p role="status">Jahresumsatz wird geladen …</p>}
      {limits.isError && (
        <p className="notice" role="alert">
          Der Jahresumsatz konnte nicht geladen werden.
        </p>
      )}
      {limits.data && limits.data.length === 0 && <p>Kein Rechtsträger ist Kleinunternehmer.</p>}
      {limits.data?.map((item) => (
        <LimitRow key={item.legalEntityId} item={item} />
      ))}
    </section>
  );
}
