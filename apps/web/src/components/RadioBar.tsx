import { useCallback, useEffect, useRef, useState } from 'react';
import type { Participant, RemoteTrack, Room } from 'livekit-client';
import { useRadio, useRadioToken, useWakeRadio } from '../api/queries';

type State = 'off' | 'connecting' | 'on' | 'error';

/** Tasten in Eingabefeldern bleiben Tippen, keine Sprechtaste. */
function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.classList.contains('radio-talk')) return false;
  return (
    target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName)
  );
}

const nameOf = (participant: Participant) => participant.name || participant.identity;

/**
 * Funk der Disposition im Kanal „Zentrale“ (ADR 0027): verbinden, hören, mit gedrückter Taste oder
 * Leertaste sprechen. Beim Sprechen weckt das CRM die iPhones mit eingeschaltetem Funk. Nichts wird
 * aufgezeichnet.
 */
export function RadioBar() {
  const status = useRadio(true);
  const token = useRadioToken();
  const wake = useWakeRadio();
  const room = useRef<Room | undefined>(undefined);
  const audio = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>('off');
  const [talking, setTalking] = useState(false);
  const [speakers, setSpeakers] = useState<string[]>([]);
  const [connected, setConnected] = useState<string[]>([]);

  const disconnect = useCallback(() => {
    void room.current?.disconnect();
    room.current = undefined;
    setTalking(false);
    setSpeakers([]);
    setConnected([]);
    setState('off');
  }, []);

  async function connect() {
    setState('connecting');
    try {
      const access = await token.mutateAsync();
      // Erst beim Verbinden geladen: Wer nicht funkt, lädt den Medien-Client nicht.
      const { Room: RoomClass, RoomEvent, Track } = await import('livekit-client');
      const next = new RoomClass();
      const present = () =>
        setConnected(
          [...next.remoteParticipants.values()]
            .map(nameOf)
            .sort((a, b) => a.localeCompare(b, 'de')),
        );
      next.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
        if (track.kind === Track.Kind.Audio) audio.current?.appendChild(track.attach());
      });
      next.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
        track.detach().forEach((element) => element.remove());
      });
      next.on(RoomEvent.ActiveSpeakersChanged, (active: Participant[]) =>
        setSpeakers(active.filter((participant) => !participant.isLocal).map(nameOf)),
      );
      next.on(RoomEvent.ParticipantConnected, present);
      next.on(RoomEvent.ParticipantDisconnected, present);
      next.on(RoomEvent.Disconnected, () => {
        if (room.current === next) disconnect();
      });
      await next.connect(access.url, access.token);
      // Der Klick auf „Verbinden“ erlaubt dem Browser das Abspielen.
      await next.startAudio();
      room.current = next;
      present();
      setState('on');
    } catch {
      room.current = undefined;
      setState('error');
    }
  }

  const startTalking = useCallback(async () => {
    const current = room.current;
    if (!current || talking) return;
    setTalking(true);
    wake.mutate();
    try {
      await current.localParticipant.setMicrophoneEnabled(true);
    } catch {
      setTalking(false);
    }
  }, [talking, wake]);

  const stopTalking = useCallback(async () => {
    const current = room.current;
    if (!current || !talking) return;
    setTalking(false);
    await current.localParticipant.setMicrophoneEnabled(false);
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

  useEffect(() => () => void room.current?.disconnect(), []);

  if (!status.data?.enabled) return null;
  const channel = status.data.channels.find((entry) => entry.id === 'central');
  const reachable = (channel?.listeners ?? []).map((listener) => listener.user.displayName);

  return (
    <section className="radio-bar" aria-label="Funk">
      <strong>Funk {channel?.name ?? 'Zentrale'}</strong>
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
            {speakers.length > 0 ? `Es spricht: ${speakers.join(', ')}` : 'Niemand spricht'}
          </span>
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
