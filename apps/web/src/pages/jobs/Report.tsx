import { useId, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/errors';
import { useRecordReport, useReportCatalog, useVisitReport } from '../../api/queries';
import { TextField, type FieldErrors } from '../../components/fields';
import {
  REPORT_RESULT_LABELS,
  REPORT_SIDE_LABELS,
  type ReportResult,
  type ReportSide,
  type Visit,
  type VisitReport,
  type VisitReportInput,
} from '../../visits';

const SIDES = Object.keys(REPORT_SIDE_LABELS) as ReportSide[];
const RESULTS = Object.keys(REPORT_RESULT_LABELS) as ReportResult[];

interface Values {
  side: ReportSide | '';
  symptoms: string;
  causes: string[];
  causeNote: string;
  methods: string[];
  measures: string;
  result: ReportResult | '';
  resultNote: string;
}

const fromReport = (report: VisitReport): Values => ({
  side: report.side ?? '',
  symptoms: report.symptoms ?? '',
  causes: report.causes,
  causeNote: report.causeNote ?? '',
  methods: report.methods,
  measures: report.measures ?? '',
  result: report.result ?? '',
  resultNote: report.resultNote ?? '',
});

/** Form values → request body; what is missing becomes a field error before sending. */
function toInput(
  values: Values,
  version: number,
): { input?: VisitReportInput; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (!values.side) errors['/side'] = 'Bitte innen, außen oder beides wählen.';
  if (!values.result) {
    errors['/result'] = 'Bitte das Ergebnis wählen: behoben, nicht behoben oder Empfehlung.';
  }
  if (!values.side || !values.result) return { errors };
  const text = (value: string) => value.trim() || undefined;
  return {
    errors,
    input: JSON.parse(
      JSON.stringify({
        side: values.side,
        symptoms: text(values.symptoms),
        causes: values.causes,
        causeNote: text(values.causeNote),
        methods: values.methods,
        measures: text(values.measures),
        result: values.result,
        resultNote: values.result === 'resolved' ? undefined : text(values.resultNote),
        version,
      }),
    ) as VisitReportInput,
  };
}

/** Auswahl aus den Berichtsvorlagen, dazu schon Gewähltes, das dort nicht mehr steht. */
function Choices({
  legend,
  options,
  chosen,
  onChange,
  error,
}: {
  legend: string;
  options: string[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
  error?: string | undefined;
}) {
  const all = [...options, ...chosen.filter((item) => !options.includes(item))];
  return (
    <fieldset className="radio-group">
      <legend>{legend}</legend>
      {all.map((option) => (
        <label key={option} className="checkbox-field">
          <input
            type="checkbox"
            checked={chosen.includes(option)}
            onChange={(event) =>
              onChange(
                event.target.checked
                  ? [...chosen, option]
                  : chosen.filter((item) => item !== option),
              )
            }
          />
          {option}
        </label>
      ))}
      {error && <p className="field-error">{error}</p>}
    </fieldset>
  );
}

/** Hängt einen Textbaustein an den Freitext an. */
function Snippets({
  label,
  snippets,
  onPick,
}: {
  label: string;
  snippets: string[];
  onPick: (text: string) => void;
}) {
  const id = useId();
  if (snippets.length === 0) return null;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value=""
        onChange={(event) => {
          if (event.target.value) onPick(event.target.value);
        }}
      >
        <option value="">– Textbaustein wählen –</option>
        {snippets.map((snippet) => (
          <option key={snippet} value={snippet}>
            {snippet}
          </option>
        ))}
      </select>
    </div>
  );
}

const append = (text: string, snippet: string) =>
  text.trim() ? `${text.trim()} ${snippet}` : snippet;

function ReportForm({
  visit,
  report,
  jobId,
  onDone,
}: {
  visit: Visit;
  report: VisitReport;
  jobId: string;
  onDone: () => void;
}) {
  const catalog = useReportCatalog();
  const record = useRecordReport(jobId, visit.id);
  const [values, setValues] = useState(() => fromReport(report));
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const serverErrors: FieldErrors =
    record.error instanceof ApiError && record.error.status === 400
      ? Object.fromEntries((record.error.problem?.errors ?? []).map((e) => [e.pointer, e.detail]))
      : {};
  const errors = { ...serverErrors, ...clientErrors };
  const set = <K extends keyof Values>(key: K, value: Values[K]) =>
    setValues((current) => ({ ...current, [key]: value }));
  const snippets = catalog.data?.snippets;

  const problem =
    record.error instanceof ApiError && record.error.status === 409
      ? (record.error.problem?.detail ?? 'Das ist nicht möglich.')
      : record.error && !(record.error instanceof ApiError && record.error.status === 400)
        ? 'Speichern hat nicht geklappt. Bitte erneut versuchen.'
        : Object.keys(errors).length > 0
          ? 'Bitte die markierten Angaben prüfen.'
          : undefined;

  function submit(event: FormEvent) {
    event.preventDefault();
    const { input, errors: found } = toInput(values, report.version);
    setClientErrors(found);
    if (input) record.mutate(input, { onSuccess: onDone });
  }

  return (
    <form className="visit-form" aria-label="Bericht erfassen" onSubmit={submit} noValidate>
      {problem && (
        <p className="notice" role="alert">
          {problem}
        </p>
      )}
      <fieldset className="radio-group">
        <legend>Wo liegt der Schaden?</legend>
        {SIDES.map((side) => (
          <label key={side} className="checkbox-field">
            <input
              type="radio"
              name={`side-${visit.id}`}
              checked={values.side === side}
              onChange={() => set('side', side)}
            />
            {REPORT_SIDE_LABELS[side]}
          </label>
        ))}
        {errors['/side'] && <p className="field-error">{errors['/side']}</p>}
      </fieldset>
      <TextField
        label="Symptome"
        multiline
        value={values.symptoms}
        onChange={(value) => set('symptoms', value)}
        error={errors['/symptoms']}
      />
      <Snippets
        label="Textbaustein für die Symptome"
        snippets={snippets?.symptoms ?? []}
        onPick={(text) => set('symptoms', append(values.symptoms, text))}
      />
      <Choices
        legend="Ursache"
        options={catalog.data?.causes ?? []}
        chosen={values.causes}
        onChange={(causes) => set('causes', causes)}
        error={errors['/causes']}
      />
      <TextField
        label="Ursache in eigenen Worten"
        multiline
        value={values.causeNote}
        onChange={(value) => set('causeNote', value)}
        error={errors['/causeNote']}
      />
      <Choices
        legend="Eingesetzte Verfahren"
        options={catalog.data?.methods ?? []}
        chosen={values.methods}
        onChange={(methods) => set('methods', methods)}
        error={errors['/methods']}
      />
      <TextField
        label="Maßnahmen"
        multiline
        value={values.measures}
        onChange={(value) => set('measures', value)}
        error={errors['/measures']}
      />
      <Snippets
        label="Textbaustein für die Maßnahmen"
        snippets={snippets?.measures ?? []}
        onPick={(text) => set('measures', append(values.measures, text))}
      />
      <fieldset className="radio-group">
        <legend>Ergebnis</legend>
        {RESULTS.map((result) => (
          <label key={result} className="checkbox-field">
            <input
              type="radio"
              name={`result-${visit.id}`}
              checked={values.result === result}
              onChange={() => set('result', result)}
            />
            {REPORT_RESULT_LABELS[result]}
          </label>
        ))}
        {errors['/result'] && <p className="field-error">{errors['/result']}</p>}
      </fieldset>
      {values.result && values.result !== 'resolved' && (
        <>
          <TextField
            label={values.result === 'recommendation' ? 'Empfehlung' : 'Was ist offen?'}
            multiline
            value={values.resultNote}
            onChange={(value) => set('resultNote', value)}
            error={errors['/resultNote']}
          />
          <Snippets
            label="Textbaustein für das Ergebnis"
            snippets={snippets?.result ?? []}
            onPick={(text) => set('resultNote', append(values.resultNote, text))}
          />
        </>
      )}
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={record.isPending}>
          {record.isPending ? 'Wird gespeichert …' : 'Bericht speichern'}
        </button>
        <button type="button" className="button-link" onClick={onDone}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

const withNote = (items: string[], note: string | undefined) =>
  [items.join(', '), note].filter(Boolean).join('. ');

/** Bericht eines Einsatzes: innen oder außen, Symptome, Ursache, Maßnahmen und Ergebnis. */
export function Report({
  visit,
  jobId,
  canEdit,
}: {
  visit: Visit;
  jobId: string;
  canEdit: boolean;
}) {
  const report = useVisitReport(visit.id);
  const [editing, setEditing] = useState(false);
  const headingId = useId();

  if (report.isPending) return <p role="status">Bericht wird geladen …</p>;
  if (report.isError) return <p role="alert">Der Bericht konnte nicht geladen werden.</p>;
  const data = report.data;

  return (
    <section className="billing" aria-labelledby={headingId}>
      <h3 id={headingId}>Bericht</h3>
      {editing ? (
        <ReportForm visit={visit} report={data} jobId={jobId} onDone={() => setEditing(false)} />
      ) : (
        <>
          {!data.recorded && <p>Noch kein Bericht erfasst.</p>}
          {data.recorded && (
            <dl className="details">
              <dt>Wo</dt>
              <dd>{data.side ? REPORT_SIDE_LABELS[data.side] : ''}</dd>
              {data.symptoms && (
                <>
                  <dt>Symptome</dt>
                  <dd>{data.symptoms}</dd>
                </>
              )}
              <dt>Ursache</dt>
              <dd>{withNote(data.causes, data.causeNote)}</dd>
              <dt>Maßnahmen</dt>
              <dd>{withNote(data.methods, data.measures)}</dd>
              <dt>Ergebnis</dt>
              <dd>
                {data.result ? REPORT_RESULT_LABELS[data.result] : ''}
                {data.resultNote && `: ${data.resultNote}`}
              </dd>
            </dl>
          )}
          {canEdit && (
            <div className="row-actions">
              <button type="button" onClick={() => setEditing(true)}>
                {data.recorded ? 'Bericht ändern' : 'Bericht erfassen'}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
