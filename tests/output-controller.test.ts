import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { defaultMediaSet } from '../src/core/media.js';
import { FULL_LAYOUT, HALF_HALF_LAYOUT } from '../src/core/layouts.js';
import {
  EVENT_BACKGROUND,
  EVENT_CUE,
  EVENT_CUE_END,
  EVENT_LAYOUT,
  EVENT_READY,
  EVENT_READY_REQUEST,
  EVENT_RESULT,
  EVENT_PLAYBACK,
} from '../src/app/events.js';
import type { EventBus } from '../src/app/native.js';
import {
  OutputController,
  READY_TIMEOUT_MS,
  type OutputHandlers,
} from '../src/app/output-controller.js';
import type { Cue, MediaSet } from '../src/core/domain.js';

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
  emitTo: vi.fn<(target: string, event: string, payload?: unknown) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  listen: vi.fn((name: string, callback: (event: { payload: unknown }) => void) => {
    mocks.listeners.set(name, callback);
    return () => mocks.listeners.delete(name);
  }),
}));

/** The renderer channel, recorded the way the old targeted emits were. */
const bus: EventBus = {
  emit: (name, payload) => mocks.emitTo('presentation', name, payload),
  listen: async <T>(name: string, handler: (payload: T) => void) =>
    mocks.listen(name, (event) => handler(event.payload as T)),
};
const mediaUrl = (path: string) => `asset://${path}`;

const settings = {
  intervalSeconds: 10,
  transition: 'crossfade' as const,
  imageSizing: 'fit' as const,
  layout: FULL_LAYOUT,
};

function mediaSet(type: 'image' | 'video' = 'image'): MediaSet {
  return {
    ...defaultMediaSet('Output tests'),
    items: [{ id: 'item', type, path: type === 'image' ? '/image.png' : '/video.mp4' }],
  };
}

function handlers(): OutputHandlers & {
  warnings: string[];
  stopped: string[];
  positions: number[];
} {
  const warnings: string[] = [];
  const stopped: string[] = [];
  const positions: number[] = [];
  return {
    warnings,
    stopped,
    positions,
    onPosition: (position) => positions.push(position),
    onStopped: (reason) => stopped.push(reason),
    onCueState: () => undefined,
    onWarning: (message) => warnings.push(message),
  };
}

function send(name: string, payload: unknown): void {
  mocks.listeners.get(name)?.({ payload });
}

function readyRequest(): { token: number } {
  const call = [...mocks.emitTo.mock.calls]
    .reverse()
    .find((candidate) => candidate[1] === EVENT_READY_REQUEST);
  if (!call) throw new Error('no readiness request was emitted');
  return call[2] as { token: number };
}

function backgroundRequest(): { token: number; sessionToken: number } {
  const calls = mocks.emitTo.mock.calls.filter(([, event]) => event === EVENT_BACKGROUND);
  const payload = calls.at(-1)?.[2] as { token: number; sessionToken: number } | undefined;
  if (!payload) throw new Error('no background request was emitted');
  return payload;
}

async function beginReady(
  controller: OutputController,
  set: MediaSet = defaultMediaSet('Empty'),
): Promise<boolean> {
  const pending = controller.begin(set, settings);
  const request = readyRequest();
  send(EVENT_READY, request);
  return pending;
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.listeners.clear();
  mocks.emitTo.mockReset();
  mocks.emitTo.mockResolvedValue(undefined);
  mocks.listen.mockClear();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: globalThis,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('OutputController readiness and run boundaries', () => {
  it('starts only after the correlated presentation ready event', async () => {
    const controller = new OutputController(handlers(), bus, mediaUrl);
    await controller.init();
    const pending = controller.begin(defaultMediaSet('Empty'), settings);
    const request = readyRequest();
    expect(request.token).toBeGreaterThan(0);
    expect(controller.active).toBe(false);
    send(EVENT_READY, { token: request.token - 1 });
    expect(controller.active).toBe(false);
    send(EVENT_READY, request);
    await expect(pending).resolves.toBe(true);
    expect(controller.active).toBe(true);
  });

  it('fails a readiness timeout, ignores a late ready, and can retry', async () => {
    const state = handlers();
    const controller = new OutputController(state, bus, mediaUrl);
    await controller.init();
    const first = controller.begin(defaultMediaSet('Empty'), settings);
    const oldRequest = readyRequest();
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS);
    await expect(first).resolves.toBe(false);
    expect(controller.active).toBe(false);
    expect(controller.lastBeginFailure).toBe('presentation-not-ready');
    expect(state.warnings).toContain('The output window did not finish starting.');
    send(EVENT_READY, oldRequest);
    expect(controller.active).toBe(false);

    const retry = controller.begin(defaultMediaSet('Empty'), settings);
    const newRequest = readyRequest();
    expect(newRequest.token).not.toBe(oldRequest.token);
    send(EVENT_READY, oldRequest);
    expect(controller.active).toBe(false);
    send(EVENT_READY, newRequest);
    await expect(retry).resolves.toBe(true);
    expect(controller.active).toBe(true);
  });

  it('keeps a failed renderer start inactive and closes its presentation path', async () => {
    const state = handlers();
    const controller = new OutputController(state, bus, mediaUrl);
    await controller.init();
    mocks.emitTo.mockImplementation((_, event) =>
      event === EVENT_LAYOUT
        ? Promise.reject(new Error('renderer disappeared'))
        : Promise.resolve(),
    );
    const pending = controller.begin(defaultMediaSet('Empty'), settings);
    send(EVENT_READY, readyRequest());
    await expect(pending).resolves.toBe(false);
    expect(controller.active).toBe(false);
    expect(controller.lastBeginFailure).toBe('presentation-unavailable');
    expect(mocks.emitTo.mock.calls.some(([, event]) => event === 'picta://present-clear')).toBe(
      true,
    );
  });

  it('separates start-stop-start sessions and ignores stale playback tokens', async () => {
    const state = handlers();
    const controller = new OutputController(state, bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller, mediaSet('video'))).resolves.toBe(true);
    const first = backgroundRequest();
    controller.stop();

    const secondStart = controller.begin(mediaSet('video'), settings);
    const secondReady = readyRequest();
    send(EVENT_READY, secondReady);
    await expect(secondStart).resolves.toBe(true);
    const second = backgroundRequest();
    expect(second.sessionToken).not.toBe(first.sessionToken);

    send(EVENT_PLAYBACK, {
      token: first.token,
      event: 'ended',
      ok: true,
      sessionToken: first.sessionToken,
    });
    expect(backgroundRequest()).toEqual(second);
    send(EVENT_RESULT, { token: second.token, ok: true, sessionToken: second.sessionToken });
    send(EVENT_PLAYBACK, {
      token: second.token,
      event: 'ended',
      ok: true,
      sessionToken: second.sessionToken,
    });
    expect(backgroundRequest().token).not.toBe(second.token);
    expect(controller.active).toBe(true);
  });

  it('skips renderer media failures while retaining valid items', async () => {
    const state = handlers();
    const controller = new OutputController(state, bus, mediaUrl);
    await controller.init();
    const set: MediaSet = {
      ...mediaSet('image'),
      items: [
        { id: 'bad', type: 'image', path: '/bad.png' },
        { id: 'good', type: 'image', path: '/good.png' },
      ],
    };
    await expect(beginReady(controller, set)).resolves.toBe(true);
    const failed = backgroundRequest();
    send(EVENT_RESULT, {
      token: failed.token,
      ok: false,
      sessionToken: failed.sessionToken,
    });
    expect(state.warnings).toContain('Skipped bad.png because it could not play.');
    expect(backgroundRequest().token).not.toBe(failed.token);
    expect(controller.active).toBe(true);
  });

  it('stops when the presentation disappears during playback', async () => {
    const state = handlers();
    const controller = new OutputController(state, bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller, mediaSet())).resolves.toBe(true);
    mocks.emitTo.mockImplementation((_, event) =>
      event === EVENT_BACKGROUND ? Promise.reject(new Error('window closed')) : Promise.resolve(),
    );
    controller.next();
    await Promise.resolve();
    expect(controller.active).toBe(false);
    expect(state.stopped).toContain('display-lost');
  });

  it('cancels a cue and prevents its late completion from changing playback', async () => {
    const state = handlers();
    const controller = new OutputController(state, bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller)).resolves.toBe(true);
    const cue: Cue = {
      type: 'player-card',
      playerId: 'p1',
      target: 'program',
      holdMs: 1000,
      number: '1',
      name: 'Player',
      position: 'OH',
      stats: [],
    };
    const pending = controller.playCue(cue, { kind: 'single-player', label: '#1 Player' });
    await Promise.resolve();
    controller.cancelCue();
    await expect(pending).resolves.toBe('cancelled');
    expect(mocks.emitTo.mock.calls.some(([, event]) => event === EVENT_CUE_END)).toBe(true);
  });

  it('updates layout only while live and keeps output recoverable after a timeout', async () => {
    const controller = new OutputController(handlers(), bus, mediaUrl);
    await controller.init();
    controller.setLayout(HALF_HALF_LAYOUT);
    expect(mocks.emitTo.mock.calls.some(([, event]) => event === EVENT_LAYOUT)).toBe(false);
    await expect(beginReady(controller)).resolves.toBe(true);
    controller.setLayout(HALF_HALF_LAYOUT);
    expect(mocks.emitTo.mock.calls.some(([, event]) => event === EVENT_LAYOUT)).toBe(true);
    controller.stop();
    expect(controller.active).toBe(false);
  });
});

describe('cue endings', () => {
  const card: Cue = {
    type: 'player-card',
    playerId: 'p1',
    target: 'program',
    holdMs: 1000,
    number: '1',
    name: 'Player',
    position: 'OH',
    stats: [],
  };
  const backgrounds = () =>
    mocks.emitTo.mock.calls.filter(([, event]) => event === EVENT_BACKGROUND).length;

  async function liveWithMedia(state = handlers()) {
    const controller = new OutputController(state, bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller, mediaSet())).resolves.toBe(true);
    const shown = backgroundRequest();
    send(EVENT_RESULT, { token: shown.token, ok: true, sessionToken: shown.sessionToken });
    return controller;
  }

  it('resumes the rotation after a cue is ended early', async () => {
    const controller = await liveWithMedia();
    const pending = controller.playCue(card, { kind: 'single-player', label: '#1 Player' });
    await Promise.resolve();
    const before = backgrounds();
    controller.cancelCue();
    await pending;
    expect(backgrounds()).toBeGreaterThan(before);
  });
});

describe('lineup cues', () => {
  const card = (id: string): Extract<Cue, { type: 'player-card' }> => ({
    type: 'player-card',
    playerId: id,
    target: 'program',
    holdMs: 1000,
    number: id,
    name: `Player ${id}`,
    position: '',
    stats: [],
  });
  const video = (id: string): Cue => ({
    type: 'video',
    target: 'program',
    path: `/${id}.mp4`,
    playerId: id,
    label: `Player ${id}`,
    fallback: card(id),
  });
  const cues = () =>
    mocks.emitTo.mock.calls
      .filter(([, event]) => event === EVENT_CUE)
      .map(([, , payload]) => payload as { cue: Cue; token: number; sessionToken: number });

  async function live(state = handlers()) {
    const controller = new OutputController(state, bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller, mediaSet())).resolves.toBe(true);
    return controller;
  }

  it('shows the player card when an intro video cannot play, and carries on', async () => {
    const state = handlers();
    const controller = await live(state);
    const pending = controller.playCues([video('1'), card('2')], {
      kind: 'ordered-group',
      label: 'Starting lineup',
    });
    await vi.advanceTimersByTimeAsync(0);
    const first = cues().at(-1)!;
    expect(first.cue.type).toBe('video');
    send(EVENT_PLAYBACK, {
      token: first.token,
      event: 'failed',
      ok: false,
      sessionToken: first.sessionToken,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(cues().at(-1)!.cue).toMatchObject({ type: 'player-card', playerId: '1' });
    expect(state.warnings.some((text) => text.includes('Player 1'))).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(cues().at(-1)!.cue).toMatchObject({ type: 'player-card', playerId: '2' });
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toEqual(['played', 'played']);
  });

  it('with hold, a card stays up until Next and an ended video holds its last frame', async () => {
    const controller = await live();
    void controller.playCues(
      [card('1'), video('2'), card('3')],
      { kind: 'ordered-group', label: 'Starting lineup' },
      { hold: true },
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(cues().at(-1)!.cue).toMatchObject({ playerId: '1' });
    controller.nextCue();
    await vi.advanceTimersByTimeAsync(0);
    const playing = cues().at(-1)!;
    expect(playing.cue).toMatchObject({ type: 'video', playerId: '2' });
    send(EVENT_PLAYBACK, {
      token: playing.token,
      event: 'ended',
      ok: true,
      sessionToken: playing.sessionToken,
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(cues().at(-1)!.cue).toMatchObject({ playerId: '2' });
    expect(controller.cueActive).toBe(true);
    // Turning auto-advance back on releases the held video and continues.
    controller.setCueHold(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(cues().at(-1)!.cue).toMatchObject({ playerId: '3' });
  });
});

describe('seamless playback messages', () => {
  const ended = (cueEnds: () => unknown[]) => cueEnds().length;
  const cueEnds = () =>
    mocks.emitTo.mock.calls
      .filter(([, event]) => event === EVENT_CUE_END)
      .map(([, , payload]) => payload as { cueToken: number });
  const cueMessages = () =>
    mocks.emitTo.mock.calls
      .filter(([, event]) => event === EVENT_CUE)
      .map(([, , payload]) => payload as { cue: Cue; token: number; sessionToken: number });
  const lineupVideo = (id: string): Cue => ({
    type: 'video',
    target: 'program',
    path: `/${id}.mp4`,
    playerId: id,
    label: `Player ${id}`,
  });

  it('asks the renderer to loop a video that is the only item in the rotation', async () => {
    const controller = new OutputController(handlers(), bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller, mediaSet('video'))).resolves.toBe(true);
    expect(backgroundRequest()).toMatchObject({ loop: true });
  });

  it('does not loop a video that has other playable items after it', async () => {
    const controller = new OutputController(handlers(), bus, mediaUrl);
    await controller.init();
    const set: MediaSet = {
      ...mediaSet('video'),
      items: [
        { id: 'a', type: 'video', path: '/a.mp4' },
        { id: 'b', type: 'image', path: '/b.png' },
      ],
    };
    await expect(beginReady(controller, set)).resolves.toBe(true);
    expect(backgroundRequest()).not.toHaveProperty('loop');
  });

  it('never loops an image', async () => {
    const controller = new OutputController(handlers(), bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller, mediaSet('image'))).resolves.toBe(true);
    expect(backgroundRequest()).not.toHaveProperty('loop');
  });

  it('sends no cue end between auto-advancing videos, and one when the sequence ends', async () => {
    const controller = new OutputController(handlers(), bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller)).resolves.toBe(true);
    const done = controller.playCues([lineupVideo('1'), lineupVideo('2')], {
      kind: 'ordered-group',
      label: 'Starting lineup',
    });
    await vi.advanceTimersByTimeAsync(0);
    const first = cueMessages().at(-1)!;
    send(EVENT_PLAYBACK, {
      token: first.token,
      event: 'ended',
      ok: true,
      sessionToken: first.sessionToken,
    });
    await vi.advanceTimersByTimeAsync(0);
    const second = cueMessages().at(-1)!;
    expect(second.cue).toMatchObject({ playerId: '2' });
    // The renderer swaps video 1 for video 2 itself; ending cue 1 would blank it.
    expect(ended(cueEnds)).toBe(0);
    send(EVENT_PLAYBACK, {
      token: second.token,
      event: 'ended',
      ok: true,
      sessionToken: second.sessionToken,
    });
    await expect(done).resolves.toEqual(['played', 'played']);
    expect(cueEnds()).toEqual([expect.objectContaining({ cueToken: second.token })]);
  });

  it('sends no cue end for a manual Next, but ends the last cue when cancelled', async () => {
    const controller = new OutputController(handlers(), bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller)).resolves.toBe(true);
    void controller.playCues(
      [lineupVideo('1'), lineupVideo('2')],
      { kind: 'ordered-group', label: 'Starting lineup' },
      { hold: true },
    );
    await vi.advanceTimersByTimeAsync(0);
    controller.nextCue();
    await vi.advanceTimersByTimeAsync(0);
    const second = cueMessages().at(-1)!;
    expect(second.cue).toMatchObject({ playerId: '2' });
    expect(ended(cueEnds)).toBe(0);
    controller.previousCue();
    await vi.advanceTimersByTimeAsync(0);
    expect(ended(cueEnds)).toBe(0);
    controller.cancelCue();
    await vi.advanceTimersByTimeAsync(0);
    const last = cueMessages().at(-1)!;
    expect(cueEnds()).toEqual([expect.objectContaining({ cueToken: last.token })]);
  });

  it('ends a cancelled cue even when its message was still in flight', async () => {
    const controller = new OutputController(handlers(), bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller)).resolves.toBe(true);
    const pending = controller.playCue(lineupVideo('1'), { kind: 'single-media', label: 'x' });
    controller.cancelCue();
    await pending;
    expect(ended(cueEnds)).toBe(1);
  });
});

describe('cue sources', () => {
  it('fails a video cue the host has not granted instead of waiting forever', async () => {
    const controller = new OutputController(handlers(), bus, (path) =>
      path === '/granted.mp4' ? 'http://127.0.0.1:1/granted' : '',
    );
    await controller.init();
    await expect(beginReady(controller, mediaSet())).resolves.toBe(true);
    const outcome = await controller.playCue(
      { type: 'video', target: 'program', path: '/not-granted.mp4' },
      { kind: 'single-media', label: 'x' },
    );
    expect(outcome).toBe('failed');
  });
});

describe('cue sequences and the rotation', () => {
  const card = (id: string): Cue => ({
    type: 'player-card',
    playerId: id,
    target: 'program',
    holdMs: 1000,
    number: id,
    name: `Player ${id}`,
    position: '',
    stats: [],
  });
  const count = (name: string) =>
    mocks.emitTo.mock.calls.filter(([, event]) => event === name).length;

  it('does not resume the rotation between cues, only after the sequence', async () => {
    const controller = new OutputController(handlers(), bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller, mediaSet())).resolves.toBe(true);
    const shown = backgroundRequest();
    send(EVENT_RESULT, { token: shown.token, ok: true, sessionToken: shown.sessionToken });
    const before = count(EVENT_BACKGROUND);
    const pending = controller.playCues([card('1'), card('2')], {
      kind: 'ordered-group',
      label: 'Starting lineup',
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(count(EVENT_BACKGROUND)).toBe(before);
    await vi.advanceTimersByTimeAsync(1000);
    await pending;
    expect(count(EVENT_BACKGROUND)).toBe(before + 1);
  });

  it('a late background result never cancels a cue hold or advances under a cue', async () => {
    const state = handlers();
    const controller = new OutputController(state, bus, mediaUrl);
    await controller.init();
    await expect(beginReady(controller, mediaSet())).resolves.toBe(true);
    const background = backgroundRequest();
    const pending = controller.playCue(card('1'), { kind: 'single-player', label: '#1' });
    await vi.advanceTimersByTimeAsync(0);
    send(EVENT_RESULT, {
      token: background.token,
      ok: true,
      sessionToken: background.sessionToken,
    });
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toBe('played');
  });
});
