/**
 * Which native host is running this webview.
 *
 * Wails serves its webviews from its own origin (`wails://` on macOS and
 * Linux, `http://wails.localhost` on Windows), including in `wails3 dev`,
 * where the asset server proxies to Vite. A plain browser tab is the demo.
 */

import type { EventBus, NativeBridge } from '../native.js';

export type HostKind = 'wails' | 'browser';

export function hostKind(): HostKind {
  if (typeof window === 'undefined') return 'browser';
  const { protocol, hostname } = window.location;
  if (protocol === 'wails:' || hostname === 'wails.localhost') return 'wails';
  return 'browser';
}

/** The native bridge for this host, or null in a plain browser. */
export async function hostNative(): Promise<NativeBridge | null> {
  switch (hostKind()) {
    case 'wails':
      return (await import('./wails.js')).createWailsNative();
    default:
      return null;
  }
}

/** The controller ↔ presentation event channel, or null in a plain browser. */
export async function hostBus(): Promise<EventBus | null> {
  switch (hostKind()) {
    case 'wails':
      return (await import('./wails.js')).createWailsBus();
    default:
      return null;
  }
}
