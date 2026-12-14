import { formatDateTime } from '../format';
import { MAIL_KIND_LABELS, MAIL_STATUS_LABELS, type Mail } from '../mails';

/** What became of a mail, in one line after the status. */
function detail(mail: Mail): string | undefined {
  if (mail.status === 'sent' && mail.sentAt) return `am ${formatDateTime(mail.sentAt)}`;
  if (mail.status === 'failed') return mail.lastError;
  if (mail.status === 'expired') return 'der Termin hatte schon begonnen';
  if (mail.status === 'superseded') return 'durch eine neuere E-Mail, nicht gesendet';
  if (mail.status === 'queued' && mail.attempts > 0 && mail.nextAttemptAt) {
    return `nächster Versuch ${formatDateTime(mail.nextAttemptAt)}${mail.lastError ? ` (${mail.lastError})` : ''}`;
  }
  return undefined;
}

/** E-Mails mit Empfänger und Stand des Versands, neueste zuerst. */
export function MailList({ items, showKind = false }: { items: Mail[]; showKind?: boolean }) {
  return (
    <ul className="mail-list">
      {items.map((mail) => {
        const more = detail(mail);
        return (
          <li key={mail.id}>
            <span className={`badge badge-mail-${mail.status}`}>
              {MAIL_STATUS_LABELS[mail.status]}
            </span>{' '}
            {showKind && `${MAIL_KIND_LABELS[mail.kind]} `}an {mail.recipient}
            {more && <span className="meta"> – {more}</span>}
          </li>
        );
      })}
    </ul>
  );
}
