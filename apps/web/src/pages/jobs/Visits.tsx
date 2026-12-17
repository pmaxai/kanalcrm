import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../api/errors';
import {
  useCancelVisit,
  useJobVisits,
  useLegalEntity,
  usePlanVisit,
  useTeams,
  useTechnicians,
  useUpdateVisit,
} from '../../api/queries';
import type { FieldErrors } from '../../components/fields';
import { formatAddress } from '../../customers';
import { Photos } from './Photos';
import { Report } from './Report';
import { Billing } from './Billing';
import { DamageReports, type DamageReportAccess } from './DamageReports';
import { WorkReports } from './WorkReports';
import { progressText, routeText, type Visit, type VisitInput } from '../../visits';
import {
  QUARTER_TIMES,
  formatDuration,
  formatVisitRange,
  isoToVienna,
  viennaToIso,
  viennaToday,
} from '../../viennaTime';

const DURATIONS = Array.from({ length: 48 }, (_, index) => (index + 1) * 15);

interface VisitValues {
  date: string;
  time: string;
  durationMinutes: number;
  crewIds: string[];
  leadTechnicianId: string;
  notes: string;
  /** Außenstelle, von der die Techniker losfahren; leer für den Firmensitz. */
  startSiteId: string;
}

function fromVisit(visit: Visit): VisitValues {
  const { date, time } = isoToVienna(visit.plannedStart);
  return {
    date,
    time,
    durationMinutes: visit.durationMinutes,
    crewIds: visit.crew.map((member) => member.id),
    leadTechnicianId: visit.leadTechnician.id,
    notes: visit.notes ?? '',
    startSiteId: visit.startSite?.id ?? '',
  };
}

function toInput(values: VisitValues): VisitInput {
  const input: VisitInput = {
    plannedStart: values.date ? viennaToIso(values.date, values.time) : '',
    durationMinutes: values.durationMinutes,
    crewIds: values.crewIds,
    leadTechnicianId: values.leadTechnicianId,
  };
  if (values.notes.trim()) input.notes = values.notes.trim();
  if (values.startSiteId) input.startSiteId = values.startSiteId;
  return input;
}

function fieldErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError) || error.status !== 400) return {};
  return Object.fromEntries((error.problem?.errors ?? []).map((e) => [e.pointer, e.detail]));
}

function errorMessage(error: unknown): string | undefined {
  if (!error) return undefined;
  if (error instanceof ApiError && error.status === 400)
    return 'Bitte die markierten Angaben prüfen.';
  if (error instanceof ApiError && [403, 409].includes(error.status)) {
    return error.problem?.detail ?? 'Das ist nicht möglich.';
  }
  return 'Speichern hat nicht geklappt. Bitte erneut versuchen.';
}

interface VisitFormProps {
  initial: VisitValues;
  legalEntityId: string;
  submitLabel: string;
  pending: boolean;
  error: unknown;
  onSubmit: (input: VisitInput) => void;
  onCancel: () => void;
}

function VisitForm({
  initial,
  legalEntityId,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: VisitFormProps) {
  const [values, setValues] = useState(initial);
  const technicians = useTechnicians();
  const teams = useTeams();
  const legalEntity = useLegalEntity(legalEntityId);
  // Archivierte Außenstellen nur, wenn der Einsatz schon von dort startet.
  const sites = (legalEntity.data?.sites ?? []).filter(
    (site) => !site.archivedAt || site.id === initial.startSiteId,
  );
  const errors = fieldErrors(error);
  const message = errorMessage(error);
  const ids = {
    date: useId(),
    time: useId(),
    duration: useId(),
    team: useId(),
    leadTechnician: useId(),
    notes: useId(),
    startSite: useId(),
  };
  const set = <K extends keyof VisitValues>(key: K, value: VisitValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));
  const crewError = Object.entries(errors).find(([pointer]) => pointer.startsWith('/crewIds'))?.[1];

  function toggle(id: string, checked: boolean) {
    setValues((current) => {
      const crewIds = checked ? [...current.crewIds, id] : current.crewIds.filter((x) => x !== id);
      const leadTechnicianId = crewIds.includes(current.leadTechnicianId)
        ? current.leadTechnicianId
        : (crewIds[0] ?? '');
      return { ...current, crewIds, leadTechnicianId };
    });
  }

  function useTeam(teamId: string) {
    const team = teams.data?.items.find((item) => item.id === teamId);
    if (!team) return;
    const crewIds = team.members.map((member) => member.id);
    setValues((current) => ({
      ...current,
      crewIds,
      leadTechnicianId: team.defaultLeadTechnician?.id ?? crewIds[0] ?? '',
    }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(toInput(values));
  }

  const crew = (technicians.data?.items ?? []).filter((t) => values.crewIds.includes(t.id));
  return (
    <form className="visit-form" onSubmit={submit} noValidate>
      {message && (
        <p className="notice" role="alert">
          {message}
        </p>
      )}
      <div className="field-row">
        <div className="field field-narrow">
          <label htmlFor={ids.date}>Datum</label>
          <input
            id={ids.date}
            type="date"
            value={values.date}
            onChange={(e) => set('date', e.target.value)}
          />
        </div>
        <div className="field field-narrow">
          <label htmlFor={ids.time}>Beginn</label>
          <select id={ids.time} value={values.time} onChange={(e) => set('time', e.target.value)}>
            {QUARTER_TIMES.map((time) => (
              <option key={time} value={time}>
                {time}
              </option>
            ))}
          </select>
        </div>
        <div className="field field-narrow">
          <label htmlFor={ids.duration}>Dauer</label>
          <select
            id={ids.duration}
            value={values.durationMinutes}
            onChange={(e) => set('durationMinutes', Number(e.target.value))}
          >
            {DURATIONS.map((minutes) => (
              <option key={minutes} value={minutes}>
                {formatDuration(minutes)}
              </option>
            ))}
          </select>
        </div>
        {teams.data && teams.data.items.length > 0 && (
          <div className="field">
            <label htmlFor={ids.team}>Team als Vorlage</label>
            <select id={ids.team} defaultValue="" onChange={(e) => useTeam(e.target.value)}>
              <option value="">– ohne Vorlage –</option>
              {teams.data.items.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {(errors['/plannedStart'] || errors['/durationMinutes']) && (
        <p className="field-error">{errors['/plannedStart'] ?? errors['/durationMinutes']}</p>
      )}
      <fieldset className="radio-group">
        <legend>Besetzung</legend>
        {(technicians.data?.items ?? []).map((technician) => (
          <label key={technician.id} className="checkbox-field">
            <input
              type="checkbox"
              checked={values.crewIds.includes(technician.id)}
              onChange={(event) => toggle(technician.id, event.target.checked)}
            />
            {technician.displayName}
          </label>
        ))}
        {technicians.data?.items.length === 0 && (
          <p className="hint">Noch kein Benutzer hat die Rolle Techniker.</p>
        )}
      </fieldset>
      {crewError && <p className="field-error">{crewError}</p>}
      <div className="field-row">
        <div className="field">
          <label htmlFor={ids.leadTechnician}>Einsatzleiter</label>
          <select
            id={ids.leadTechnician}
            value={values.leadTechnicianId}
            onChange={(e) => set('leadTechnicianId', e.target.value)}
          >
            <option value="">– bitte wählen –</option>
            {crew.map((technician) => (
              <option key={technician.id} value={technician.id}>
                {technician.displayName}
              </option>
            ))}
          </select>
          {errors['/leadTechnicianId'] && (
            <p className="field-error">{errors['/leadTechnicianId']}</p>
          )}
        </div>
        <div className="field">
          <label htmlFor={ids.notes}>Hinweis für die Techniker</label>
          <input
            id={ids.notes}
            value={values.notes}
            onChange={(e) => set('notes', e.target.value)}
          />
        </div>
      </div>
      {legalEntity.data && sites.length > 0 && (
        <div className="field">
          <label htmlFor={ids.startSite}>Startpunkt</label>
          <select
            id={ids.startSite}
            value={values.startSiteId}
            onChange={(e) => set('startSiteId', e.target.value)}
          >
            <option value="">Firmensitz ({formatAddress(legalEntity.data.address)})</option>
            {sites.map((site) => (
              <option key={site.id} value={site.id}>
                {site.name} ({formatAddress(site.address)}){site.archivedAt ? ' – archiviert' : ''}
              </option>
            ))}
          </select>
          {errors['/startSiteId'] && <p className="field-error">{errors['/startSiteId']}</p>}
        </div>
      )}
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={pending}>
          {pending ? 'Wird gespeichert …' : submitLabel}
        </button>
        <button type="button" className="button-link" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

function VisitItem({
  visit,
  jobId,
  legalEntityId,
  canEdit,
  damageReports,
}: {
  visit: Visit;
  jobId: string;
  legalEntityId: string;
  canEdit: boolean;
  damageReports: DamageReportAccess;
}) {
  const [mode, setMode] = useState<'view' | 'edit' | 'cancel'>('view');
  const [reason, setReason] = useState('');
  const update = useUpdateVisit(jobId);
  const cancel = useCancelVisit(jobId);
  const reasonId = useId();
  const planned = visit.status === 'planned';
  const others = visit.crew.filter((member) => member.id !== visit.leadTechnician.id);

  if (mode === 'edit') {
    return (
      <li className="visit">
        <VisitForm
          initial={fromVisit(visit)}
          legalEntityId={legalEntityId}
          submitLabel="Änderung speichern"
          pending={update.isPending}
          error={update.error}
          onCancel={() => setMode('view')}
          onSubmit={(input) =>
            update.mutate(
              { ...input, visitId: visit.id, version: visit.version },
              { onSuccess: () => setMode('view') },
            )
          }
        />
      </li>
    );
  }

  return (
    <li className={`visit ${planned ? '' : 'visit-cancelled'}`}>
      <p>
        <strong>{formatVisitRange(visit.plannedStart, visit.plannedEnd)}</strong> ·{' '}
        {visit.leadTechnician.displayName} (Einsatzleiter)
        {others.length > 0 && `, ${others.map((member) => member.displayName).join(', ')}`} ·{' '}
        {planned ? (progressText(visit.progress) ?? 'Geplant') : 'Abgesagt'}
      </p>
      {visit.route ? (
        <p className="hint">
          Strecke: {routeText(visit.route)}
          {visit.route.status === 'calculated' && <small> ({visit.route.source})</small>}
        </p>
      ) : (
        visit.startSite && <p className="hint">Start ab {visit.startSite.name}</p>
      )}
      {visit.notes && <p className="hint">Hinweis: {visit.notes}</p>}
      {!planned && visit.cancellationReason && (
        <p className="hint">Grund: {visit.cancellationReason}</p>
      )}
      {visit.conflicts.map((conflict) => (
        <p key={`${conflict.visitId}-${conflict.technician.id}`} className="warning" role="status">
          Überschneidung: {conflict.technician.displayName} hat{' '}
          <Link to={`/auftraege/${conflict.jobId}`}>{conflict.jobNumber}</Link> von{' '}
          {isoToVienna(conflict.plannedStart).time} bis {isoToVienna(conflict.plannedEnd).time}.
        </p>
      ))}
      {canEdit && planned && mode === 'view' && (
        <div className="row-actions">
          <button type="button" onClick={() => setMode('edit')}>
            Ändern
          </button>
          <button type="button" onClick={() => setMode('cancel')}>
            Absagen
          </button>
        </div>
      )}
      {mode === 'cancel' && (
        <form
          className="cancel-form"
          onSubmit={(event) => {
            event.preventDefault();
            cancel.mutate(
              { visitId: visit.id, reason: reason.trim() || undefined },
              { onSuccess: () => setMode('view') },
            );
          }}
        >
          <label htmlFor={reasonId}>Grund der Absage</label>
          <input id={reasonId} value={reason} onChange={(event) => setReason(event.target.value)} />
          <button type="submit" disabled={cancel.isPending}>
            Einsatz absagen
          </button>
          <button type="button" className="button-link" onClick={() => setMode('view')}>
            Abbrechen
          </button>
        </form>
      )}
      {cancel.isError && (
        <p className="error-text" role="alert">
          Absagen hat nicht geklappt. Bitte erneut versuchen.
        </p>
      )}
      {planned && <Report visit={visit} jobId={jobId} canEdit={canEdit} />}
      {planned && (
        <Photos
          visit={visit}
          canRemove={canEdit}
          sharing={{ canShare: damageReports.canSend, insured: damageReports.insured }}
        />
      )}
      {planned && <Billing visit={visit} jobId={jobId} canEdit={canEdit} />}
      {planned && damageReports.visible && (
        <WorkReports visit={visit} jobNumber={damageReports.jobNumber} visible />
      )}
      {planned && damageReports.visible && (
        <DamageReports visit={visit} jobId={jobId} access={damageReports} />
      )}
    </li>
  );
}

/** Einsätze auf der Auftragskarte: Liste, planen, ändern, absagen. */
export function Visits({
  jobId,
  legalEntityId,
  canEdit,
  canPlan,
  damageReports,
}: {
  jobId: string;
  legalEntityId: string;
  canEdit: boolean;
  canPlan: boolean;
  damageReports: DamageReportAccess;
}) {
  const visits = useJobVisits(jobId);
  const plan = usePlanVisit(jobId);
  const [planning, setPlanning] = useState(false);

  return (
    <>
      {visits.isPending && <p role="status">Einsätze werden geladen …</p>}
      {visits.isError && <p role="alert">Die Einsätze konnten nicht geladen werden.</p>}
      {visits.data && visits.data.items.length === 0 && !planning && (
        <p>Noch kein Einsatz geplant.</p>
      )}
      {visits.data && visits.data.items.length > 0 && (
        <ul className="visits">
          {visits.data.items.map((visit) => (
            <VisitItem
              key={visit.id}
              visit={visit}
              jobId={jobId}
              legalEntityId={legalEntityId}
              canEdit={canEdit}
              damageReports={damageReports}
            />
          ))}
        </ul>
      )}
      {canEdit && canPlan && !planning && (
        <button type="button" onClick={() => setPlanning(true)}>
          Einsatz planen
        </button>
      )}
      {planning && (
        <VisitForm
          initial={{
            date: viennaToday(),
            time: '08:00',
            durationMinutes: 60,
            crewIds: [],
            leadTechnicianId: '',
            notes: '',
            startSiteId: '',
          }}
          legalEntityId={legalEntityId}
          submitLabel="Einsatz planen"
          pending={plan.isPending}
          error={plan.error}
          onCancel={() => setPlanning(false)}
          onSubmit={(input) => plan.mutate(input, { onSuccess: () => setPlanning(false) })}
        />
      )}
    </>
  );
}
