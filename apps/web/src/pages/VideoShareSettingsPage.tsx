import { useId, useState, type FormEvent } from 'react';
import { useUpdateVideoShareSettings, useVideoShareSettings } from '../api/queries';
import { VIDEO_SHARE_VALIDITIES, type VideoShareValidity } from '../visits';

const VALIDITIES = Object.keys(VIDEO_SHARE_VALIDITIES) as VideoShareValidity[];

/** Admin-Portal: Welche Gültigkeit beim Freigabelink vorausgewählt ist (Entscheidung vom 17.12.2026). */
export function VideoShareSettingsPage() {
  const settings = useVideoShareSettings();
  const update = useUpdateVideoShareSettings();
  const [chosen, setChosen] = useState<VideoShareValidity>();
  const selectId = useId();

  if (settings.isPending) return <p role="status">Wird geladen …</p>;
  if (settings.isError) return <p role="alert">Die Einstellung konnte nicht geladen werden.</p>;
  const value = chosen ?? settings.data.defaultValidity;

  function submit(event: FormEvent) {
    event.preventDefault();
    update.mutate({ defaultValidity: value }, { onSuccess: () => setChosen(undefined) });
  }
  return (
    <section>
      <h2>Freigabelinks</h2>
      <p>
        Mit einem Freigabelink sehen Kunde oder Versicherung ausgewählte Videos eines Einsatzes,
        ohne Zugang zum CRM. Wer den Link erzeugt, kann die Gültigkeit ändern; vorausgewählt ist
        diese.
      </p>
      {!settings.data.enabled && (
        <p className="hint" role="status">
          Der Objektspeicher ist noch nicht eingerichtet; bis dahin gibt es keine Freigabelinks.
        </p>
      )}
      <form onSubmit={submit} aria-label="Vorgabe für Freigabelinks">
        <div className="field">
          <label htmlFor={selectId}>Vorausgewählte Gültigkeit</label>
          <select
            id={selectId}
            value={value}
            onChange={(event) => setChosen(event.target.value as VideoShareValidity)}
          >
            {VALIDITIES.map((validity) => (
              <option key={validity} value={validity}>
                {VIDEO_SHARE_VALIDITIES[validity]}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" disabled={update.isPending || chosen === undefined}>
          Speichern
        </button>
        {update.isSuccess && chosen === undefined && <p role="status">Gespeichert.</p>}
        {update.isError && (
          <p className="error-text" role="alert">
            Speichern hat nicht geklappt. Bitte erneut versuchen.
          </p>
        )}
      </form>
    </section>
  );
}
