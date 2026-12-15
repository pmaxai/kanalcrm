import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link, useSearchParams } from 'react-router';
import type { components } from '@kanalcrm/contracts';
import { ApiError } from '../../api/errors';
import {
  useMoveVisit,
  usePlanJob,
  useSchedule,
  useTechnicians,
  useUnplannedJobs,
} from '../../api/queries';
import { PROBLEM_LABELS, URGENCY_LABELS } from '../../jobs';
import { hasRole, type Role } from '../../roles';
import {
  QUARTER_TIMES,
  addDays,
  formatDay,
  formatDayLong,
  formatDuration,
  isoToVienna,
  minutesInDay,
  minutesToTime,
  mondayOf,
  viennaToIso,
  viennaToday,
} from '../../viennaTime';
import { progressText, type TechnicianRef, type VisitInput } from '../../visits';

type Entry = components['schemas']['ScheduleEntry'];
type JobSummary = components['schemas']['JobSummary'];
type View = 'tag' | 'woche';

/** What is being moved: a visit out of one technician's column, or a job without a visit. */
type Moving =
  { kind: 'visit'; entry: Entry; technicianId: string } | { kind: 'job'; job: JobSummary };
interface Target {
  technicianId: string;
  date: string;
  time: string;
  durationMinutes?: number;
}

const DAY_START = 6 * 60;
const DAY_END = 20 * 60;
const NEW_VISIT_MINUTES = 60;

/** Swap the technician the visit was dragged from for the one it was dropped on. */
export function movedVisit(entry: Entry, fromTechnicianId: string, target: Target) {
  const { visit } = entry;
  const crewIds = [
    ...new Set(
      visit.crew.map((member) =>
        member.id === fromTechnicianId ? target.technicianId : member.id,
      ),
    ),
  ];
  const leadTechnicianId =
    visit.leadTechnician.id === fromTechnicianId ? target.technicianId : visit.leadTechnician.id;
  return {
    visitId: visit.id,
    version: visit.version,
    plannedStart: viennaToIso(target.date, target.time),
    durationMinutes: visit.durationMinutes,
    crewIds,
    leadTechnicianId,
    ...(visit.notes ? { notes: visit.notes } : {}),
  };
}

function place(job: JobSummary): string {
  return job.unit
    ? `${job.property.displayName}, ${job.unit.displayName}`
    : job.property.displayName;
}

function timeRange(entry: Entry): string {
  return `${isoToVienna(entry.visit.plannedStart).time}–${isoToVienna(entry.visit.plannedEnd).time}`;
}

function errorText(error: unknown): string {
  if (error instanceof ApiError && error.status === 409) {
    return 'Der Einsatz wurde inzwischen geändert. Der Plan ist neu geladen, bitte noch einmal versuchen.';
  }
  if (error instanceof ApiError && (error.status === 400 || error.status === 403)) {
    return error.problem?.errors?.[0]?.detail ?? error.problem?.detail ?? 'Das ist nicht möglich.';
  }
  return 'Speichern hat nicht geklappt. Bitte erneut versuchen.';
}

/** Overlapping cards in one column share its width. */
function lanes<T extends { key: string; start: number; end: number }>(items: T[]) {
  const result = new Map<string, { lane: number; lanes: number }>();
  const sorted = [...items].sort((a, b) => a.start - b.start || a.end - b.end);
  let cluster: { key: string; lane: number }[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -1;
  const close = () => {
    for (const item of cluster) result.set(item.key, { lane: item.lane, lanes: laneEnds.length });
    cluster = [];
    laneEnds = [];
  };
  for (const item of sorted) {
    if (item.start >= clusterEnd) close();
    let lane = laneEnds.findIndex((end) => end <= item.start);
    if (lane === -1) lane = laneEnds.push(item.end) - 1;
    else laneEnds[lane] = item.end;
    cluster.push({ key: item.key, lane });
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  close();
  return result;
}

interface CardProps {
  entry: Entry;
  technician: TechnicianRef;
  canMove: boolean;
  compact?: boolean;
  style?: CSSProperties;
  onDragStart: (moving: Moving) => void;
  onDragEnd: () => void;
  onMove: (moving: Moving) => void;
}

function VisitCard({
  entry,
  technician,
  canMove,
  compact,
  style,
  onDragStart,
  onDragEnd,
  onMove,
}: CardProps) {
  const { job, visit } = entry;
  const conflict = visit.conflicts.some((item) => item.technician.id === technician.id);
  const lead = visit.leadTechnician.id === technician.id;
  const moving: Moving = { kind: 'visit', entry, technicianId: technician.id };
  return (
    <article
      className={`plan-card urgency-${job.urgency}${conflict ? ' plan-card-conflict' : ''}`}
      style={style}
      aria-label={`Einsatz ${job.number}, ${timeRange(entry)}, ${technician.displayName}`}
      title={`${job.number} · ${timeRange(entry)} · ${PROBLEM_LABELS[job.problemArea]} · ${place(job)}`}
      draggable={canMove}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', job.number);
        event.dataTransfer.effectAllowed = 'move';
        onDragStart(moving);
      }}
      onDragEnd={onDragEnd}
    >
      <p>
        <Link to={`/auftraege/${job.id}`} draggable={false}>
          {job.number}
        </Link>{' '}
        <span className="plan-time">{timeRange(entry)}</span>
        {lead && visit.crew.length > 1 && <span className="hint"> · Einsatzleiter</span>}
      </p>
      {job.urgency !== 'normal' && <p className="plan-urgency">{URGENCY_LABELS[job.urgency]}</p>}
      {!compact && (
        <p>
          {PROBLEM_LABELS[job.problemArea]} · {place(job)}
        </p>
      )}
      {visit.progress.state !== 'not_started' && (
        <p className="plan-progress">{progressText(visit.progress)}</p>
      )}
      {conflict && <p className="plan-conflict">Überschneidung</p>}
      {canMove && (
        <button type="button" className="plan-move" onClick={() => onMove(moving)}>
          Verschieben
        </button>
      )}
    </article>
  );
}

interface PanelProps {
  moving: Moving;
  technicians: TechnicianRef[];
  date: string;
  pending: boolean;
  onSubmit: (target: Target) => void;
  onCancel: () => void;
}

/** The way without a mouse: pick technician, day and time in a form. */
function MovePanel({ moving, technicians, date, pending, onSubmit, onCancel }: PanelProps) {
  const start =
    moving.kind === 'visit'
      ? isoToVienna(moving.entry.visit.plannedStart)
      : { date, time: '08:00' };
  const [technicianId, setTechnicianId] = useState(
    moving.kind === 'visit' ? moving.technicianId : (technicians[0]?.id ?? ''),
  );
  const [day, setDay] = useState(start.date);
  const [time, setTime] = useState(start.time);
  const [duration, setDuration] = useState(NEW_VISIT_MINUTES);
  const ids = { technician: useId(), day: useId(), time: useId(), duration: useId() };
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => first.current?.focus(), []);
  const number = moving.kind === 'visit' ? moving.entry.job.number : moving.job.number;
  const title =
    moving.kind === 'visit' ? `Einsatz ${number} verschieben` : `Auftrag ${number} einplanen`;

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ technicianId, date: day, time, durationMinutes: duration });
  }

  return (
    <form className="plan-panel" aria-label={title} onSubmit={submit}>
      <h2>{title}</h2>
      <div className="field-row">
        <div className="field">
          <label htmlFor={ids.technician}>Techniker</label>
          <select
            id={ids.technician}
            ref={first}
            value={technicianId}
            onChange={(event) => setTechnicianId(event.target.value)}
          >
            {technicians.map((technician) => (
              <option key={technician.id} value={technician.id}>
                {technician.displayName}
              </option>
            ))}
          </select>
        </div>
        <div className="field field-narrow">
          <label htmlFor={ids.day}>Tag</label>
          <input
            id={ids.day}
            type="date"
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </div>
        <div className="field field-narrow">
          <label htmlFor={ids.time}>Beginn</label>
          <select id={ids.time} value={time} onChange={(event) => setTime(event.target.value)}>
            {QUARTER_TIMES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
        {moving.kind === 'job' && (
          <div className="field field-narrow">
            <label htmlFor={ids.duration}>Dauer</label>
            <select
              id={ids.duration}
              value={duration}
              onChange={(event) => setDuration(Number(event.target.value))}
            >
              {Array.from({ length: 48 }, (_, index) => (index + 1) * 15).map((minutes) => (
                <option key={minutes} value={minutes}>
                  {formatDuration(minutes)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="form-actions">
        <button
          type="submit"
          className="button-primary"
          disabled={pending || !technicianId || !day}
        >
          {moving.kind === 'visit' ? 'Verschieben' : 'Einplanen'}
        </button>
        <button type="button" className="button-link" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

interface BoardProps {
  entries: Entry[];
  technicians: TechnicianRef[];
  canMove: boolean;
  dragging: boolean;
  dropProps: (target: Target) => {
    onDragOver?: (event: DragEvent) => void;
    onDrop?: (event: DragEvent) => void;
  };
  card: (
    entry: Entry,
    technician: TechnicianRef,
    extra?: { compact?: boolean; style?: CSSProperties },
  ) => ReactNode;
}

function DayBoard({
  date,
  entries,
  technicians,
  dragging,
  dropProps,
  card,
}: BoardProps & { date: string }) {
  const placed = entries.map((entry) => ({
    entry,
    start: minutesInDay(entry.visit.plannedStart, date),
    end: minutesInDay(entry.visit.plannedEnd, date),
  }));
  const first = Math.min(DAY_START, ...placed.map((item) => Math.floor(item.start / 60) * 60));
  const last = Math.max(DAY_END, ...placed.map((item) => Math.ceil(item.end / 60) * 60));
  const quarters = (last - first) / 15;
  const style: CSSProperties = {
    gridTemplateColumns: `4.5rem repeat(${technicians.length}, minmax(10rem, 1fr))`,
    minWidth: `calc(4.5rem + ${technicians.length} * 10rem)`,
    gridTemplateRows: `auto repeat(${quarters}, 1.4rem)`,
  };

  return (
    <div className={`plan-day${dragging ? ' plan-dragging' : ''}`} style={style}>
      <div className="plan-corner" />
      {technicians.map((technician, column) => (
        <div
          key={technician.id}
          className="plan-head"
          style={{ gridColumn: column + 2, gridRow: 1 }}
        >
          {technician.displayName}
        </div>
      ))}
      {Array.from({ length: quarters / 4 }, (_, hour) => (
        <div
          key={hour}
          className="plan-hour"
          style={{ gridColumn: 1, gridRow: `${hour * 4 + 2} / span 4` }}
        >
          {minutesToTime(first + hour * 60)}
        </div>
      ))}
      {technicians.map((technician, column) =>
        Array.from({ length: quarters }, (_, quarter) => {
          const time = minutesToTime(first + quarter * 15);
          return (
            <div
              key={`${technician.id}-${time}`}
              className={`plan-slot${quarter % 4 === 0 ? ' plan-slot-hour' : ''}`}
              style={{ gridColumn: column + 2, gridRow: quarter + 2 }}
              data-testid={`slot ${technician.displayName} ${time}`}
              {...dropProps({ technicianId: technician.id, date, time })}
            />
          );
        }),
      )}
      {technicians.map((technician, column) => {
        const own = placed.filter(
          (item) =>
            item.entry.visit.crew.some((member) => member.id === technician.id) && item.end > first,
        );
        const layout = lanes(
          own.map((item) => ({ key: item.entry.visit.id, start: item.start, end: item.end })),
        );
        return own.map((item) => {
          const row = Math.floor((Math.max(item.start, first) - first) / 15) + 2;
          const span = Math.max(
            1,
            Math.ceil((Math.min(item.end, last) - Math.max(item.start, first)) / 15),
          );
          const lane = layout.get(item.entry.visit.id) ?? { lane: 0, lanes: 1 };
          return (
            <div
              key={`${item.entry.visit.id}-${technician.id}`}
              className="plan-cell-card"
              style={{
                gridColumn: column + 2,
                gridRow: `${row} / span ${span}`,
                width: `calc(100% / ${lane.lanes})`,
                marginLeft: `calc(100% * ${lane.lane} / ${lane.lanes})`,
              }}
            >
              {card(item.entry, technician, { compact: span < 3 })}
            </div>
          );
        });
      })}
    </div>
  );
}

function WeekBoard({
  monday,
  entries,
  technicians,
  dropProps,
  card,
}: BoardProps & { monday: string }) {
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  const today = viennaToday();
  return (
    <div
      className="plan-week"
      style={{
        gridTemplateColumns: `10rem repeat(7, minmax(7rem, 1fr))`,
        minWidth: 'calc(10rem + 7 * 7rem)',
      }}
    >
      <div className="plan-corner" />
      {days.map((day) => (
        <div key={day} className={`plan-head${day === today ? ' plan-today' : ''}`}>
          {formatDay(day)}
        </div>
      ))}
      {technicians.map((technician) => (
        <div key={technician.id} className="plan-week-row">
          <div className="plan-head plan-row-head">{technician.displayName}</div>
          {days.map((day) => (
            <div
              key={day}
              className="plan-week-cell"
              data-testid={`day ${technician.displayName} ${day}`}
              {...dropProps({ technicianId: technician.id, date: day, time: '' })}
            >
              {entries
                .filter(
                  (entry) =>
                    isoToVienna(entry.visit.plannedStart).date === day &&
                    entry.visit.crew.some((member) => member.id === technician.id),
                )
                .map((entry) => (
                  <div key={entry.visit.id}>{card(entry, technician, { compact: true })}</div>
                ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function JobCard({
  job,
  canMove,
  onDragStart,
  onDragEnd,
  onPlan,
}: {
  job: JobSummary;
  canMove: boolean;
  onDragStart: (moving: Moving) => void;
  onDragEnd: () => void;
  onPlan: (moving: Moving) => void;
}) {
  const moving: Moving = { kind: 'job', job };
  return (
    <li
      className={`plan-card urgency-${job.urgency}`}
      draggable={canMove}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', job.number);
        event.dataTransfer.effectAllowed = 'move';
        onDragStart(moving);
      }}
      onDragEnd={onDragEnd}
    >
      <p>
        <Link to={`/auftraege/${job.id}`} draggable={false}>
          {job.number}
        </Link>{' '}
        {job.urgency !== 'normal' && (
          <span className="plan-urgency">{URGENCY_LABELS[job.urgency]}</span>
        )}
      </p>
      <p>
        {PROBLEM_LABELS[job.problemArea]} · {place(job)}
      </p>
      {canMove && (
        <button type="button" className="plan-move" onClick={() => onPlan(moving)}>
          Einplanen
        </button>
      )}
    </li>
  );
}

/** Disposition: Tag oder Woche aller Techniker, Einsätze per Ziehen oder Formular verschieben. */
export function DispatchPage({ roles }: { roles: Role[] }) {
  const [params, setParams] = useSearchParams();
  const view: View = params.get('ansicht') === 'woche' ? 'woche' : 'tag';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('datum') ?? '')
    ? (params.get('datum') as string)
    : viennaToday();
  const monday = mondayOf(date);
  const firstDay = view === 'tag' ? date : monday;
  const days = view === 'tag' ? 1 : 7;
  const from = viennaToIso(firstDay, '00:00');
  const to = viennaToIso(addDays(firstDay, days), '00:00');

  const canMove = hasRole(roles, 'dispatcher');
  const schedule = useSchedule(from, to);
  const technicianList = useTechnicians();
  const unplanned = useUnplannedJobs();
  const move = useMoveVisit();
  const planJob = usePlanJob();
  const [dragged, setDragged] = useState<Moving | null>(null);
  const [dragging, setDragging] = useState(false);
  const [panel, setPanel] = useState<Moving | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const entries = schedule.data?.items ?? [];
  const known = new Map((technicianList.data?.items ?? []).map((item) => [item.id, item]));
  for (const entry of entries)
    for (const member of entry.visit.crew) if (!known.has(member.id)) known.set(member.id, member);
  const technicians = [...known.values()].sort((a, b) =>
    a.displayName.localeCompare(b.displayName, 'de'),
  );

  function navigate(next: { date?: string; view?: View }) {
    setParams(
      (current) => {
        const result = new URLSearchParams(current);
        result.set('datum', next.date ?? date);
        result.set('ansicht', next.view ?? view);
        return result;
      },
      { replace: true },
    );
  }

  function startDrag(moving: Moving) {
    setDragged(moving);
    // After the browser has taken its drag picture: let drops through the cards to the slots below.
    window.setTimeout(() => setDragging(true), 0);
  }
  function endDrag() {
    setDragged(null);
    setDragging(false);
  }

  async function apply(moving: Moving, target: Target) {
    setMessage(null);
    setNotice(null);
    try {
      if (moving.kind === 'visit') {
        const time = target.time || isoToVienna(moving.entry.visit.plannedStart).time;
        await move.mutateAsync(movedVisit(moving.entry, moving.technicianId, { ...target, time }));
        setNotice(`Einsatz ${moving.entry.job.number} verschoben.`);
      } else {
        const input: VisitInput = {
          plannedStart: viennaToIso(target.date, target.time || '08:00'),
          durationMinutes: target.durationMinutes ?? NEW_VISIT_MINUTES,
          crewIds: [target.technicianId],
          leadTechnicianId: target.technicianId,
        };
        await planJob.mutateAsync({ jobId: moving.job.id, ...input });
        setNotice(`Auftrag ${moving.job.number} eingeplant.`);
      }
      setPanel(null);
    } catch (error) {
      setMessage(errorText(error));
    }
  }

  const dropProps = (target: Target) =>
    canMove
      ? {
          onDragOver: (event: DragEvent) => {
            if (!dragged) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
          },
          onDrop: (event: DragEvent) => {
            event.preventDefault();
            const moving = dragged;
            endDrag();
            if (moving) void apply(moving, target);
          },
        }
      : {};

  const card = (
    entry: Entry,
    technician: TechnicianRef,
    extra: { compact?: boolean; style?: CSSProperties } = {},
  ) => (
    <VisitCard
      entry={entry}
      technician={technician}
      canMove={canMove}
      onDragStart={startDrag}
      onDragEnd={endDrag}
      onMove={setPanel}
      {...extra}
    />
  );

  const step = view === 'tag' ? 1 : 7;
  const heading =
    view === 'tag'
      ? formatDayLong(date)
      : `Woche von ${formatDay(monday)} bis ${formatDay(addDays(monday, 6))}`;

  return (
    <section className="dispatch">
      <div className="page-header">
        <h1>Disposition</h1>
      </div>
      <div className="plan-toolbar">
        <div role="group" aria-label="Ansicht" className="segmented">
          <button
            type="button"
            aria-pressed={view === 'tag'}
            onClick={() => navigate({ view: 'tag' })}
          >
            Tag
          </button>
          <button
            type="button"
            aria-pressed={view === 'woche'}
            onClick={() => navigate({ view: 'woche' })}
          >
            Woche
          </button>
        </div>
        <button type="button" onClick={() => navigate({ date: addDays(date, -step) })}>
          {view === 'tag' ? 'Vorheriger Tag' : 'Vorherige Woche'}
        </button>
        <label className="plan-date">
          Datum{' '}
          <input
            type="date"
            value={date}
            onChange={(event) => event.target.value && navigate({ date: event.target.value })}
          />
        </label>
        <button type="button" onClick={() => navigate({ date: viennaToday() })}>
          Heute
        </button>
        <button type="button" onClick={() => navigate({ date: addDays(date, step) })}>
          {view === 'tag' ? 'Nächster Tag' : 'Nächste Woche'}
        </button>
      </div>
      <h2>{heading}</h2>
      {message && (
        <p className="notice" role="alert">
          {message}
        </p>
      )}
      <p className="visually-hidden" role="status">
        {notice}
      </p>
      {panel && (
        <MovePanel
          key={
            panel.kind === 'visit' ? `${panel.entry.visit.id}-${panel.technicianId}` : panel.job.id
          }
          moving={panel}
          technicians={technicians}
          date={date}
          pending={move.isPending || planJob.isPending}
          onSubmit={(target) => void apply(panel, target)}
          onCancel={() => setPanel(null)}
        />
      )}
      <div className="plan-layout">
        <div className="plan-board">
          {(schedule.isPending || technicianList.isPending) && (
            <p role="status">Plan wird geladen …</p>
          )}
          {(schedule.isError || technicianList.isError) && (
            <p role="alert" className="notice">
              Der Plan konnte nicht geladen werden.
            </p>
          )}
          {technicianList.data && technicians.length === 0 && (
            <p>Noch kein Benutzer hat die Rolle Techniker.</p>
          )}
          {schedule.data && technicians.length > 0 && view === 'tag' && (
            <DayBoard
              date={date}
              entries={entries}
              technicians={technicians}
              canMove={canMove}
              dragging={dragging}
              dropProps={dropProps}
              card={card}
            />
          )}
          {schedule.data && technicians.length > 0 && view === 'woche' && (
            <WeekBoard
              monday={monday}
              entries={entries}
              technicians={technicians}
              canMove={canMove}
              dragging={dragging}
              dropProps={dropProps}
              card={card}
            />
          )}
        </div>
        <aside className="plan-unplanned" aria-labelledby="plan-unplanned-heading">
          <h2 id="plan-unplanned-heading">Ohne Einsatz</h2>
          {unplanned.isPending && <p role="status">Aufträge werden geladen …</p>}
          {unplanned.isError && <p role="alert">Die Aufträge konnten nicht geladen werden.</p>}
          {unplanned.data && unplanned.data.items.length === 0 && (
            <p>Alle Aufträge sind eingeplant.</p>
          )}
          {unplanned.data && unplanned.data.items.length > 0 && (
            <ul aria-labelledby="plan-unplanned-heading">
              {unplanned.data.items.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  canMove={canMove && technicians.length > 0}
                  onDragStart={startDrag}
                  onDragEnd={endDrag}
                  onPlan={setPanel}
                />
              ))}
            </ul>
          )}
        </aside>
      </div>
    </section>
  );
}
