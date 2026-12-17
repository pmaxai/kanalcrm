import { useEffect, useId, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/errors';
import { useMediaContent, useRemoveMedia, useVisitMedia } from '../../api/queries';
import { isoToVienna } from '../../viennaTime';
import { formatDate } from '../../legalEntities';
import { MarkingShapes } from '../../markings';
import { MEDIA_PHASE_LABELS, type MediaAsset, type MediaPhase, type Visit } from '../../visits';
import type { VideoShareAccess } from './VideoShares';
import { Videos } from './Videos';

const PHASES = Object.keys(MEDIA_PHASE_LABELS) as MediaPhase[];

/** „15.12.2026, 10:05 · Anna Technikerin“ */
function caption(media: MediaAsset): string {
  const { date, time } = isoToVienna(media.capturedAt);
  return `${formatDate(date)}, ${time} · ${media.capturedBy.displayName}`;
}

/**
 * Das Original, mit Anmeldung geladen und als blob:-Adresse angezeigt. Hat es Markierungen, steht
 * daneben die markierte Fassung: das Original mit den Markierungen als eigener Ebene darüber.
 */
function Original({ media }: { media: MediaAsset }) {
  const content = useMediaContent(media.id, media.uploaded);
  const [url, setUrl] = useState<string>();
  /** Pixel size of the photo as shown, for the markings over it */
  const [size, setSize] = useState<{ width: number; height: number }>();

  useEffect(() => {
    if (!content.data) return;
    const created = URL.createObjectURL(content.data);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [content.data]);

  if (!media.uploaded) return <p className="hint">Wird vom iPhone hochgeladen …</p>;
  if (content.isError) return <p role="alert">Das Foto konnte nicht geladen werden.</p>;
  if (!url) return <p role="status">Foto wird geladen …</p>;
  const name = `Foto ${MEDIA_PHASE_LABELS[media.phase].toLowerCase()}, ${caption(media)}`;
  const shapes = media.annotation?.shapes;
  return (
    <>
      <a href={url} target="_blank" rel="noreferrer">
        <img
          src={url}
          alt={name}
          className="photo"
          onLoad={(event) =>
            setSize({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })
          }
        />
      </a>
      {shapes && size && size.width > 0 && (
        <svg
          className="photo"
          role="img"
          aria-label={`${name}, mit Markierungen`}
          viewBox={`0 0 ${size.width} ${size.height}`}
          preserveAspectRatio="xMidYMid slice"
        >
          <image href={url} width={size.width} height={size.height} />
          <MarkingShapes shapes={shapes} width={size.width} height={size.height} />
        </svg>
      )}
    </>
  );
}

/** Entfernen nur mit Grund; das Original bleibt für den Nachweis erhalten. */
export function RemoveMedia({ media, visitId }: { media: MediaAsset; visitId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const remove = useRemoveMedia(visitId);
  const reasonId = useId();

  const label = media.kind === 'video' ? 'Video entfernen' : 'Foto entfernen';

  if (!open) {
    return (
      <button type="button" className="button-link" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (reason.trim()) remove.mutate({ mediaId: media.id, reason: reason.trim() });
  }
  const problem =
    remove.error instanceof ApiError && remove.error.status === 400
      ? 'Bitte einen Grund angeben.'
      : remove.error
        ? 'Entfernen hat nicht geklappt. Bitte erneut versuchen.'
        : undefined;
  return (
    <form className="cancel-form" onSubmit={submit} aria-label={label}>
      <label htmlFor={reasonId}>Grund</label>
      <input id={reasonId} value={reason} onChange={(event) => setReason(event.target.value)} />
      <button type="submit" disabled={!reason.trim() || remove.isPending}>
        Entfernen
      </button>
      <button type="button" className="button-link" onClick={() => setOpen(false)}>
        Abbrechen
      </button>
      {problem && (
        <p className="error-text" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}

/**
 * Fotos eines Einsatzes, vorher und nachher, mit Aufnahmezeit laut iPhone und Prüfsumme; darunter
 * die Videos der Kanalkamera.
 */
export function Photos({
  visit,
  canRemove,
  sharing,
}: {
  visit: Visit;
  canRemove: boolean;
  sharing: VideoShareAccess;
}) {
  const media = useVisitMedia(visit.id);
  const headingId = useId();

  if (media.isPending) return <p role="status">Fotos werden geladen …</p>;
  if (media.isError) return <p role="alert">Die Fotos konnten nicht geladen werden.</p>;
  const items = media.data.items.filter((item) => item.kind !== 'video');
  const videos = media.data.items.filter((item) => item.kind === 'video');

  return (
    <>
      <section className="billing" aria-labelledby={headingId}>
        <h3 id={headingId}>Fotos</h3>
        {items.length === 0 && <p>Noch keine Fotos.</p>}
        {PHASES.filter((phase) => items.some((item) => item.phase === phase)).map((phase) => (
          <section key={phase} aria-label={`Fotos ${MEDIA_PHASE_LABELS[phase].toLowerCase()}`}>
            <h4>{MEDIA_PHASE_LABELS[phase]}</h4>
            <ul className="photos">
              {items
                .filter((item) => item.phase === phase)
                .map((item) => (
                  <li key={item.id}>
                    <Original media={item} />
                    <p className="hint">
                      {caption(item)}
                      {item.uploaded && ' · Prüfsumme geprüft'}
                      {item.annotation &&
                        ` · ${item.annotation.shapes.length} ${item.annotation.shapes.length === 1 ? 'Markierung' : 'Markierungen'}`}
                    </p>
                    {canRemove && <RemoveMedia media={item} visitId={visit.id} />}
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </section>
      <Videos items={videos} visitId={visit.id} canRemove={canRemove} sharing={sharing} />
    </>
  );
}
