// @vitest-environment jsdom
/**
 * The audience renderer never tears down what is on screen before its
 * replacement can be shown: a video is loaded out of sight and takes over only
 * once it is playing, so loops, rotation changes and lineup videos have no
 * black frame between them.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EVENT_BACKGROUND,
  EVENT_CLEAR,
  EVENT_CUE,
  EVENT_CUE_END,
  EVENT_PLAYBACK,
  EVENT_RESULT,
  EVENT_SCREEN,
  type BackgroundMediaMessage,
  type CueMessage,
} from '../src/app/events.js';
import type { EventBus } from '../src/app/native.js';
import type { Cue } from '../src/core/domain.js';
import { screenFromTemplate } from '../src/core/screens.js';

const handlers = new Map<string, (payload: unknown) => void>();
const emitted: { name: string; payload: unknown }[] = [];
const bus: EventBus = {
  emit: async (name, payload) => {
    emitted.push({ name, payload });
  },
  listen: async (name, handler) => {
    handlers.set(name, handler as (payload: unknown) => void);
    return () => handlers.delete(name);
  },
};

vi.mock('../src/app/hosts/detect.js', () => ({ hostBus: async () => bus }));

const decodes = new Map<string, { resolve(): void; reject(): void }>();
const paused = new WeakSet<HTMLMediaElement>();
const LEFT = 'panel-left';
const RIGHT = 'panel-right';
let session = 0;
let backgroundToken = 0;
let cueToken = 1_000_000;

async function flush(): Promise<void> {
  for (let index = 0; index < 12; index += 1) await Promise.resolve();
}

function send(name: string, payload: unknown): void {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`No listener for ${name}`);
  handler(payload);
}

function panel(id: string): HTMLElement {
  return document.querySelector(`[data-panel-id="${id}"]`) as HTMLElement;
}

function videos(id: string): HTMLVideoElement[] {
  return [...panel(id).querySelectorAll('video')];
}

function shown(id: string): HTMLVideoElement[] {
  return videos(id).filter((video) => video.classList.contains('visible'));
}

/**
 * The video the audience sees: the topmost visible one. A replaced video stays
 * visible underneath for a moment, which is what keeps the hand-over gapless;
 * a panel with no visible video at all is a black flash.
 */
function onScreen(id: string): HTMLVideoElement {
  const list = shown(id);
  expect(list.length).toBeGreaterThan(0);
  return list.at(-1)!;
}

function playbackEvents(): { token: number; event: string; ok: boolean }[] {
  return emitted
    .filter((entry) => entry.name === EVENT_PLAYBACK)
    .map((entry) => entry.payload as { token: number; event: string; ok: boolean });
}

function results(): { token: number; ok: boolean; panelId?: string }[] {
  return emitted
    .filter((entry) => entry.name === EVENT_RESULT)
    .map((entry) => entry.payload as { token: number; ok: boolean; panelId?: string });
}

async function background(
  panelId: string,
  type: 'image' | 'video',
  src: string,
  extra: Partial<BackgroundMediaMessage> = {},
): Promise<number> {
  const token = ++backgroundToken;
  send(EVENT_BACKGROUND, {
    token,
    sessionToken: session,
    panelId,
    src,
    type,
    sizing: 'fit',
    transition: 'none',
    fadeMs: 0,
    ...extra,
  } satisfies BackgroundMediaMessage);
  // Requests for a panel run through its queue.
  await flush();
  return token;
}

function videoCue(src: string, panelId: string | null = LEFT): number {
  const token = ++cueToken;
  const cue: Cue = { type: 'video', target: panelId ? 'program' : 'full-board', path: src };
  send(EVENT_CUE, {
    cue,
    token,
    sessionToken: session,
    src,
    ...(panelId ? { panelId } : {}),
  } satisfies CueMessage);
  return token;
}

function find(id: string, src: string): HTMLVideoElement {
  // The newest one: a replaced video with the same file lingers under it briefly.
  const video = videos(id)
    .filter((candidate) => candidate.getAttribute('src') === src)
    .at(-1);
  if (!video) throw new Error(`No video ${src} in ${id}`);
  return video;
}

/** The video has data and starts playing, the way a real one does. */
async function canPlay(video: HTMLVideoElement): Promise<void> {
  video.dispatchEvent(new Event('canplay'));
  await flush();
}

async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(500);
}

beforeAll(async () => {
  document.body.innerHTML = `
    <div id="layout-root"></div>
    <div id="full-cue" hidden></div>
    <div id="edit-preview" hidden></div>`;
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value(this: HTMLImageElement) {
      const src = this.getAttribute('src') ?? '';
      return new Promise<void>((resolve, reject) => decodes.set(src, { resolve, reject }));
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'play', {
    configurable: true,
    value(this: HTMLMediaElement) {
      paused.delete(this);
      return Promise.resolve();
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
    configurable: true,
    value(this: HTMLMediaElement) {
      paused.add(this);
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'load', {
    configurable: true,
    value: () => undefined,
  });
  await import('../src/present.js');
  await flush();
});

beforeEach(async () => {
  vi.useFakeTimers();
  session += 1;
  emitted.length = 0;
  decodes.clear();
  // A new run starts with the output cleared, as the controller's stop() does.
  send(EVENT_CLEAR, { sessionToken: session });
  send(EVENT_SCREEN, {
    sessionToken: session,
    screen: screenFromTemplate('half-left-right', 'Both', 'both', [
      { kind: 'media' },
      { kind: 'media2' },
    ]),
  });
  await flush();
});

afterEach(async () => {
  // Let the hand-over grace timers finish so no replaced video outlives its test.
  await vi.runOnlyPendingTimersAsync();
  vi.useRealTimers();
});

/** Put a first video on screen in a panel and return it. */
async function startVideo(panelId: string, src: string): Promise<HTMLVideoElement> {
  await background(panelId, 'video', src);
  const video = find(panelId, src);
  await canPlay(video);
  return video;
}

describe('video to video in a panel', () => {
  it('keeps the old video on screen until the next one is playing', async () => {
    const first = await startVideo(LEFT, 'a.mp4');
    expect(onScreen(LEFT)).toBe(first);

    await background(LEFT, 'video', 'b.mp4');
    const second = find(LEFT, 'b.mp4');
    // Loading: the picture is still the first video, the second is out of sight.
    expect(onScreen(LEFT)).toBe(first);
    expect(second.classList.contains('visible')).toBe(false);
    expect(paused.has(first)).toBe(false);

    await canPlay(second);
    expect(onScreen(LEFT)).toBe(second);
    // The old video is stopped at once but stays underneath for a moment.
    expect(paused.has(first)).toBe(true);
    expect(videos(LEFT)).toContain(first);
    await settle();
    expect(videos(LEFT)).toEqual([second]);
  });

  it('answers the controller only once the new video has taken over', async () => {
    await startVideo(LEFT, 'a.mp4');
    const token = await background(LEFT, 'video', 'b.mp4');
    expect(results().some((result) => result.token === token)).toBe(false);
    await canPlay(find(LEFT, 'b.mp4'));
    expect(results()).toContainEqual(expect.objectContaining({ token, ok: true, panelId: LEFT }));
    expect(playbackEvents()).toContainEqual({
      token,
      event: 'started',
      ok: true,
      panelId: LEFT,
      sessionToken: session,
    });
  });

  it('leaves the old video untouched when the new one fails', async () => {
    const first = await startVideo(LEFT, 'a.mp4');
    const token = await background(LEFT, 'video', 'bad.mp4');
    find(LEFT, 'bad.mp4').dispatchEvent(new Event('error'));
    await flush();
    expect(onScreen(LEFT)).toBe(first);
    expect(paused.has(first)).toBe(false);
    expect(videos(LEFT)).toEqual([first]);
    expect(results()).toContainEqual(expect.objectContaining({ token, ok: false }));
  });

  it('leaves the old video untouched when the new one never loads', async () => {
    const first = await startVideo(LEFT, 'a.mp4');
    const token = await background(LEFT, 'video', 'stuck.mp4');
    await vi.advanceTimersByTimeAsync(8000);
    expect(onScreen(LEFT)).toBe(first);
    expect(videos(LEFT)).toEqual([first]);
    expect(results()).toContainEqual(expect.objectContaining({ token, ok: false }));
  });

  it('drops a video that was superseded while it loaded', async () => {
    const first = await startVideo(LEFT, 'a.mp4');
    await background(LEFT, 'video', 'b.mp4');
    const second = find(LEFT, 'b.mp4');
    await background(LEFT, 'video', 'c.mp4');
    expect(videos(LEFT)).not.toContain(second);
    // A late canplay from the dropped element changes nothing.
    await canPlay(second);
    expect(onScreen(LEFT)).toBe(first);
    await canPlay(find(LEFT, 'c.mp4'));
    expect(onScreen(LEFT).getAttribute('src')).toBe('c.mp4');
  });

  it('plays a single-item rotation in a loop without replacing the element', async () => {
    await background(LEFT, 'video', 'only.mp4', { loop: true });
    const video = find(LEFT, 'only.mp4');
    expect(video.loop).toBe(true);
    await canPlay(video);
    expect(onScreen(LEFT)).toBe(video);
    // Looping never fires ended; the element simply keeps playing.
    expect(playbackEvents().some((entry) => entry.event === 'ended')).toBe(false);
  });

  it('does not loop a video the rotation moves on from', async () => {
    await background(LEFT, 'video', 'a.mp4');
    expect(find(LEFT, 'a.mp4').loop).toBe(false);
  });

  it('reports an ended video once, and only for the video on screen', async () => {
    const first = await startVideo(LEFT, 'a.mp4');
    const token = await background(LEFT, 'video', 'b.mp4');
    const second = find(LEFT, 'b.mp4');
    await canPlay(second);
    // The replaced video can no longer end the request.
    first.dispatchEvent(new Event('ended'));
    expect(playbackEvents().filter((entry) => entry.event === 'ended')).toEqual([]);
    second.dispatchEvent(new Event('ended'));
    second.dispatchEvent(new Event('ended'));
    expect(playbackEvents().filter((entry) => entry.event === 'ended')).toEqual([
      expect.objectContaining({ token }),
    ]);
    // The last frame stays up for the next replacement.
    expect(onScreen(LEFT)).toBe(second);
  });
});

describe('images and videos in a panel', () => {
  it('keeps the image on screen until the first video is playing', async () => {
    await background(LEFT, 'image', 'a.png');
    decodes.get('a.png')!.resolve();
    await flush();
    const imageLayer = panel(LEFT).querySelector('img.visible');
    expect(imageLayer?.getAttribute('src')).toBe('a.png');

    await background(LEFT, 'video', 'b.mp4');
    expect(panel(LEFT).querySelector('img.visible')).toBe(imageLayer);
    await canPlay(find(LEFT, 'b.mp4'));
    await settle();
    expect(panel(LEFT).querySelector('img.visible')).toBeNull();
    expect(onScreen(LEFT).getAttribute('src')).toBe('b.mp4');
  });

  it('keeps the video on screen until the next image has decoded', async () => {
    const video = await startVideo(LEFT, 'a.mp4');
    await background(LEFT, 'image', 'b.png');
    expect(onScreen(LEFT)).toBe(video);
    expect(panel(LEFT).querySelector('img.visible')).toBeNull();
    decodes.get('b.png')!.resolve();
    await flush();
    expect(videos(LEFT)).toEqual([]);
    expect(panel(LEFT).querySelector('img.visible')?.getAttribute('src')).toBe('b.png');
  });

  it('keeps the video when the next image fails to decode', async () => {
    const video = await startVideo(LEFT, 'a.mp4');
    const token = await background(LEFT, 'image', 'bad.png');
    decodes.get('bad.png')!.reject();
    await flush();
    expect(onScreen(LEFT)).toBe(video);
    expect(results()).toContainEqual(expect.objectContaining({ token, ok: false }));
  });

  it('drops a video that loads after a newer image request', async () => {
    const first = await startVideo(LEFT, 'a.mp4');
    await background(LEFT, 'video', 'b.mp4');
    const second = find(LEFT, 'b.mp4');
    await background(LEFT, 'image', 'c.png');
    expect(videos(LEFT)).not.toContain(second);
    await canPlay(second);
    expect(onScreen(LEFT)).toBe(first);
    decodes.get('c.png')!.resolve();
    await flush();
    expect(videos(LEFT)).toEqual([]);
  });
});

describe('Media 1 and Media 2 panels', () => {
  it('hands over each panel independently', async () => {
    const left = await startVideo(LEFT, 'a1.mp4');
    const right = await startVideo(RIGHT, 'b1.mp4');
    await background(LEFT, 'video', 'a2.mp4');
    await background(RIGHT, 'video', 'b2.mp4');
    // Media 2 finishes loading first; Media 1 is still on its old video.
    await canPlay(find(RIGHT, 'b2.mp4'));
    expect(onScreen(LEFT)).toBe(left);
    expect(onScreen(RIGHT).getAttribute('src')).toBe('b2.mp4');
    expect(paused.has(right)).toBe(true);
    expect(paused.has(left)).toBe(false);
    await canPlay(find(LEFT, 'a2.mp4'));
    expect(onScreen(LEFT).getAttribute('src')).toBe('a2.mp4');
  });

  it('keeps Media 2 silent and Media 1 audible by the controller flag', async () => {
    await background(LEFT, 'video', 'a.mp4', { muted: false });
    await background(RIGHT, 'video', 'b.mp4', { muted: true });
    expect(find(LEFT, 'a.mp4').muted).toBe(false);
    expect(find(RIGHT, 'b.mp4').muted).toBe(true);
  });

  it('ignores a request from an older session', async () => {
    await background(LEFT, 'video', 'old.mp4', { sessionToken: session - 1 });
    expect(videos(LEFT)).toEqual([]);
  });

  it('abandons a loading video when the output is cleared', async () => {
    const video = await startVideo(LEFT, 'a.mp4');
    await background(LEFT, 'video', 'b.mp4');
    const second = find(LEFT, 'b.mp4');
    send(EVENT_CLEAR, { sessionToken: session });
    await canPlay(second);
    expect(videos(LEFT)).toEqual([]);
    expect(video.isConnected).toBe(false);
  });
});

describe('lineup cues', () => {
  it('replaces one cue video with the next without ever blanking the panel', async () => {
    const rotation = await startVideo(LEFT, 'rotation.mp4');
    const firstToken = videoCue('intro-1.mp4');
    const first = find(LEFT, 'intro-1.mp4');
    // The rotation keeps showing while the first intro loads.
    expect(onScreen(LEFT)).toBe(rotation);
    await canPlay(first);
    expect(onScreen(LEFT)).toBe(first);
    first.dispatchEvent(new Event('ended'));
    expect(playbackEvents()).toContainEqual(expect.objectContaining({ token: firstToken }));

    // Auto-advance: no end message arrives between the two cues.
    videoCue('intro-2.mp4');
    const second = find(LEFT, 'intro-2.mp4');
    expect(onScreen(LEFT)).toBe(first);
    expect(paused.has(first)).toBe(false);
    await canPlay(second);
    expect(onScreen(LEFT)).toBe(second);
    await settle();
    expect(videos(LEFT)).toEqual([second]);
  });

  it('keeps the ended cue video up while the next cue loads, even if it is superseded', async () => {
    await startVideo(LEFT, 'rotation.mp4');
    videoCue('intro-1.mp4');
    const first = find(LEFT, 'intro-1.mp4');
    await canPlay(first);
    videoCue('intro-2.mp4');
    const second = find(LEFT, 'intro-2.mp4');
    videoCue('intro-3.mp4');
    expect(videos(LEFT)).not.toContain(second);
    await canPlay(second);
    expect(onScreen(LEFT)).toBe(first);
    await canPlay(find(LEFT, 'intro-3.mp4'));
    expect(onScreen(LEFT).getAttribute('src')).toBe('intro-3.mp4');
  });

  it('does not let a cue that has been ended take the panel after it', async () => {
    const rotation = await startVideo(LEFT, 'rotation.mp4');
    const token = videoCue('intro-1.mp4');
    const intro = find(LEFT, 'intro-1.mp4');
    send(EVENT_CUE_END, { sessionToken: session, cueToken: token });
    await canPlay(intro);
    expect(onScreen(LEFT)).toBe(rotation);
    expect(videos(LEFT)).toEqual([rotation]);
  });

  it('replaces a cue card with a cue video only when the video is ready', async () => {
    const cardToken = ++cueToken;
    const card: Cue = {
      type: 'player-card',
      playerId: 'p1',
      target: 'program',
      holdMs: 1000,
      number: '1',
      name: 'One',
      position: '',
      stats: [],
    };
    send(EVENT_CUE, { cue: card, token: cardToken, sessionToken: session, panelId: LEFT });
    expect(panel(LEFT).querySelector('.player-card')).not.toBeNull();
    videoCue('intro.mp4');
    const intro = find(LEFT, 'intro.mp4');
    expect(panel(LEFT).querySelector('.player-card')).not.toBeNull();
    await canPlay(intro);
    expect(panel(LEFT).querySelector('.player-card')).toBeNull();
    expect(onScreen(LEFT)).toBe(intro);
  });

  it('shows a card at once over a cue video', async () => {
    await startVideo(LEFT, 'rotation.mp4');
    videoCue('intro.mp4');
    const intro = find(LEFT, 'intro.mp4');
    await canPlay(intro);
    const card: Cue = {
      type: 'player-card',
      playerId: 'p2',
      target: 'program',
      holdMs: 1000,
      number: '2',
      name: 'Two',
      position: '',
      stats: [],
    };
    send(EVENT_CUE, { cue: card, token: ++cueToken, sessionToken: session, panelId: LEFT });
    expect(panel(LEFT).querySelector('.player-card')).not.toBeNull();
    expect(shown(LEFT)).not.toContain(intro);
    await settle();
    expect(videos(LEFT)).toEqual([]);
  });

  it('lets the rotation replace the last cue video once the sequence has ended', async () => {
    await startVideo(LEFT, 'rotation.mp4');
    const token = videoCue('intro.mp4');
    const intro = find(LEFT, 'intro.mp4');
    await canPlay(intro);
    send(EVENT_CUE_END, { sessionToken: session, cueToken: token });
    // The last frame stays until the rotation's next item has a frame.
    expect(onScreen(LEFT)).toBe(intro);
    await background(LEFT, 'video', 'rotation.mp4');
    expect(onScreen(LEFT)).toBe(intro);
    await canPlay(find(LEFT, 'rotation.mp4'));
    expect(onScreen(LEFT).getAttribute('src')).toBe('rotation.mp4');
  });

  it('ignores a rotation request that arrives while a cue video owns the panel', async () => {
    await startVideo(LEFT, 'rotation.mp4');
    videoCue('intro.mp4');
    const intro = find(LEFT, 'intro.mp4');
    await canPlay(intro);
    await background(LEFT, 'video', 'late.mp4');
    expect(videos(LEFT).some((video) => video.getAttribute('src') === 'late.mp4')).toBe(false);
    await background(LEFT, 'image', 'late.png');
    decodes.get('late.png')?.resolve();
    await flush();
    expect(onScreen(LEFT)).toBe(intro);
  });

  it('plays a full-screen cue video over the layout only when it is ready', async () => {
    const full = document.getElementById('full-cue')!;
    await startVideo(LEFT, 'rotation.mp4');
    videoCue('opener.mp4', null);
    const opener = full.querySelector('video')!;
    // Nothing covers the layout while the opener loads.
    expect(full.hidden).toBe(true);
    await canPlay(opener);
    expect(full.hidden).toBe(false);
    expect(opener.classList.contains('visible')).toBe(true);

    videoCue('intro.mp4', null);
    const intro = [...full.querySelectorAll('video')].find(
      (video) => video.getAttribute('src') === 'intro.mp4',
    )!;
    expect(full.hidden).toBe(false);
    expect(opener.classList.contains('visible')).toBe(true);
    await canPlay(intro);
    expect(intro.classList.contains('visible')).toBe(true);
    await settle();
    expect([...full.querySelectorAll('video')]).toEqual([intro]);
  });
});
