import { useId } from 'react';
import { mediaTicketUrl } from '../../api/client';
import { useMediaViewTicket } from '../../api/queries';
import { formatDateTime, formatDuration, formatMegabytes } from '../../format';
import { MEDIA_PHASE_LABELS, type MediaAsset, type MediaPhase } from '../../visits';
import { RemoveMedia } from './Photos';
import { VideoShares, type VideoShareAccess } from './VideoShares';

const PHASES = Object.keys(MEDIA_PHASE_LABELS) as MediaPhase[];

/** „aufgenommen 14.12.2026, 08:20 · Länge 12:34 · 412,3 MB“ */
function facts(video: MediaAsset): string {
  return [
    video.recordedAt && `aufgenommen ${formatDateTime(video.recordedAt)}`,
    video.durationSeconds !== undefined && `Länge ${formatDuration(video.durationSeconds)}`,
    formatMegabytes(video.sizeBytes),
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Abspielen und Herunterladen über ein Ticket (ADR 0025): `<video>` kann kein Zugriffstoken
 * mitschicken. Das Ticket gilt 4 Stunden; danach einfach noch einmal öffnen.
 */
function Player({ video, name }: { video: MediaAsset; name: string }) {
  const ticket = useMediaViewTicket();

  if (!video.uploaded) return <p className="hint">Wird vom iPhone hochgeladen …</p>;
  if (!ticket.data) {
    return (
      <>
        <button
          type="button"
          onClick={() => ticket.mutate(video.id)}
          disabled={ticket.isPending}
          aria-label={`${name} öffnen`}
        >
          Video öffnen
        </button>
        {ticket.isError && <p role="alert">Das Video konnte nicht geöffnet werden.</p>}
      </>
    );
  }
  return (
    <>
      <video
        className="video"
        controls
        preload="metadata"
        src={mediaTicketUrl(ticket.data.ticket)}
        aria-label={name}
      />
      <a href={mediaTicketUrl(ticket.data.ticket, true)} download>
        Original herunterladen
      </a>
    </>
  );
}

/** Videos der Kanalkamera, vorher und nachher, mit Aufnahmezeit, Länge, Größe und Übernahme. */
export function Videos({
  items,
  visitId,
  canRemove,
  sharing,
}: {
  items: MediaAsset[];
  visitId: string;
  canRemove: boolean;
  sharing: VideoShareAccess;
}) {
  const headingId = useId();
  if (items.length === 0) return null;

  return (
    <section className="billing" aria-labelledby={headingId}>
      <h3 id={headingId}>Videos der Kanalkamera</h3>
      {PHASES.filter((phase) => items.some((item) => item.phase === phase)).map((phase) => (
        <section key={phase} aria-label={`Videos ${MEDIA_PHASE_LABELS[phase].toLowerCase()}`}>
          <h4>{MEDIA_PHASE_LABELS[phase]}</h4>
          <ul className="videos">
            {items
              .filter((item) => item.phase === phase)
              .map((item, index) => {
                const name = `Video ${MEDIA_PHASE_LABELS[phase].toLowerCase()} ${index + 1}`;
                return (
                  <li key={item.id}>
                    <Player video={item} name={name} />
                    <p>{facts(item)}</p>
                    <p className="hint">
                      Quelle Kanalkamera · übernommen {formatDateTime(item.capturedAt)} ·{' '}
                      {item.capturedBy.displayName}
                      {item.uploaded && ' · Prüfsumme geprüft'}
                    </p>
                    {canRemove && <RemoveMedia media={item} visitId={visitId} />}
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
      <VideoShares visitId={visitId} videos={items} access={sharing} />
    </section>
  );
}
