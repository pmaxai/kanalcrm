import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../api/errors';
import { useReportCatalog, useSaveReportCatalog } from '../api/queries';
import { Fieldset, TextField } from '../components/fields';
import type { ReportCatalog } from '../visits';

interface Values {
  causes: string;
  methods: string;
  symptoms: string;
  measures: string;
  result: string;
}

const lines = (items: string[]) => items.join('\n');
const entries = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

const fromCatalog = (catalog: ReportCatalog): Values => ({
  causes: lines(catalog.causes),
  methods: lines(catalog.methods),
  symptoms: lines(catalog.snippets.symptoms),
  measures: lines(catalog.snippets.measures),
  result: lines(catalog.snippets.result),
});

/** Fehler des Servers je Liste: „/causes/3“ gehört zur Liste der Ursachen. */
function listError(error: unknown, list: string): string | undefined {
  if (!(error instanceof ApiError) || error.status !== 400) return undefined;
  const found = (error.problem?.errors ?? []).find(
    (entry) => entry.pointer === list || entry.pointer.startsWith(`${list}/`),
  );
  if (!found) return undefined;
  const index = /\/(\d+)$/.exec(found.pointer)?.[1];
  return index === undefined ? found.detail : `Zeile ${Number(index) + 1}: ${found.detail}`;
}

/** Admin-Portal: Auswahl und Textbausteine für den Bericht der Techniker. */
export function ReportCatalogPage() {
  const catalog = useReportCatalog();
  const save = useSaveReportCatalog();
  const [values, setValues] = useState<Values>();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (catalog.data) setValues(fromCatalog(catalog.data));
  }, [catalog.data]);

  const set = (key: keyof Values) => (value: string) => {
    setSaved(false);
    setValues((current) => current && { ...current, [key]: value });
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!values || !catalog.data) return;
    setSaved(false);
    save.mutate(
      {
        causes: entries(values.causes),
        methods: entries(values.methods),
        snippets: {
          symptoms: entries(values.symptoms),
          measures: entries(values.measures),
          result: entries(values.result),
        },
        version: catalog.data.version,
      },
      { onSuccess: () => setSaved(true) },
    );
  }

  const problem =
    save.error instanceof ApiError && save.error.status === 409
      ? (save.error.problem?.detail ?? 'Inzwischen geändert. Bitte neu laden.')
      : save.error instanceof ApiError && save.error.status === 400
        ? 'Bitte die markierten Listen prüfen.'
        : save.error
          ? 'Speichern hat nicht geklappt. Bitte erneut versuchen.'
          : undefined;
  const hint = 'Ein Eintrag pro Zeile, in der Reihenfolge, in der Techniker und Büro sie sehen.';

  return (
    <section>
      <div className="page-header">
        <h1>Berichtsvorlagen</h1>
      </div>
      <p className="lead">
        Was Techniker und Büro im Bericht eines Einsatzes auswählen und als Textbaustein einfügen.
        Erfasste Berichte behalten ihren Text, auch wenn hier ein Eintrag wegfällt.
      </p>
      {catalog.isPending && <p role="status">Berichtsvorlagen werden geladen …</p>}
      {catalog.isError && (
        <p role="alert" className="notice">
          Die Berichtsvorlagen konnten nicht geladen werden.
        </p>
      )}
      {values && (
        <form className="form" onSubmit={submit} noValidate>
          {problem && (
            <p className="notice" role="alert">
              {problem}
            </p>
          )}
          <Fieldset legend="Auswahl">
            <TextField
              label="Ursachen"
              hint={hint}
              multiline
              rows={6}
              value={values.causes}
              onChange={set('causes')}
              error={listError(save.error, '/causes')}
            />
            <TextField
              label="Eingesetzte Verfahren"
              hint={hint}
              multiline
              rows={6}
              value={values.methods}
              onChange={set('methods')}
              error={listError(save.error, '/methods')}
            />
          </Fieldset>
          <Fieldset legend="Textbausteine">
            <TextField
              label="Symptome"
              hint={hint}
              multiline
              rows={5}
              value={values.symptoms}
              onChange={set('symptoms')}
              error={listError(save.error, '/snippets/symptoms')}
            />
            <TextField
              label="Maßnahmen"
              hint={hint}
              multiline
              rows={5}
              value={values.measures}
              onChange={set('measures')}
              error={listError(save.error, '/snippets/measures')}
            />
            <TextField
              label="Ergebnis: offen oder Empfehlung"
              hint={hint}
              multiline
              rows={5}
              value={values.result}
              onChange={set('result')}
              error={listError(save.error, '/snippets/result')}
            />
          </Fieldset>
          <div className="form-actions">
            <button type="submit" className="button-primary" disabled={save.isPending}>
              {save.isPending ? 'Wird gespeichert …' : 'Speichern'}
            </button>
            {saved && <span role="status">Gespeichert.</span>}
          </div>
        </form>
      )}
    </section>
  );
}
