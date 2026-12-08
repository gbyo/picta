/**
 * The team library: the launcher's list of shows on this computer.
 *
 * Kept with the machine preferences. Opening or saving a show that has a team
 * adds or refreshes its entry, so the launcher stays current without the
 * operator ever managing it; entries can still be pinned or removed.
 */

import type { ShowDocument } from '@core/domain.js';
import {
  entryFromShow,
  findEntry,
  markOpened,
  removeEntry,
  setPinned,
  upsertEntry,
  type LibraryEntry,
} from '@core/library.js';
import { rt } from '../runtime.js';
import { getState, setState } from '../state/store.js';

function writeLibrary(library: LibraryEntry[]): void {
  const prefs = { ...getState().prefs, library };
  rt().platform.prefs.write(prefs);
  setState({ prefs });
}

/**
 * Add or refresh the entry for a show that was just opened or saved. Shows
 * without a team are only refreshed when they are already in the library,
 * unless `force` (the operator added it on purpose).
 */
export function rememberShow(
  path: string,
  show: ShowDocument,
  options: { opened?: boolean; force?: boolean } = {},
): void {
  const state = getState();
  const previous = findEntry(state.prefs.library, path);
  if (!previous && !show.team?.data && !options.force) return;
  const now = Date.now();
  let entry = entryFromShow(path, show, state.pathStyle, now, previous);
  // A show that was just opened, or saved for the first time, is the open one.
  if (options.opened || !previous) entry = { ...entry, lastOpenedAt: now };
  writeLibrary(upsertEntry(state.prefs.library, entry));
}

export function touchLibraryEntry(path: string): void {
  const library = getState().prefs.library;
  if (findEntry(library, path)) writeLibrary(markOpened(library, path, Date.now()));
}

export function removeFromLibrary(path: string): void {
  writeLibrary(removeEntry(getState().prefs.library, path));
}

export function pinLibraryEntry(path: string, pinned: boolean): void {
  writeLibrary(setPinned(getState().prefs.library, path, pinned));
}

/** Let the launcher draw these logos. */
export async function allowLibraryLogos(entries: readonly LibraryEntry[]): Promise<void> {
  const logos = entries.flatMap((entry) => (entry.logo ? [entry.logo] : []));
  if (logos.length === 0) return;
  await rt()
    .platform.files.allowMedia(logos)
    .catch(() => undefined);
}

/** Which entries' shows can no longer be found, by path. */
export async function missingLibraryPaths(entries: readonly LibraryEntry[]): Promise<Set<string>> {
  if (entries.length === 0) return new Set();
  try {
    const exists = await rt().platform.files.pathsExist(entries.map((entry) => entry.path));
    return new Set(entries.filter((_, index) => exists[index] === false).map((e) => e.path));
  } catch {
    return new Set();
  }
}
