import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { fakeApi, me, renderApp } from '../test/app';
import { json } from '../test/fetch';

/** Stands in for the LiveKit client: no media, only what the bar does with it. */
const livekit = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;
  class FakeRoom {
    static all: FakeRoom[] = [];
    listeners = new Map<string, Listener[]>();
    remoteParticipants = new Map<string, { name: string; identity: string; isLocal: boolean }>();
    connected: [string, string] | undefined;
    audioStarted = false;
    microphone: boolean[] = [];
    localParticipant = {
      setMicrophoneEnabled: async (enabled: boolean) => {
        this.microphone.push(enabled);
      },
    };
    constructor() {
      FakeRoom.all.push(this);
    }
    /** The room connected with this token, i.e. to this channel. */
    static with(token: string) {
      return FakeRoom.all.findLast((room) => room.token === token);
    }
    token: string | undefined;
    on(event: string, listener: Listener) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
      return this;
    }
    emit(event: string, ...args: unknown[]) {
      for (const listener of this.listeners.get(event) ?? []) listener(...args);
    }
    async connect(url: string, token: string) {
      this.connected = [url, token];
      this.token = token;
    }
    async startAudio() {
      this.audioStarted = true;
    }
    async disconnect() {
      this.connected = undefined;
    }
  }
  return { FakeRoom };
});

vi.mock('livekit-client', () => ({
  Room: livekit.FakeRoom,
  RoomEvent: {
    TrackSubscribed: 'trackSubscribed',
    TrackUnsubscribed: 'trackUnsubscribed',
    ActiveSpeakersChanged: 'activeSpeakersChanged',
    ParticipantConnected: 'participantConnected',
    ParticipantDisconnected: 'participantDisconnected',
    Disconnected: 'disconnected',
  },
  Track: { Kind: { Audio: 'audio' } },
}));

const KARL = '00000000-0000-4000-8000-0000000000c2';
const NORTH = '00000000-0000-4000-8000-0000000000e1';

const access = (token: string) => () =>
  json({ token, url: 'wss://crm.example.test/funk', expiresAt: '2026-12-18T08:10:00Z' }, 201);

const radio = {
  enabled: true,
  pushEnabled: true,
  url: 'wss://crm.example.test/funk',
  channels: [
    {
      id: 'central',
      name: 'Zentrale',
      listeners: [
        {
          user: { id: KARL, displayName: 'Karl Kollege' },
          devices: 1,
        },
      ],
    },
  ],
  teams: [{ id: `team-${NORTH}`, name: 'Team Nord', listeners: [] }],
  people: [
    {
      channelId: `direct-${KARL}`,
      user: { id: KARL, displayName: 'Karl Kollege' },
      dispatcher: false,
      devices: 1,
    },
  ],
};

describe('Funk der Disposition im Browser', () => {
  it('verbindet, zeigt wer spricht und weckt beim Sprechen die iPhones', async () => {
    const { requests } = fakeApi({
      'GET /me': () => json(me(['dispatcher'])),
      'GET /radio': () => json(radio),
      'POST /radio/channels/central/token': access('zugang'),
      'POST /radio/channels/inbox/token': access('postfach'),
      'POST /radio/channels/central/wake': () => json({ woken: 1 }),
    });
    renderApp('/');

    const bar = await screen.findByRole('region', { name: 'Funk' });
    expect(within(bar).getByText('Erreichbar über das iPhone: Karl Kollege')).toBeTruthy();
    await userEvent.click(within(bar).getByRole('button', { name: 'Funk verbinden' }));
    const talk = await within(bar).findByRole('button', { name: 'Sprechen' });
    const room = livekit.FakeRoom.with('zugang')!;
    expect(room.connected).toEqual(['wss://crm.example.test/funk', 'zugang']);
    expect(room.audioStarted).toBe(true);
    // The inbox for one-to-one talks is heard as well.
    expect(livekit.FakeRoom.with('postfach')?.audioStarted).toBe(true);

    // Gedrückt halten: wecken, Mikrofon an; loslassen: Mikrofon aus.
    fireEvent.pointerDown(talk);
    await waitFor(() => expect(room.microphone).toEqual([true]));
    expect(within(bar).getByRole('button', { name: 'Du sprichst …' })).toHaveProperty(
      'ariaPressed',
      'true',
    );
    await waitFor(() =>
      expect(requests().filter((request) => request.url.endsWith('/wake'))).toHaveLength(1),
    );
    fireEvent.pointerUp(within(bar).getByRole('button', { name: 'Du sprichst …' }));
    await waitFor(() => expect(room.microphone).toEqual([true, false]));

    // Leertaste wie die Sprechtaste, nicht beim Tippen in Feldern.
    fireEvent.keyDown(window, { code: 'Space' });
    await waitFor(() => expect(room.microphone).toEqual([true, false, true]));
    fireEvent.keyUp(window, { code: 'Space' });
    await waitFor(() => expect(room.microphone).toEqual([true, false, true, false]));

    act(() => {
      room.remoteParticipants.set('k', { name: 'Karl Kollege', identity: 'k', isLocal: false });
      room.emit('participantConnected');
      room.emit('activeSpeakersChanged', [{ name: 'Karl Kollege', identity: 'k', isLocal: false }]);
    });
    expect(within(bar).getByText('Es spricht: Karl Kollege')).toBeTruthy();
    expect(within(bar).getByText('Verbunden: Karl Kollege')).toBeTruthy();

    await userEvent.click(within(bar).getByRole('button', { name: 'Trennen' }));
    expect(room.connected).toBeUndefined();
    expect(livekit.FakeRoom.all.every((entry) => entry.connected === undefined)).toBe(true);
    expect(within(bar).getByRole('button', { name: 'Funk verbinden' })).toBeTruthy();
  });

  it('spricht in Teamkanäle und Einzelgespräche und antwortet, wer direkt anfunkt', async () => {
    const { requests } = fakeApi({
      'GET /me': () => json(me(['dispatcher'])),
      'GET /radio': () => json(radio),
      'POST /radio/channels/central/token': access('zugang'),
      'POST /radio/channels/inbox/token': access('postfach'),
      [`POST /radio/channels/team-${NORTH}/token`]: access('team'),
      [`POST /radio/channels/team-${NORTH}/wake`]: () => json({ woken: 2 }),
      [`POST /radio/channels/direct-${KARL}/token`]: access('direkt'),
      [`POST /radio/channels/direct-${KARL}/wake`]: () => json({ woken: 1 }),
    });
    renderApp('/');
    const bar = await screen.findByRole('region', { name: 'Funk' });
    await userEvent.click(within(bar).getByRole('button', { name: 'Funk verbinden' }));
    const target = await within(bar).findByRole('combobox', { name: 'Sprechen in' });
    expect(within(target).getByRole('option', { name: 'Zentrale' })).toBeTruthy();

    // A chosen team channel is heard until closed; talking wakes its iPhones.
    await userEvent.selectOptions(target, `team-${NORTH}`);
    await waitFor(() => expect(livekit.FakeRoom.with('team')?.audioStarted).toBe(true));
    const team = livekit.FakeRoom.with('team')!;
    fireEvent.pointerDown(within(bar).getByRole('button', { name: 'Sprechen' }));
    await waitFor(() => expect(team.microphone).toEqual([true]));
    await waitFor(() =>
      expect(requests().some((request) => request.url.endsWith(`team-${NORTH}/wake`))).toBe(true),
    );
    fireEvent.pointerUp(within(bar).getByRole('button', { name: 'Du sprichst …' }));
    await waitFor(() => expect(team.microphone).toEqual([true, false]));
    act(() =>
      team.emit('activeSpeakersChanged', [
        { name: 'Karl Kollege', identity: KARL, isLocal: false },
      ]),
    );
    expect(within(bar).getByText('Es spricht: Karl Kollege (Team Nord)')).toBeTruthy();

    // Someone speaks into the inbox: the bar names them and offers to answer one-to-one.
    act(() =>
      livekit.FakeRoom.with('postfach')!.emit('activeSpeakersChanged', [
        { name: 'Karl Kollege', identity: KARL, isLocal: false },
      ]),
    );
    expect(within(bar).getByText(/Karl Kollege \(direkt\)/)).toBeTruthy();
    await userEvent.click(within(bar).getByRole('button', { name: 'Antworten' }));
    expect((target as HTMLSelectElement).value).toBe(`direct-${KARL}`);
    fireEvent.pointerDown(within(bar).getByRole('button', { name: 'Sprechen' }));
    await waitFor(() => expect(livekit.FakeRoom.with('direkt')?.microphone).toEqual([true]));
    expect(requests().some((request) => request.url.endsWith(`direct-${KARL}/wake`))).toBe(true);
    fireEvent.pointerUp(within(bar).getByRole('button', { name: 'Du sprichst …' }));
    await waitFor(() => expect(livekit.FakeRoom.with('direkt')?.microphone).toEqual([true, false]));

    await userEvent.click(within(bar).getByRole('button', { name: 'Team Nord nicht mehr hören' }));
    expect(team.connected).toBeUndefined();
    expect(within(bar).queryByRole('button', { name: 'Team Nord nicht mehr hören' })).toBeNull();
  });

  it('zeigt den Funk nur der Disposition und nur, wenn er eingerichtet ist', async () => {
    fakeApi({
      'GET /me': () => json(me(['dispatcher'])),
      'GET /radio': () => json({ ...radio, enabled: false }),
    });
    renderApp('/');
    await screen.findByText(/Angemeldet als/);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Funk' })).toBeNull());
  });
});
