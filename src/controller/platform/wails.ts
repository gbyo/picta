/**
 * The Wails desktop host: the controller's window control and native events.
 * File access, displays, the presentation window and media all go through
 * the shared `NativeBridge` in `@app/hosts/wails.js`.
 */

import { Window } from '@wailsio/runtime';
import {
  EVENT_CLOSE_REQUESTED,
  EVENT_FILES_DROPPED,
  EVENT_KEY,
  EVENT_MENU,
  EVENT_PRESENTATION_LOST,
} from '@app/events.js';
import { createWailsBus, createWailsNative } from '@app/hosts/wails.js';
import { createNativePlatform } from './native.js';
import type { FileDragEvent, Platform } from './types.js';

/** Wails reports logical pixels; Picta's display list is physical. */
const ratio = () => (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

/**
 * The webview sees an OS file drag as ordinary DOM drag events (no paths
 * until the drop); the drop itself arrives from Go with the real paths.
 */
function watchFileDrags(handler: (event: FileDragEvent) => void): () => void {
  let depth = 0;
  const enter = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    depth += 1;
    if (depth === 1) handler({ type: 'enter', paths: [] });
  };
  const over = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    handler({ type: 'over' });
  };
  const leave = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) handler({ type: 'leave' });
  };
  const drop = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth = 0;
  };
  document.addEventListener('dragenter', enter);
  document.addEventListener('dragover', over);
  document.addEventListener('dragleave', leave);
  document.addEventListener('drop', drop);
  return () => {
    document.removeEventListener('dragenter', enter);
    document.removeEventListener('dragover', over);
    document.removeEventListener('dragleave', leave);
    document.removeEventListener('drop', drop);
  };
}

export function createWailsPlatform(): Platform {
  const bridge = createWailsNative();
  const bus = createWailsBus();
  return createNativePlatform(bridge, bus, {
    subscribeAssetUrls: (listener) => bridge.subscribeMediaUrls(listener),
    window: {
      setTitle: (title) => Window.SetTitle(title),
      reveal: async () => {
        await Window.Show();
        await Window.Focus();
      },
      geometry: async () => {
        try {
          const [size, position] = await Promise.all([Window.Size(), Window.Position()]);
          const scale = ratio();
          return {
            width: Math.round(size.width * scale),
            height: Math.round(size.height * scale),
            x: Math.round(position.x * scale),
            y: Math.round(position.y * scale),
          };
        } catch {
          return null;
        }
      },
      restoreGeometry: async (geometry, displays) => {
        try {
          const scale = ratio();
          await Window.SetSize(
            Math.round(geometry.width / scale),
            Math.round(geometry.height / scale),
          );
          const visible = displays.some(
            (display) =>
              geometry.x + 80 >= display.x &&
              geometry.y + 40 >= display.y &&
              geometry.x < display.x + display.width &&
              geometry.y < display.y + display.height,
          );
          // Positioning is a no-op where the window system forbids it (Wayland).
          if (visible)
            await Window.SetPosition(
              Math.round(geometry.x / scale),
              Math.round(geometry.y / scale),
            );
        } catch {
          // Default geometry is always acceptable.
        }
      },
      quit: () => bridge.quit(),
    },
    events: {
      onMenu: (handler) => bus.listen<string>(EVENT_MENU, handler),
      onPresentationKey: (handler) =>
        bus.listen<{ key: string }>(EVENT_KEY, (payload) => handler(payload.key)),
      onFileDrag: async (handler) => {
        const stopWatching = watchFileDrags(handler);
        const stopDrops = await bus.listen<string[] | null>(EVENT_FILES_DROPPED, (paths) =>
          handler({ type: 'drop', paths: paths ?? [] }),
        );
        return () => {
          stopWatching();
          stopDrops();
        };
      },
      onPresentationLost: (handler) => bus.listen(EVENT_PRESENTATION_LOST, () => handler()),
      onCloseRequested: (handler) =>
        bus.listen(EVENT_CLOSE_REQUESTED, () => {
          void handler();
        }),
    },
  });
}
