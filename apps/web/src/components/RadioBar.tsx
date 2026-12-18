import { useCallback, useEffect, useRef, useState } from 'react';
import type { Participant, RemoteTrack, Room } from 'livekit-client';
import { useRadio, useRadioToken, useWakeRadio } from '../api/queries';

type State = 'off' | 'connecting' | 'on' | 'error';

const CENTRAL = 'central';
const INBOX = 'inbox';

/** Tasten in Eingabefeldern bleiben Tippen, keine Sprechtaste. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.classList.contains('radio-talk')) return false;
  return (
    target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName)
  );
}

const nameOf = (participant: Participant) => participant.name || participant.identity;

/** Wer direkt anfunkt: Name und Kennung, die zugleich den Kanal für die Antwort ergibt. */
interface Caller {
  name: string;
  identity: string;
}

/**
 * Funk der Disposition (ADR 0027, 0029): verbinden, hören, mit gedrückter Taste oder Leertaste
 * sprechen. Die Leiste hört die Zentrale, das eigene Postfach für Einzelgespräche und die
 * geöffneten Teamkanäle; gesprochen wird in den gewählten Kanal. Beim Sprechen weckt das CRM die
 * iPhones, die den Kanal hören. Nichts wird aufgezeichnet.
 */
export function RadioBar() {
  const status = useRadio(true);
  const token = useRadioToken();
  const wake = useWakeRadio();
  /** Offene Verbindungen je Kanal; Einzelgespräche nur zum Sprechen. */
  const rooms = useRef(new Map<string, Room>());
  const audio = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>('off');
  const [talking, setTalking] = useState(false);
  const [target, setTarget] = useState(CENTRAL);
  const [openTeams, setOpenTeams] = useState<string[]>([]);
  const [speakers, setSpeakers] = useState<Record<string, string[]>>({});
  const [connected, setConnected] = useState<string[]>([]);
  const [caller, setCaller] = useState<Caller | undefined>(undefined);

  const teams = status.data?.teams ?? [];
  const people = status.data?.people ?? [];
  const channelName = useCallback(
    (channel: string) => {
      if (channel === CENTRAL) return 'Zentrale';
      const team = teams.find((entry) => entry.id === channel);
      if (team) return team.name;
      return people.find((entry) => entry.channelId === channel)?.user.displayName ?? channel;
    },
    [teams, people],
  );

  const disconnect = useCallback(() => {
    const open = [...rooms.current.values()];
    rooms.current.clear();
    for (const room of open) void room.disconnect();
    setTalking(false);
    setSpeakers({});
    setConnected([]);
    setOpenTeams([]);
    setCaller(undefined);
    setTarget(CENTRAL);
    setState('off');
  }, []);

  const close = useCallback((channel: string) => {
    const room = rooms.current.get(channel);
    rooms.current.delete(channel);
    void room?.disconnect();
    setOpenTeams((open) => open.filter((entry) => entry !== channel));
    setSpeakers((current) => {
      const rest = { ...current };
      delete rest[channel];
      return rest;
    });
  }, []);

  /** Verbindet einen Kanal; schon offene Kanäle bleiben, wie sie sind. */
  const open = useCallback(
    async (channel: string): Promise<Room> => {
      const existing = rooms.current.get(channel);
      if (existing) return existing;
      const access = await token.mutateAsync(channel);
      // Erst beim Verbinden geladen: Wer nicht funkt, lädt den Medien-Client nicht.
      const { Room: RoomClass, RoomEvent, Track } = await import('livekit-client');
      const room = new RoomClass();
      const present = () =>
        setConnected(
          [...room.remoteParticipants.values()]
            .map(nameOf)
            .sort((a, b) => a.localeCompare(b, 'de')),
        );
      room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
        if (track.kind === Track.Kind.Audio) audio.current?.appendChild(track.attach());
      });
      room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
        track.detach().forEach((element) => element.remove());
      });
      room.on(RoomEvent.ActiveSpeakersChanged, (active: Participant[]) => {
        const remote = active.filter((participant) => !participant.isLocal);
        setSpeakers((current) => ({ ...current, [channel]: remote.map(nameOf) }));
        // Wer ins Postfach spricht, meint die Disposition direkt; ihm kann sie antworten.
        const first = remote[0];
        if (channel === INBOX && first) {
          setCaller({ name: nameOf(first), identity: first.identity });
        }
      });
      if (channel === CENTRAL) {
        room.on(RoomEvent.ParticipantConnected, present);
        room.on(RoomEvent.ParticipantDisconnected, present);
      }
      room.on(RoomEvent.Disconnected, () => {
        if (rooms.current.get(channel) !== room) return;
        if (channel === CENTRAL) disconnect();
        else close(channel);
      });
      rooms.current.set(channel, room);
      try {
        await room.connect(access.url, access.token);
        // Der Klick auf „Verbinden“ erlaubt dem Browser das Abspielen.
        await room.startAudio();
      } catch (error) {
        if (rooms.current.get(channel) === room) rooms.current.delete(channel);
        throw error;
      }
      if (channel === CENTRAL) present();
      return room;
    },
    [token, disconnect, close],
  );

  async function connect() {
    setState('connecting');
    try {
      await open(CENTRAL);
      await open(INBOX);
      setState('on');
    } catch {
      const left = [...rooms.current.values()];
      rooms.current.clear();
      for (const room of left) void room.disconnect();
      setState('error');
    }
  }

  async function choose(channel: string) {
    setTarget(channel);
    // Ein gewählter Teamkanal bleibt offen und ist zu hören, bis die Disposition ihn schließt.
    if (channel.startsWith('team-') && !openTeams.includes(channel)) {
      setOpenTeams((current) => [...current, channel]);
      try {
        await open(channel);
      } catch {
        setOpenTeams((current) => current.filter((entry) => entry !== channel));
      }
    }
  }

  const startTalking = useCallback(async () => {
    if (state !== 'on' || talking) return;
    setTalking(true);
    wake.mutate(target);
    try {
      const room = await open(target);
      await room.localParticipant.setMicrophoneEnabled(true);
    } catch {
      setTalking(false);
    }
  }, [state, talking, target, wake, open]);

  const stopTalking = useCallback(async () => {
    if (!talking) return;
    setTalking(false);
    // Alle offenen Kanäle stumm, falls während des Sprechens der Kanal gewechselt hat.
    await Promise.all(
      [...rooms.current.values()].map((room) =>
        room.localParticipant.setMicrophoneEnabled(false).catch(() => undefined),
      ),
    );
  }, [talking]);

  // Leertaste gedrückt halten wie eine Sprechtaste, außer beim Tippen.
  useEffect(() => {
    if (state !== 'on') return;
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || typing(event.target)) return;
      event.preventDefault();
      void startTalking();
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || typing(event.target)) return;
      event.preventDefault();
      void stopTalking();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [state, startTalking, stopTalking]);

  useEffect(
    () => () => {
      for (const room of rooms.current.values()) void room.disconnect();
    },
    [],
  );

  if (!status.data?.enabled) return null;
  const central = status.data.channels.find((entry) => entry.id === CENTRAL);
  const reachable = (central?.listeners ?? []).map((listener) => listener.user.displayName);
  const speaking = Object.entries(speakers).flatMap(([channel, names]) =>
    names.map((name) => {
      if (channel === CENTRAL) return name;
      if (channel === INBOX) return `${name} (direkt)`;
      return `${name} (${channelName(channel)})`;
    }),
  );

  return (
    <section className="radio-bar" aria-label="Funk">
      <strong>Funk</strong>
      {state === 'off' && (
        <button type="button" onClick={() => void connect()}>
          Funk verbinden
        </button>
      )}
      {state === 'connecting' && <span role="status">Verbinde …</span>}
      {state === 'error' && (
        <span role="alert">
          Der Funk ließ sich nicht verbinden.{' '}
          <button type="button" onClick={() => void connect()}>
            Erneut versuchen
          </button>
        </span>
      )}
      {state === 'on' && (
        <>
          <label>
            Sprechen in{' '}
            <select
              value={target}
              disabled={talking}
              onChange={(event) => void choose(event.target.value)}
            >
              <option value={CENTRAL}>{central?.name ?? 'Zentrale'}</option>
              {teams.length > 0 && (
                <optgroup label="Teams">
                  {teams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {people.length > 0 && (
                <optgroup label="Einzelgespräch">
                  {people.map((person) => (
                    <option key={person.channelId} value={person.channelId}>
                      {person.user.displayName}
                      {person.devices === 0 && !person.dispatcher ? ' (kein iPhone mit Funk)' : ''}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          <button
            type="button"
            className={talking ? 'radio-talk talking' : 'radio-talk'}
            aria-pressed={talking}
            onPointerDown={() => void startTalking()}
            onPointerUp={() => void stopTalking()}
            onPointerLeave={() => void stopTalking()}
          >
            {talking ? 'Du sprichst …' : 'Sprechen'}
          </button>
          <span className="hint">gedrückt halten oder Leertaste</span>
          <span role="status">
            {speaking.length > 0 ? `Es spricht: ${speaking.join(', ')}` : 'Niemand spricht'}
          </span>
          {caller && (
            <span>
              {caller.name} hat dich direkt angefunkt.{' '}
              <button
                type="button"
                className="button-link"
                onClick={() => {
                  setTarget(`direct-${caller.identity}`);
                  setCaller(undefined);
                }}
              >
                Antworten
              </button>
            </span>
          )}
          {openTeams.map((channel) => (
            <button
              key={channel}
              type="button"
              className="button-link"
              disabled={talking}
              onClick={() => {
                close(channel);
                if (target === channel) setTarget(CENTRAL);
              }}
            >
              {channelName(channel)} nicht mehr hören
            </button>
          ))}
          <span className="hint">
            Verbunden: {connected.length > 0 ? connected.join(', ') : 'niemand sonst'}
          </span>
          <button type="button" className="button-link" onClick={disconnect}>
            Trennen
          </button>
        </>
      )}
      <span className="hint">
        Erreichbar über das iPhone: {reachable.length > 0 ? reachable.join(', ') : 'niemand'}
        {!status.data.pushEnabled && ' (iPhones werden noch nicht geweckt)'}
      </span>
      <div ref={audio} hidden />
    </section>
  );
}
