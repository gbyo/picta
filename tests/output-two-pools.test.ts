import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultMediaSet } from '../src/core/media.js';
import { FULL_LAYOUT } from '../src/core/layouts.js';
import { screenFromTemplate } from '../src/core/screens.js';
import type { MediaSet, Screen } from '../src/core/domain.js';
import {
  EVENT_BACKGROUND,
  EVENT_PLAYBACK,
  EVENT_READY,
  EVENT_READY_REQUEST,
  EVENT_RESULT,
  EVENT_SCREEN,
  EVENT_SCREEN_READY,
} from '../src/app/events.js';
import type { EventBus } from '../src/app/native.js';
import {
  MEDIA2_TOKEN_BASE,
  OutputController,
  type OutputHandlers,
} from '../src/app/output-controller.js';

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: never }) => void>(),
  emitTo: vi.fn<(target: string, event: string, payload?: unknown) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  listen: vi.fn((name: string, callback: (event: { payload: never }) => void) => {
    mocks.listeners.set(name, callback);
    return () => mocks.listeners.delete(name);
  }),
}));
const bus: EventBus = {
  emit: (name, payload) => mocks.emitTo('presentation', name, payload),
  listen: async <T>(name: string, handler: (payload: T) => void) =>
    mocks.listen(name, (event) => handler(event.payload as T)),
};
const mediaUrl = (path: string) => `asset://${path}`;

function send(name: string, payload: unknown): void {
  mocks.listeners.get(name)?.({ payload: payload as never });
}

function lastPayload(eventName: string): Record<string, unknown> {
  const call = mocks.emitTo.mock.calls.filter((call) => call[1] === eventName).at(-1);
  if (!call) throw new Error(`No ${eventName} event`);
  return call[2] as Record<string, unknown>;
}

/** Background requests sent to one panel, oldest first. */
function requestsFor(panelId: string): Record<string, unknown>[] {
  return mocks.emitTo.mock.calls
    .filter((call) => call[1] === EVENT_BACKGROUND)
    .map((call) => call[2] as Record<string, unknown>)
    .filter((payload) => payload['panelId'] === panelId);
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

function images(name: string, ids: string[], seconds: number): MediaSet {
  const set = defaultMediaSet(name);
  set.imageDurationSeconds = seconds;
  set.items = ids.map((id) => ({ id, type: 'image' as const, path: `/${id}.png` }));
  return set;
}

const BOTH: Screen = screenFromTemplate('half-left-right', 'Media 1 + Media 2', 'media-1-2', [
  { kind: 'media' },
  { kind: 'media2' },
]);

beforeEach(() => {
  vi.useFakeTimers();
  mocks.listeners.clear();
  mocks.emitTo.mockReset();
  mocks.emitTo.mockResolvedValue(undefined);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: globalThis });
});

interface Recorded {
  positions: (string | undefined)[];
  positions2: (string | undefined)[];
  warnings: string[];
  stopped: string[];
}

function makeController(recorded: Recorded, extra: Partial<OutputHandlers> = {}) {
  return new OutputController(
    {
      onPosition: (_position, _total, item) => recorded.positions.push(item?.id),
      onMedia2Position: (_position, _total, item) => recorded.positions2.push(item?.id),
      onStopped: (reason) => recorded.stopped.push(reason),
      onCueState: () => undefined,
      onWarning: (message) => recorded.warnings.push(message),
      ...extra,
    },
    bus,
    mediaUrl,
  );
}

/**
 * Go Live on `screen` with Media 1 (10 s images) and Media 2 (4 s images).
 * Media 1's first result answers the initial-media wait; Media 2's does not.
 */
async function startBoth(
  options: { screen?: Screen; media1?: MediaSet; media2?: MediaSet; answerMedia2?: boolean } = {},
) {
  const recorded: Recorded = { positions: [], positions2: [], warnings: [], stopped: [] };
  const controller = makeController(recorded);
  await controller.init();
  const screen = options.screen ?? BOTH;
  const pending = controller.begin(options.media1 ?? images('A', ['a1', 'a2', 'a3'], 10), {
    intervalSeconds: 10,
    transition: 'none',
    imageSizing: 'fit',
    layout: FULL_LAYOUT,
    screen,
    media2: options.media2 ?? images('B', ['b1', 'b2', 'b3'], 4),
  });
  send(EVENT_READY, lastPayload(EVENT_READY_REQUEST));
  await flushPromises();
  const sessionToken = lastPayload(EVENT_SCREEN)['sessionToken'] as number;
  send(EVENT_SCREEN_READY, { sessionToken, panelIds: screen.panels.map((panel) => panel.id) });
  await flushPromises();
  return { controller, recorded, pending, sessionToken };
}

function answer(request: Record<string, unknown>, sessionToken: number, ok = true): void {
  send(EVENT_RESULT, {
    token: request['token'],
    ok,
    sessionToken,
    panelId: request['panelId'],
  });
}

describe('two independent media rotations', () => {
  it('starts both pools, waits only on Media 1, and keeps their tokens apart', async () => {
    const { pending, sessionToken, recorded } = await startBoth();
    const first1 = requestsFor('panel-left')[0]!;
    const first2 = requestsFor('panel-right')[0]!;
    expect(first1).toMatchObject({ src: 'asset:///a1.png', muted: false });
    expect(first2).toMatchObject({ src: 'asset:///b1.png', muted: true });
    expect(first2['token'] as number).toBeGreaterThan(MEDIA2_TOKEN_BASE);
    expect(first1['token'] as number).toBeLessThan(1_000_000);
    // Media 1 alone completes Go Live.
    answer(first1, sessionToken);
    await expect(pending).resolves.toBe(true);
    answer(first2, sessionToken);
    expect(recorded.positions).toEqual(['a1']);
    expect(recorded.positions2).toEqual(['b1']);
  });

  it('waits on Media 2 when the Layout has only a Media 2 panel', async () => {
    const screen = screenFromTemplate('half-left-right', 'Score + B', 'score-b', [
      { kind: 'score' },
      { kind: 'media2' },
    ]);
    const { pending, sessionToken, recorded } = await startBoth({ screen });
    expect(requestsFor('panel-left')).toHaveLength(0);
    answer(requestsFor('panel-right')[0]!, sessionToken);
    await expect(pending).resolves.toBe(true);
    expect(recorded.positions).toEqual([undefined]);
    expect(recorded.positions2).toEqual(['b1']);
  });

  it('advances each pool on its own timer; a Media 2 result never blocks Media 1', async () => {
    const { pending, sessionToken, recorded } = await startBoth();
    const first2 = requestsFor('panel-right')[0]!;
    // Media 2 answers first, while Media 1 is still decoding.
    answer(first2, sessionToken);
    answer(requestsFor('panel-left')[0]!, sessionToken);
    await expect(pending).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(4001);
    expect(requestsFor('panel-right').map((request) => request['src'])).toEqual([
      'asset:///b1.png',
      'asset:///b2.png',
    ]);
    expect(requestsFor('panel-left')).toHaveLength(1);
    answer(requestsFor('panel-right')[1]!, sessionToken);
    await vi.advanceTimersByTimeAsync(6000);
    expect(requestsFor('panel-left').map((request) => request['src'])).toEqual([
      'asset:///a1.png',
      'asset:///a2.png',
    ]);
    expect(recorded.positions2).toEqual(['b1', 'b2']);
  });

  it('steps and jumps Media 2 without touching Media 1', async () => {
    const { controller, pending, sessionToken } = await startBoth();
    answer(requestsFor('panel-left')[0]!, sessionToken);
    answer(requestsFor('panel-right')[0]!, sessionToken);
    await pending;
    const step = (action: () => void) => {
      action();
      answer(requestsFor('panel-right').at(-1)!, sessionToken);
    };
    step(() => controller.next(2));
    step(() => controller.jumpTo('b3', 2));
    step(() => controller.previous(2));
    expect(requestsFor('panel-right').map((request) => request['src'])).toEqual([
      'asset:///b1.png',
      'asset:///b2.png',
      'asset:///b3.png',
      'asset:///b2.png',
    ]);
    expect(requestsFor('panel-left')).toHaveLength(1);
    controller.next();
    expect(requestsFor('panel-left').at(-1)).toMatchObject({ src: 'asset:///a2.png' });
  });

  it('a cue in the Media 1 panel holds Media 1 only', async () => {
    const { controller, pending, sessionToken } = await startBoth();
    answer(requestsFor('panel-left')[0]!, sessionToken);
    answer(requestsFor('panel-right')[0]!, sessionToken);
    await pending;
    const card = {
      type: 'player-card' as const,
      playerId: 'p1',
      target: 'program' as const,
      holdMs: 9000,
      number: '7',
      name: 'Avery',
      position: 'OH',
      stats: [],
    };
    const played = controller.playCue(card, { kind: 'single-player', label: '#7 Avery' });
    await flushPromises();
    // Media 2 keeps rotating under the cue.
    await vi.advanceTimersByTimeAsync(4001);
    expect(requestsFor('panel-right')).toHaveLength(2);
    answer(requestsFor('panel-right')[1]!, sessionToken);
    // Media 1's 10 s timer is held while the card is up.
    expect(requestsFor('panel-left')).toHaveLength(1);
    // A late Media 2 video ending is not mistaken for the cue ending.
    send(EVENT_PLAYBACK, {
      token: requestsFor('panel-right')[1]!['token'],
      event: 'ended',
      ok: true,
      sessionToken,
      panelId: 'panel-right',
    });
    expect(controller.cueActive).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(played).resolves.toBe('played');
    // Media 1 replays its current item once the cue sequence ends.
    expect(requestsFor('panel-left').map((request) => request['src'])).toEqual([
      'asset:///a1.png',
      'asset:///a1.png',
    ]);
  });

  it('a full-board cue holds both pools and replays both afterwards', async () => {
    const { controller, pending, sessionToken } = await startBoth();
    answer(requestsFor('panel-left')[0]!, sessionToken);
    answer(requestsFor('panel-right')[0]!, sessionToken);
    await pending;
    const played = controller.playCue(
      { type: 'image', target: 'full-board', path: '/logo.png', holdMs: 6000 },
      { kind: 'single-media', label: 'Logo' },
    );
    await flushPromises();
    await vi.advanceTimersByTimeAsync(5000);
    expect(requestsFor('panel-right')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(played).resolves.toBe('played');
    expect(requestsFor('panel-left').at(-1)).toMatchObject({ src: 'asset:///a1.png' });
    expect(requestsFor('panel-right').map((request) => request['src'])).toEqual([
      'asset:///b1.png',
      'asset:///b1.png',
    ]);
  });

  it('stops only Media 2 when it runs out of playable items', async () => {
    const { controller, pending, sessionToken, recorded } = await startBoth({
      media2: images('B', ['b1'], 4),
    });
    answer(requestsFor('panel-left')[0]!, sessionToken);
    await pending;
    answer(requestsFor('panel-right')[0]!, sessionToken, false);
    expect(controller.active).toBe(true);
    expect(recorded.stopped).toEqual([]);
    expect(recorded.warnings.at(-1)).toMatch(/Media 2 has no playable items left/);
    expect(recorded.positions2.at(-1)).toBeUndefined();
    // Media 1 is unaffected.
    await vi.advanceTimersByTimeAsync(10001);
    expect(requestsFor('panel-left')).toHaveLength(2);
    controller.next(2);
    expect(requestsFor('panel-right')).toHaveLength(1);
  });

  it('still stops output when Media 1 runs out', async () => {
    const { pending, sessionToken, recorded } = await startBoth({
      media1: images('A', ['a1'], 10),
    });
    answer(requestsFor('panel-right')[0]!, sessionToken);
    answer(requestsFor('panel-left')[0]!, sessionToken, false);
    await expect(pending).resolves.toBe(false);
    expect(recorded.stopped).toContain('exhausted');
  });

  it('pauses and resumes only the pool whose panel a Layout switch changes', async () => {
    const { controller, pending, sessionToken } = await startBoth();
    answer(requestsFor('panel-left')[0]!, sessionToken);
    answer(requestsFor('panel-right')[0]!, sessionToken);
    await pending;
    controller.applyScreen(screenFromTemplate('half-left-right', 'Media + Score', 'media-score'));
    await flushPromises();
    // Media 1 kept its panel: nothing re-sent. Media 2 has no panel: paused.
    expect(requestsFor('panel-left')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(20000);
    expect(requestsFor('panel-right')).toHaveLength(1);
    controller.applyScreen(BOTH);
    await flushPromises();
    expect(requestsFor('panel-right').at(-1)).toMatchObject({ src: 'asset:///b1.png' });
  });
});
