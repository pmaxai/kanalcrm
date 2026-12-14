import { useState, type FormEvent } from 'react';
import type { components } from '@kanalcrm/contracts';
import { ApiError } from '../api/errors';
import { useMailTemplates, useSaveMailTemplate } from '../api/queries';
import { TextField, type FieldErrors } from '../components/fields';
import { MAIL_KIND_LABELS } from '../mails';

type MailTemplate = components['schemas']['MailTemplate'];

function fieldErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError) || error.status !== 400) return {};
  return Object.fromEntries((error.problem?.errors ?? []).map((e) => [e.pointer, e.detail]));
}

/** Betreff und Text einer Art von E-Mail, mit den Platzhaltern, die sie kennt. */
function TemplateForm({ template }: { template: MailTemplate }) {
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [saved, setSaved] = useState<string>();
  const save = useSaveMailTemplate(template.kind);
  const errors = fieldErrors(save.error);
  const label = MAIL_KIND_LABELS[template.kind];

  function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(undefined);
    save.mutate(
      { subject, body },
      {
        onSuccess: (stored) => {
          setSubject(stored.subject);
          setBody(stored.body);
          setSaved('Gespeichert.');
        },
      },
    );
  }
  function reset() {
    setSaved(undefined);
    save.mutate('reset', {
      onSuccess: (standard) => {
        setSubject(standard.subject);
        setBody(standard.body);
        setSaved('Auf den Standardtext zurückgesetzt.');
      },
    });
  }

  return (
    <form className="form mail-template" aria-label={label} onSubmit={submit} noValidate>
      <h2>
        {label}
        <span className="badge">{template.custom ? 'Geändert' : 'Standardtext'}</span>
      </h2>
      <TextField label="Betreff" value={subject} onChange={setSubject} error={errors['/subject']} />
      <TextField
        label="Text"
        multiline
        rows={12}
        value={body}
        onChange={setBody}
        error={errors['/body']}
        hint="Darunter folgt die Signatur des Rechtsträgers."
      />
      <details>
        <summary>Platzhalter</summary>
        <dl className="details">
          {template.placeholders.map((placeholder) => (
            <div key={placeholder.name}>
              <dt>
                <code>{`{${placeholder.name}}`}</code>
              </dt>
              <dd>{placeholder.description}</dd>
            </div>
          ))}
        </dl>
      </details>
      {save.isError && !(save.error instanceof ApiError && save.error.status === 400) && (
        <p className="notice" role="alert">
          Speichern hat nicht geklappt. Bitte erneut versuchen.
        </p>
      )}
      {saved && (
        <p className="notice" role="status">
          {saved}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={save.isPending}>
          Speichern
        </button>
        {template.custom && (
          <button type="button" className="button-link" onClick={reset} disabled={save.isPending}>
            Auf Standard zurücksetzen
          </button>
        )}
      </div>
    </form>
  );
}

/** Admin-Portal: Texte der E-Mails, die das CRM verschickt. */
export function MailTemplatesPage() {
  const templates = useMailTemplates();
  return (
    <section>
      <div className="page-header">
        <h1>E-Mail-Vorlagen</h1>
      </div>
      <p className="lead">
        Betreff und Text der E-Mails, die das CRM verschickt. Platzhalter in geschweiften Klammern
        füllt das CRM beim Anlegen der E-Mail aus. Unter jedem Text steht die Signatur des
        Rechtsträgers mit Adresse, Kontakt und Firmenbuchangaben. Änderungen gelten für E-Mails, die
        danach entstehen.
      </p>
      {templates.isPending && <p role="status">E-Mail-Vorlagen werden geladen …</p>}
      {templates.isError && (
        <p role="alert" className="notice">
          Die E-Mail-Vorlagen konnten nicht geladen werden.
        </p>
      )}
      {templates.data && (
        <>
          {templates.data.sendingEnabled ? (
            <p className="meta" role="status">
              Der Mailversand ist eingerichtet. Absender: {templates.data.sender}
            </p>
          ) : (
            <p className="notice" role="status">
              Der Mailversand ist noch nicht eingerichtet; bis dahin verschickt das CRM keine
              E-Mails. Die Anleitung steht in der Betriebsanleitung unter „Mailversand einrichten“.
            </p>
          )}
          {templates.data.items.map((template) => (
            <TemplateForm key={template.kind} template={template} />
          ))}
        </>
      )}
    </section>
  );
}
