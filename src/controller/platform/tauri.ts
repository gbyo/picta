/**
 * The Tauri desktop host. Transitional: removed with `src-tauri` once the
 * Wails host reaches parity.
 */

import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { PhysicalPosition, PhysicalSize } from '@tauri-apps/api/dpi';
import { EVENT_KEY, EVENT_MENU } from '@app/events.js';
import { createTauriBus, createTauriNative } from '@app/hosts/tauri.js';
import { createNativePlatform } from './native.js';
import type { Platform } from './types.js';

export function createTauriPlatform(): Platform {
  const appWindow = getCurrentWindow();
  const bridge = createTauriNative();
  const bus = createTauriBus();
  return createNativePlatform(bridge, bus, {
    window: {
      setTitle: (title) => appWindow.setTitle(title),
      reveal: async () => {
        await appWindow.show();
        await appWindow.setFocus();
      },
      geometry: async () => {
        try {
          const size = await appWindow.innerSize();
          const position = await appWindow.outerPosition();
          return { width: size.width, height: size.height, x: position.x, y: position.y };
        } catch {
          return null;
        }
      },
      restoreGeometry: async (geometry, displays) => {
        try {
          await appWindow.setSize(new PhysicalSize(geometry.width, geometry.height));
          // Only restore a position that is still on a connected display.
          const visible = displays.some(
            (display) =>
              geometry.x + 80 >= display.x &&
              geometry.y + 40 >= display.y &&
              geometry.x < display.x + display.width &&
              geometry.y < display.y + display.height,
          );
          if (visible) await appWindow.setPosition(new PhysicalPosition(geometry.x, geometry.y));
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
      onFileDrag: (handler) =>
        getCurrentWebviewWindow().onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === 'enter') handler({ type: 'enter', paths: payload.paths });
          else if (payload.type === 'over') handler({ type: 'over' });
          else if (payload.type === 'drop') handler({ type: 'drop', paths: payload.paths });
          else handler({ type: 'leave' });
        }),
      // Tauri never moves the output on its own; display polling covers loss.
      onPresentationLost: async () => () => undefined,
      onCloseRequested: (handler) =>
        appWindow.onCloseRequested(async (event) => {
          event.preventDefault();
          await handler();
        }),
    },
  });
}
