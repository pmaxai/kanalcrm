import { useState, type FormEvent } from 'react';
import { ApiError } from '../api/errors';
import { useCreateLegalText, useLegalTexts, useReleaseLegalText } from '../api/queries';
import { Fieldset, TextField } from '../components/fields';
import { formatDateTime } from '../format';
import type { LegalText, LegalTextKind } from '../visits';

const KINDS: { kind: LegalTextKind; title: string; lead: string }[] = [
  {
    kind: 'order',
    title: 'Auftrag mit Preisinfo',
    lead: 'Der Kunde unterschreibt ihn vor Arbeitsbeginn bei jedem Einsatz; die App fügt die Preise des Einsatzes an.',
  },
  {
    kind: 'assignment',
    title: 'Abtretungserklärung',
    lead: 'Der Kunde unterschreibt sie, wenn am Versicherungsfall „Direktabwicklung gewünscht“ gesetzt ist.',
  },
];

const entries = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

function problemOf(error: unknown): string | undefined {
  if (!error) return undefined;
  if (error instanceof ApiError && error.status === 400) {
    return error.problem?.errors?.[0]?.detail ?? 'Bitte die Angaben prüfen.';
  }
  if (error instanceof ApiError && error.status === 409) {
    return error.problem?.detail ?? 'Das ist nicht möglich.';
  }
  return 'Das hat nicht geklappt. Bitte erneut versuchen.';
}

/** Eine neue Fassung anlegen, vorbelegt mit der neuesten. */
function NewVersion({ kind, latest }: { kind: LegalTextKind; latest?: LegalText }) {
  const create = useCreateLegalText();
  const [title, setTitle] = useState(
    latest?.title ?? KINDS.find((k) => k.kind === kind)?.title ?? '',
  );
  const [body, setBody] = useState(latest?.body ?? '');
  const [confirmations, setConfirmations] = useState((latest?.confirmations ?? []).join('\n'));
  const [saved, setSaved] = useState<number>();

  function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(undefined);
    create.mutate(
      {
        kind,
        body: { title: title.trim(), body: body.trim(), confirmations: entries(confirmations) },
      },
      { onSuccess: (text) => setSaved(text.version) },
    );
  }

  const problem = problemOf(create.error);
  return (
    <form className="form" onSubmit={submit} noValidate>
      {problem && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}
      <Fieldset legend="Neue Fassung">
        <TextField label="Überschrift" value={title} onChange={setTitle} />
        <TextField
          label="Text"
          hint="Absätze durch Leerzeilen trennen. Den Text liefert der Anwalt."
          multiline
          rows={12}
          value={body}
          onChange={setBody}
        />
        <TextField
          label="Bestätigungen zum Ankreuzen"
          hint="Eine pro Zeile; der Kunde muss jede ankreuzen, bevor er unterschreibt."
          multiline
          rows={3}
          value={confirmations}
          onChange={setConfirmations}
        />
      </Fieldset>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={create.isPending}>
          {create.isPending ? 'Wird gespeichert …' : 'Als neue Fassung speichern'}
        </button>
        {saved && <span role="status">Fassung {saved} gespeichert, noch nicht freigegeben.</span>}
      </div>
    </form>
  );
}

function Versions({ versions }: { versions: LegalText[] }) {
  const release = useReleaseLegalText();
  const problem = problemOf(release.error);
  if (versions.length === 0) return <p className="hint">Noch keine Fassung.</p>;
  return (
    <>
      {problem && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}
      <ul className="damage-reports">
        {versions.map((text) => (
          <li key={text.version}>
            Fassung {text.version} vom {formatDateTime(text.createdAt)} von {text.createdBy}
            {text.releasedAt ? (
              <span className="meta">
                {' '}
                · freigegeben am {formatDateTime(text.releasedAt)} von {text.releasedBy ?? ''}
                {text.current && ' · gilt'}
              </span>
            ) : (
              <>
                {' '}
                · Entwurf{' '}
                <button
                  type="button"
                  disabled={release.isPending}
                  onClick={() => release.mutate({ kind: text.kind, version: text.version })}
                >
                  Fassung {text.version} freigeben
                </button>
              </>
            )}
            <details>
              <summary>Text ansehen</summary>
              <h4>{text.title}</h4>
              <p className="pre-wrap">{text.body}</p>
              {text.confirmations.length > 0 && (
                <ul>
                  {text.confirmations.map((item) => (
                    <li key={item}>☐ {item}</li>
                  ))}
                </ul>
              )}
            </details>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Admin-Portal: Texte für Auftrag mit Preisinfo und Abtretungserklärung. Jede Änderung ist eine neue
 * Fassung; die App fragt erst nach der Unterschrift, wenn eine Fassung freigegeben ist.
 */
export function LegalTextsPage() {
  const texts = useLegalTexts();
  return (
    <section>
      <div className="page-header">
        <h1>Rechtstexte</h1>
      </div>
      <p className="lead">
        Was der Kunde vor Ort unterschreibt. Die Texte liefert der Anwalt. Jede Änderung ist eine
        neue Fassung; frühere bleiben hier. Die App fragt erst nach der Unterschrift, wenn eine
        Fassung freigegeben ist, und zwar bei Einsätzen, bei denen der Techniker danach vor Ort
        ankommt.
      </p>
      {texts.isPending && <p role="status">Texte werden geladen …</p>}
      {texts.isError && (
        <p role="alert" className="notice">
          Die Texte konnten nicht geladen werden.
        </p>
      )}
      {texts.data &&
        KINDS.map(({ kind, title, lead }) => {
          const versions = texts.data.items.filter((text) => text.kind === kind);
          return (
            <section key={kind} aria-label={title}>
              <h2>{title}</h2>
              <p className="hint">{lead}</p>
              <Versions versions={versions} />
              <NewVersion key={versions[0]?.version ?? 0} kind={kind} latest={versions[0]} />
            </section>
          );
        })}
    </section>
  );
}
