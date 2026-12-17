import { useId, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/errors';
import {
  useCreateVideoShare,
  useMailVideoShare,
  useRevokeVideoShare,
  useVideoShares,
  useVideoShareSettings,
} from '../../api/queries';
import { TextField } from '../../components/fields';
import { formatDateTime, formatDuration } from '../../format';
import { MAIL_STATUS_LABELS } from '../../mails';
import {
  MEDIA_PHASE_LABELS,
  VIDEO_SHARE_STATUS,
  VIDEO_SHARE_VALIDITIES,
  type MediaAsset,
  type VideoShare,
  type VideoShareRecipient,
  type VideoShareValidity,
} from '../../visits';

/** Wer Links sieht und schickt; der Server prüft selbst. */
export interface VideoShareAccess {
  /** Disposition und Buchhaltung, wie beim Schadensbericht */
  canShare: boolean;
  /** Versicherungsfall: dann auch an das Schadenpostfach */
  insured: boolean;
}

type RecipientKind = 'none' | VideoShareRecipient['kind'];

const VALIDITIES = Object.keys(VIDEO_SHARE_VALIDITIES) as VideoShareValidity[];

/** Der letzte Tag, an dem der Link geht: das Ende ist Mitternacht danach. */
function lastDay(expiresAt: string): string {
  return formatDateTime(new Date(new Date(expiresAt).getTime() - 60_000).toISOString()).split(
    ',',
  )[0]!;
}

function problemText(error: unknown): string | undefined {
  if (!error) return undefined;
  if (error instanceof ApiError && (error.status === 409 || error.status === 503)) {
    return error.problem?.detail ?? 'Das ist nicht möglich.';
  }
  if (error instanceof ApiError && error.status === 400) return 'Bitte die Angaben prüfen.';
  return 'Das hat nicht geklappt. Bitte erneut versuchen.';
}

/** Empfänger: nur Link, Kunde, Versicherung oder eine andere Adresse. */
function RecipientChoice({
  kind,
  email,
  insured,
  allowNone,
  onKind,
  onEmail,
}: {
  kind: RecipientKind;
  email: string;
  insured: boolean;
  allowNone: boolean;
  onKind: (kind: RecipientKind) => void;
  onEmail: (email: string) => void;
}) {
  const name = useId();
  const options: [RecipientKind, string][] = [
    ...(allowNone ? ([['none', 'Nur Link, ohne Mail']] as [RecipientKind, string][]) : []),
    ['customer', 'An den Kunden'],
    ...(insured ? ([['insurer', 'An die Versicherung']] as [RecipientKind, string][]) : []),
    ['other', 'An eine andere Adresse'],
  ];
  return (
    <fieldset className="fieldset">
      <legend>Empfänger</legend>
      {options.map(([value, label]) => (
        <label key={value} className="checkbox-field">
          <input type="radio" name={name} checked={kind === value} onChange={() => onKind(value)} />
          {label}
        </label>
      ))}
      {kind === 'other' && (
        <TextField label="E-Mail-Adresse" type="email" value={email} onChange={onEmail} required />
      )}
    </fieldset>
  );
}

const recipientOf = (kind: RecipientKind, email: string): VideoShareRecipient | undefined =>
  kind === 'none' ? undefined : kind === 'other' ? { kind, email: email.trim() } : { kind };

/** Videos ankreuzen, Gültigkeit und Empfänger wählen, Link erzeugen. */
function CreateShare({
  visitId,
  videos,
  insured,
  defaultValidity,
}: {
  visitId: string;
  videos: MediaAsset[];
  insured: boolean;
  defaultValidity: VideoShareValidity;
}) {
  const create = useCreateVideoShare(visitId);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [validity, setValidity] = useState<VideoShareValidity>(defaultValidity);
  const [kind, setKind] = useState<RecipientKind>('none');
  const [email, setEmail] = useState('');
  const validityId = useId();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} disabled={videos.length === 0}>
        Freigabelink erzeugen
      </button>
    );
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (chosen.length === 0) return;
    const recipient = recipientOf(kind, email);
    create.mutate(
      { mediaIds: chosen, validity, ...(recipient ? { recipient } : {}) },
      {
        onSuccess: () => {
          setOpen(false);
          setChosen([]);
          setKind('none');
          setEmail('');
        },
      },
    );
  }
  return (
    <form className="share-form" onSubmit={submit} aria-label="Freigabelink erzeugen">
      <fieldset className="fieldset">
        <legend>Videos</legend>
        {videos.map((video, index) => (
          <label key={video.id} className="checkbox-field">
            <input
              type="checkbox"
              checked={chosen.includes(video.id)}
              onChange={(event) =>
                setChosen((current) =>
                  event.target.checked
                    ? [...current, video.id]
                    : current.filter((id) => id !== video.id),
                )
              }
            />
            {[
              `${MEDIA_PHASE_LABELS[video.phase]} ${index + 1}`,
              video.durationSeconds !== undefined && formatDuration(video.durationSeconds),
              video.recordedAt && `aufgenommen ${formatDateTime(video.recordedAt)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor={validityId}>Gültig für</label>
        <select
          id={validityId}
          value={validity}
          onChange={(event) => setValidity(event.target.value as VideoShareValidity)}
        >
          {VALIDITIES.map((value) => (
            <option key={value} value={value}>
              {VIDEO_SHARE_VALIDITIES[value]}
            </option>
          ))}
        </select>
      </div>
      <RecipientChoice
        kind={kind}
        email={email}
        insured={insured}
        allowNone
        onKind={setKind}
        onEmail={setEmail}
      />
      <div className="row-actions">
        <button type="submit" disabled={chosen.length === 0 || create.isPending}>
          Link erzeugen
        </button>
        <button type="button" className="button-link" onClick={() => setOpen(false)}>
          Abbrechen
        </button>
      </div>
      {problemText(create.error) && (
        <p className="error-text" role="alert">
          {problemText(create.error)}
        </p>
      )}
    </form>
  );
}

/** Ein Link: Stand, Gültigkeit, Mails, kopieren, schicken, widerrufen. */
function ShareItem({
  share,
  visitId,
  access,
}: {
  share: VideoShare;
  visitId: string;
  access: VideoShareAccess;
}) {
  const mail = useMailVideoShare(visitId);
  const revoke = useRevokeVideoShare(visitId);
  const [mailing, setMailing] = useState(false);
  const [kind, setKind] = useState<RecipientKind>('customer');
  const [email, setEmail] = useState('');
  const [copied, setCopied] = useState(false);
  const usable = share.status === 'preparing' || share.status === 'ready';
  const count = share.mediaIds.length === 1 ? '1 Video' : `${share.mediaIds.length} Videos`;

  function send(event: FormEvent) {
    event.preventDefault();
    const recipient = recipientOf(kind, email);
    if (!recipient) return;
    mail.mutate({ shareId: share.id, recipient }, { onSuccess: () => setMailing(false) });
  }
  async function copy() {
    await navigator.clipboard.writeText(share.url);
    setCopied(true);
  }
  return (
    <li>
      <p>
        <strong>{VIDEO_SHARE_STATUS[share.status]}</strong> · {count} ·{' '}
        {usable
          ? `gültig bis ${lastDay(share.expiresAt)}`
          : `war gültig bis ${lastDay(share.expiresAt)}`}{' '}
        · erzeugt {formatDateTime(share.createdAt)} von {share.createdBy.displayName}
      </p>
      {usable && (
        <p className="hint share-url">
          {share.url}{' '}
          <button type="button" className="button-link" onClick={() => void copy()}>
            {copied ? 'Kopiert' : 'Link kopieren'}
          </button>
        </p>
      )}
      {share.mails.length > 0 && (
        <ul className="share-mails">
          {share.mails.map((entry, index) => (
            <li key={index}>
              {entry.recipient ?? 'Kunde'}: {MAIL_STATUS_LABELS[entry.status]}
              {entry.sentAt && ` am ${formatDateTime(entry.sentAt)}`}
            </li>
          ))}
        </ul>
      )}
      {share.revokedAt && (
        <p className="hint">
          Widerrufen {formatDateTime(share.revokedAt)}
          {share.revokedBy && ` von ${share.revokedBy.displayName}`}
        </p>
      )}
      {access.canShare && usable && !mailing && (
        <div className="row-actions">
          <button type="button" onClick={() => setMailing(true)}>
            Per Mail schicken
          </button>
          <button
            type="button"
            className="button-link"
            disabled={revoke.isPending}
            onClick={() => revoke.mutate(share.id)}
          >
            Widerrufen
          </button>
        </div>
      )}
      {mailing && (
        <form onSubmit={send} aria-label="Link per Mail schicken">
          <RecipientChoice
            kind={kind}
            email={email}
            insured={access.insured}
            allowNone={false}
            onKind={setKind}
            onEmail={setEmail}
          />
          <div className="row-actions">
            <button type="submit" disabled={mail.isPending}>
              Schicken
            </button>
            <button type="button" className="button-link" onClick={() => setMailing(false)}>
              Abbrechen
            </button>
          </div>
        </form>
      )}
      {problemText(mail.error ?? revoke.error) && (
        <p className="error-text" role="alert">
          {problemText(mail.error ?? revoke.error)}
        </p>
      )}
    </li>
  );
}

/**
 * Freigabelinks auf Videos für Kunde und Versicherung (ADR 0026): Kopien im Objektspeicher, mit
 * Ablauf und Widerruf. Wer den Link öffnet, sieht nur die gewählten Videos.
 */
export function VideoShares({
  visitId,
  videos,
  access,
}: {
  visitId: string;
  videos: MediaAsset[];
  access: VideoShareAccess;
}) {
  const settings = useVideoShareSettings();
  const shares = useVideoShares(visitId);
  const headingId = useId();
  const uploaded = videos.filter((video) => video.uploaded);

  if (!settings.data?.enabled) return null;
  const items = shares.data?.items ?? [];
  if (items.length === 0 && !access.canShare) return null;
  return (
    <section aria-labelledby={headingId}>
      <h4 id={headingId}>Freigabelinks</h4>
      {access.canShare && (
        <CreateShare
          visitId={visitId}
          videos={uploaded}
          insured={access.insured}
          defaultValidity={settings.data.defaultValidity}
        />
      )}
      {shares.isError && <p role="alert">Die Freigabelinks konnten nicht geladen werden.</p>}
      {items.length > 0 && (
        <ul className="shares">
          {items.map((share) => (
            <ShareItem key={share.id} share={share} visitId={visitId} access={access} />
          ))}
        </ul>
      )}
    </section>
  );
}
