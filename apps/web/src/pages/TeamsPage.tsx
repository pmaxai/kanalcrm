import { useId, useState, type FormEvent } from 'react';
import { ApiError } from '../api/errors';
import { useDeleteTeam, useSaveTeam, useTeams, useTechnicians } from '../api/queries';
import { TextField } from '../components/fields';
import type { Team } from '../visits';

function TeamForm({ team, onDone }: { team?: Team; onDone: () => void }) {
  const [name, setName] = useState(team?.name ?? '');
  const [memberIds, setMemberIds] = useState<string[]>(team?.members.map((m) => m.id) ?? []);
  const [leadTechnicianId, setLeadId] = useState(team?.defaultLeadTechnician?.id ?? '');
  const technicians = useTechnicians();
  const save = useSaveTeam(team?.id);
  const leadSelect = useId();
  const errors =
    save.error instanceof ApiError && save.error.status === 400
      ? Object.fromEntries((save.error.problem?.errors ?? []).map((e) => [e.pointer, e.detail]))
      : {};
  const memberError = Object.entries(errors).find(([pointer]) =>
    pointer.startsWith('/memberIds'),
  )?.[1];

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate(
      {
        name: name.trim(),
        memberIds,
        ...(leadTechnicianId && memberIds.includes(leadTechnicianId)
          ? { defaultLeadTechnicianId: leadTechnicianId }
          : {}),
        ...(team ? { version: team.version } : {}),
      },
      { onSuccess: onDone },
    );
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      {save.isError && (
        <p className="notice" role="alert">
          {save.error instanceof ApiError && save.error.status === 409
            ? 'Das Team wurde inzwischen geändert. Bitte neu laden.'
            : save.error instanceof ApiError && save.error.status === 400
              ? 'Bitte die markierten Angaben prüfen.'
              : 'Speichern hat nicht geklappt. Bitte erneut versuchen.'}
        </p>
      )}
      <TextField
        label="Name des Teams"
        required
        value={name}
        onChange={setName}
        error={errors['/name']}
      />
      <fieldset className="radio-group">
        <legend>Mitglieder</legend>
        {(technicians.data?.items ?? []).map((technician) => (
          <label key={technician.id} className="checkbox-field">
            <input
              type="checkbox"
              checked={memberIds.includes(technician.id)}
              onChange={(event) =>
                setMemberIds((ids) =>
                  event.target.checked
                    ? [...ids, technician.id]
                    : ids.filter((id) => id !== technician.id),
                )
              }
            />
            {technician.displayName}
          </label>
        ))}
      </fieldset>
      {memberError && <p className="field-error">{memberError}</p>}
      <div className="field">
        <label htmlFor={leadSelect}>Standard-Einsatzleiter</label>
        <select
          id={leadSelect}
          value={leadTechnicianId}
          onChange={(event) => setLeadId(event.target.value)}
        >
          <option value="">– keiner –</option>
          {(technicians.data?.items ?? [])
            .filter((technician) => memberIds.includes(technician.id))
            .map((technician) => (
              <option key={technician.id} value={technician.id}>
                {technician.displayName}
              </option>
            ))}
        </select>
      </div>
      <div className="form-actions">
        <button type="submit" className="button-primary" disabled={save.isPending}>
          Team speichern
        </button>
        <button type="button" className="button-link" onClick={onDone}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

function TeamRow({ team }: { team: Team }) {
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const remove = useDeleteTeam(team.id);

  if (mode === 'edit') {
    return (
      <tr>
        <td colSpan={4}>
          <TeamForm team={team} onDone={() => setMode('view')} />
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <th scope="row">{team.name}</th>
      <td>{team.members.map((member) => member.displayName).join(', ')}</td>
      <td>{team.defaultLeadTechnician?.displayName ?? '–'}</td>
      <td>
        {mode === 'delete' ? (
          <div className="row-actions">
            <span>Team „{team.name}“ löschen?</span>
            <button type="button" onClick={() => remove.mutate()}>
              Löschen bestätigen
            </button>
            <button type="button" className="button-link" onClick={() => setMode('view')}>
              Abbrechen
            </button>
          </div>
        ) : (
          <div className="row-actions">
            <button type="button" onClick={() => setMode('edit')}>
              Bearbeiten
            </button>
            <button type="button" onClick={() => setMode('delete')}>
              Löschen
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}

/** Admin-Portal: Teams als Vorlage für die Besetzung von Einsätzen. */
export function TeamsPage() {
  const teams = useTeams();
  const [creating, setCreating] = useState(false);

  return (
    <section>
      <div className="page-header">
        <h1>Teams</h1>
        {!creating && (
          <button type="button" className="button-primary" onClick={() => setCreating(true)}>
            Neues Team
          </button>
        )}
      </div>
      <p className="lead">
        Teams sind Vorlagen: Beim Planen eines Einsatzes übernehmen sie Besetzung und Einsatzleiter,
        die danach frei änderbar sind. Mitglieder sind Benutzer mit der Rolle Techniker.
      </p>
      {creating && <TeamForm onDone={() => setCreating(false)} />}
      {teams.isPending && <p role="status">Teams werden geladen …</p>}
      {teams.isError && (
        <p role="alert" className="notice">
          Die Teams konnten nicht geladen werden.
        </p>
      )}
      {teams.data && teams.data.items.length === 0 && !creating && <p>Noch keine Teams.</p>}
      {teams.data && teams.data.items.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Team</th>
              <th scope="col">Mitglieder</th>
              <th scope="col">Standard-Einsatzleiter</th>
              <th scope="col">
                <span className="visually-hidden">Aktionen</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {teams.data.items.map((team) => (
              <TeamRow key={team.id} team={team} />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
