// @vitest-environment jsdom
/**
 * The audience renderer tracks the newest background request per panel, so
 * Media 1 and Media 2 decoding at the same time never make each other stale.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  EVENT_BACKGROUND,
  EVENT_CLEAR,
  EVENT_RESULT,
  EVENT_SCREEN,
  type BackgroundMediaMessage,
} from '../src/app/events.js';
import type { EventBus } from '../src/app/native.js';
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

/** Each decode waits until the test resolves it (or rejects it) by its src. */
const decodes = new Map<string, { resolve(): void; reject(): void }>();

async function flush(): Promise<void> {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
}

function send(name: string, payload: unknown): void {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`No listener for ${name}`);
  handler(payload);
}

function results(): { token: number; ok: boolean; panelId?: string }[] {
  return emitted
    .filter((entry) => entry.name === EVENT_RESULT)
    .map((entry) => entry.payload as { token: number; ok: boolean; panelId?: string });
}

function image(panelId: string, token: number, src: string, sessionToken = 1) {
  const request: BackgroundMediaMessage = {
    token,
    sessionToken,
    panelId,
    src,
    type: 'image',
    sizing: 'fit',
    transition: 'none',
    fadeMs: 0,
  };
  send(EVENT_BACKGROUND, request);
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
  await import('../src/present.js');
  await flush();
  send(EVENT_SCREEN, {
    sessionToken: 1,
    screen: screenFromTemplate('half-left-right', 'Both', 'both', [
      { kind: 'media' },
      { kind: 'media2' },
    ]),
  });
});

describe('per-panel request tokens', () => {
  it('keeps a Media 1 image decoding while a Media 2 request arrives', async () => {
    image('panel-left', 1, 'a1.png');
    await flush();
    image('panel-right', 500_000_001, 'b1.png');
    await flush();
    // Media 1 finishes after Media 2's newer, higher token arrived.
    decodes.get('b1.png')!.resolve();
    await flush();
    decodes.get('a1.png')!.resolve();
    await flush();
    expect(results()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ token: 500_000_001, ok: true, panelId: 'panel-right' }),
        expect.objectContaining({ token: 1, ok: true, panelId: 'panel-left' }),
      ]),
    );
    const left = document.querySelector('[data-panel-id="panel-left"] img.visible');
    const right = document.querySelector('[data-panel-id="panel-right"] img.visible');
    expect(left?.getAttribute('src')).toBe('a1.png');
    expect(right?.getAttribute('src')).toBe('b1.png');
  });

  it('still drops an older request for the same panel', async () => {
    const before = results().length;
    image('panel-left', 3, 'a3.png');
    image('panel-left', 2, 'a2.png');
    await flush();
    decodes.get('a3.png')!.resolve();
    await flush();
    // a2 is older than a3 in the same panel: it is never shown or answered.
    expect(decodes.has('a2.png')).toBe(false);
    expect(
      results()
        .slice(before)
        .map((result) => result.token),
    ).toEqual([3]);
    const left = document.querySelector('[data-panel-id="panel-left"] img.visible');
    expect(left?.getAttribute('src')).toBe('a3.png');
  });

  it('makes in-flight requests of every panel stale on clear', async () => {
    const before = results().length;
    image('panel-left', 4, 'a4.png');
    image('panel-right', 500_000_002, 'b2.png');
    await flush();
    send(EVENT_CLEAR, { sessionToken: 1 });
    decodes.get('a4.png')!.resolve();
    decodes.get('b2.png')!.resolve();
    await flush();
    expect(results().slice(before)).toEqual([]);
  });

  it('starts fresh token tracking for a new session', async () => {
    send(EVENT_CLEAR, { sessionToken: 2 });
    const before = results().length;
    image('panel-right', 500_000_001, 'b-new.png', 2);
    await flush();
    decodes.get('b-new.png')!.resolve();
    await flush();
    expect(results().slice(before)).toEqual([
      expect.objectContaining({ token: 500_000_001, ok: true }),
    ]);
  });
});
