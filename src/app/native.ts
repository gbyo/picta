/**
 * The two ports between Picta's TypeScript and its native host.
 *
 * `NativeBridge` is every native operation the app can ask for: narrow file
 * access, dialogs, displays, the presentation window, preferences, recovery,
 * updates. `EventBus` carries the controller ↔ presentation messages.
 *
 * Nothing outside `src/controller/platform/` and the bridge implementations
 * may import a native host's own packages. Services in `src/app` call
 * `native()`; the output controller and the renderer receive an `EventBus`.
 * Tests install fakes, so all of this runs in jsdom without a window system.
 */

import type { DisplayInfo } from '../core/monitors.js';
import type { PathStyle } from '../core/paths.js';
import type { UpdateStatus } from '../core/update.js';

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface OpenDialogOptions {
  title: string;
  multiple?: boolean;
  directory?: boolean;
  filters?: FileFilter[];
  defaultPath?: string;
}

export interface SaveDialogOptions {
  title: string;
  filters: FileFilter[];
  defaultPath: string;
}

export interface NativeBridge {
  pathStyle(): Promise<PathStyle>;

  /**
   * The URL a webview uses to load a local media file. Only files previously
   * passed to `allowMedia` resolve; anything else yields a URL the host refuses.
   * Synchronous so renderers and thumbnails never wait on a round trip.
   */
  mediaUrl(path: string): string;
  /** Let the webviews load these supported local media files, and nothing else. */
  allowMedia(paths: readonly string[]): Promise<void>;
  /** Whether each path exists and is a supported Picta document or media file. */
  pathsExist(paths: readonly string[]): Promise<boolean[]>;

  /** Read a `.picta`, `.pictateam` or `.pictaset` file. */
  readDocument(path: string): Promise<string>;
  /** Atomically replace a `.picta`, `.pictateam` or `.pictaset` file. */
  writeDocument(path: string, contents: string): Promise<void>;
  revealPath(path: string): Promise<void>;
  /**
   * Create a new, empty folder called `name` inside `parent` (a numbered name
   * if that one is taken) and return its path. It is the only place
   * `copyIntoExport` will write.
   */
  beginExport(parent: string, name: string): Promise<string>;
  /**
   * Copy one supported media file to a new file inside a folder `beginExport`
   * made. Never replaces a file. Resolves to the bytes copied.
   */
  copyIntoExport(from: string, to: string): Promise<number>;
  startupFile(): Promise<string | null>;

  openDialog(options: OpenDialogOptions): Promise<string[]>;
  saveDialog(options: SaveDialogOptions): Promise<string | null>;

  loadPrefs(): Promise<unknown>;
  savePrefs(value: unknown): Promise<void>;
  loadRecovery(): Promise<unknown>;
  saveRecovery(value: unknown): Promise<void>;
  clearRecovery(): Promise<void>;

  listDisplays(): Promise<DisplayInfo[]>;
  identifyDisplays(): Promise<void>;
  /** Create (or reuse) the presentation window hidden, targeted at a display. */
  preparePresentation(displayId: string): Promise<DisplayInfo>;
  /** Reveal it only once it is confirmed to be on that display. */
  showPresentation(displayId: string): Promise<DisplayInfo>;
  closePresentation(): Promise<void>;

  /** Never rejects: offline simply reports nothing new. */
  checkForUpdate(): Promise<UpdateStatus | null>;
  openReleasesPage(): Promise<void>;
  quit(): Promise<void>;
}

export type Unsubscribe = () => void;

/** Controller ↔ presentation messages. Event names are in `events.ts`. */
export interface EventBus {
  emit(name: string, payload: unknown): Promise<void>;
  listen<T>(name: string, handler: (payload: T) => void): Promise<Unsubscribe>;
}

let installed: NativeBridge | null = null;

export function installNative(bridge: NativeBridge): void {
  installed = bridge;
}

export function native(): NativeBridge {
  if (!installed) throw new Error('No native bridge is installed.');
  return installed;
}

export function hasNative(): boolean {
  return installed !== null;
}
