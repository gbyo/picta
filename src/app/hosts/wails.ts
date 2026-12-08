/**
 * The Wails host: Picta's `NativeBridge` and `EventBus` on top of the
 * generated Go bindings in `./bindings` and the Wails runtime.
 *
 * This and `controller/platform/wails.ts` are the only places that import
 * Wails. Everything else uses the ports in `../native.ts`.
 */

import { Dialogs, Events } from '@wailsio/runtime';
import {
  Displays,
  Exports,
  Files,
  Media,
  Presentation,
  Shell,
  Storage,
  Updates,
} from './bindings/github.com/gbyo/picta/native/index.js';
import type { DisplayInfo } from '../../core/monitors.js';
import type { PathStyle } from '../../core/paths.js';
import type { EventBus, FileFilter, NativeBridge, Unsubscribe } from '../native.js';

/** Go errors arrive as runtime errors; the operator only needs the message. */
function message(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error)
    return String((error as { message: unknown }).message);
  return String(error);
}

/** Reject with the plain message, as the rest of the app expects. */
async function call<T>(promise: PromiseLike<T>): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    throw message(error);
  }
}

function toWailsFilters(filters: readonly FileFilter[] | undefined) {
  return (filters ?? []).map((filter) => ({
    DisplayName: filter.name,
    Pattern: filter.extensions.map((extension) => `*.${extension}`).join(';'),
  }));
}

/** GTK's save dialog does not add an extension; the native side requires one. */
function withExtension(path: string, filters: readonly FileFilter[]): string {
  const extensions = filters.flatMap((filter) => filter.extensions);
  const lower = path.toLowerCase();
  if (extensions.length === 0 || extensions.some((ext) => lower.endsWith(`.${ext}`))) return path;
  return `${path}.${extensions[0]}`;
}

function splitDefaultPath(defaultPath: string | undefined): { directory?: string; name?: string } {
  if (!defaultPath) return {};
  const index = Math.max(defaultPath.lastIndexOf('/'), defaultPath.lastIndexOf('\\'));
  if (index < 0) return { name: defaultPath };
  return { directory: defaultPath.slice(0, index), name: defaultPath.slice(index + 1) };
}

/**
 * Opaque media URLs. Go hands out one per allowed path; lookups are
 * synchronous so thumbnails and the renderer never wait. A path the UI asks
 * about before it was allowed is requested in the background, and
 * subscribers re-render once its URL exists.
 */
class MediaUrls {
  #urls = new Map<string, string>();
  #pending = new Set<string>();
  #listeners = new Set<() => void>();
  #flush: Promise<void> | null = null;

  url(path: string): string {
    const known = this.#urls.get(path);
    if (known) return known;
    this.#request(path);
    return '';
  }

  async allow(paths: readonly string[]): Promise<void> {
    const wanted = [...new Set(paths)].filter((path) => !this.#urls.has(path));
    if (wanted.length === 0) return;
    const urls = (await call(Media.Allow(wanted))) ?? {};
    let changed = false;
    for (const [path, url] of Object.entries(urls)) {
      if (url && this.#urls.get(path) !== url) {
        this.#urls.set(path, url);
        changed = true;
      }
    }
    if (changed) for (const listener of this.#listeners) listener();
  }

  subscribe(listener: () => void): Unsubscribe {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #request(path: string): void {
    if (!path) return;
    this.#pending.add(path);
    this.#flush ??= Promise.resolve().then(async () => {
      const batch = [...this.#pending];
      this.#pending.clear();
      this.#flush = null;
      // Unsupported or vanished files simply keep no URL.
      await this.allow(batch).catch(() => undefined);
    });
  }
}

export interface WailsNative extends NativeBridge {
  subscribeMediaUrls(listener: () => void): Unsubscribe;
}

export function createWailsNative(): WailsNative {
  const media = new MediaUrls();
  return {
    pathStyle: async () =>
      ((await call(Shell.PathStyle())) === 'win32' ? 'win32' : 'posix') as PathStyle,
    mediaUrl: (path) => media.url(path),
    allowMedia: (paths) => media.allow(paths),
    subscribeMediaUrls: (listener) => media.subscribe(listener),
    pathsExist: async (paths) =>
      paths.length === 0 ? [] : ((await call(Files.PathsExist([...paths]))) ?? []),
    readDocument: (path) => call(Files.ReadDocument(path)),
    writeDocument: (path, contents) => call(Files.WriteDocument(path, contents)),
    revealPath: (path) => call(Files.Reveal(path)),
    beginExport: (parent, name) => call(Exports.Begin(parent, name)),
    copyIntoExport: (from, to) => call(Exports.Copy(from, to)),
    startupFile: async () => (await call(Shell.StartupFile())) || null,
    openDialog: async (options) => {
      const selection = await call(
        Dialogs.OpenFile({
          Title: options.title,
          CanChooseFiles: !options.directory,
          CanChooseDirectories: options.directory ?? false,
          CanCreateDirectories: options.directory ?? false,
          AllowsMultipleSelection: options.multiple ?? false,
          Filters: toWailsFilters(options.filters),
          // Open dialogs are always given a starting folder, never a file.
          ...(options.defaultPath ? { Directory: options.defaultPath } : {}),
        }),
      );
      if (!selection) return [];
      return (Array.isArray(selection) ? selection : [selection]).filter(Boolean);
    },
    saveDialog: async (options) => {
      const { directory, name } = splitDefaultPath(options.defaultPath);
      const selection = await call(
        Dialogs.SaveFile({
          Title: options.title,
          Filters: toWailsFilters(options.filters),
          CanCreateDirectories: true,
          ...(directory ? { Directory: directory } : {}),
          ...(name ? { Filename: name } : {}),
        }),
      );
      return selection ? withExtension(selection, options.filters) : null;
    },
    loadPrefs: () => call(Storage.LoadPrefs()),
    savePrefs: (value) => call(Storage.SavePrefs(value)),
    loadRecovery: () => call(Storage.LoadRecovery()),
    saveRecovery: (value) => call(Storage.SaveRecovery(value)),
    clearRecovery: () => call(Storage.ClearRecovery()),
    listDisplays: async () => ((await call(Displays.List())) ?? []) as DisplayInfo[],
    identifyDisplays: () => call(Displays.Identify()),
    preparePresentation: (displayId) => call(Presentation.Prepare(displayId)),
    showPresentation: (displayId) => call(Presentation.Show(displayId)),
    closePresentation: () => call(Presentation.Close()),
    checkForUpdate: async () => {
      try {
        return await Updates.Check();
      } catch {
        return null;
      }
    },
    openReleasesPage: () => call(Updates.OpenReleasesPage()),
    quit: () => call(Shell.Quit()),
  };
}

/** Wails events reach every window; every Picta event name is unique. */
export function createWailsBus(): EventBus {
  return {
    emit: async (name, payload) => {
      await Events.Emit(name, payload);
    },
    listen: async <T>(name: string, handler: (payload: T) => void) =>
      Events.On(name, (event) => handler(event.data as T)),
  };
}
