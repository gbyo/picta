/**
 * The team launcher and the Team Creator.
 *
 * The launcher opens at startup when nothing else was opened, and from the
 * top bar, the File menu or the command palette, except while on air.
 */

import { basename } from '@core/paths.js';
import {
  nextSeason,
  showForNewSeason,
  showFromCreator,
  type TeamCreatorDetails,
} from '@core/team-creator.js';
import { rt } from '../runtime.js';
import { ask } from '../state/dialogs.js';
import { getState, setState } from '../state/store.js';
import { adoptNewShow, openShow, saveShow } from './document.js';
import { rememberShow } from './library.js';
import { notify } from './notify.js';

export function openLauncher(): void {
  const state = getState();
  if (state.output.phase !== 'off') {
    notify.warning('Stop output before switching teams.');
    return;
  }
  setState({ launcherOpen: true, paletteOpen: false });
}

export function closeLauncher(): void {
  setState({ launcherOpen: false });
}

/** Open a team from the launcher. The launcher closes only once it has opened. */
export async function openFromLibrary(path: string): Promise<boolean> {
  if (getState().doc.show.filePath === path && getState().doc.show.dirty === false) {
    // Already open: just go back to it.
    closeLauncher();
    return true;
  }
  const exists = await rt()
    .platform.files.pathsExist([path])
    .then((result) => result[0] !== false)
    .catch(() => true);
  if (!exists) {
    notify.warning(
      `${basename(path, getState().pathStyle)} could not be found. It may have been moved or renamed.`,
    );
    return false;
  }
  await openShow(path);
  const opened = getState().doc.show.filePath === path;
  if (opened) closeLauncher();
  return opened;
}

/** Choose any show and keep it in the launcher, team or not. */
export async function openAndAddToLibrary(): Promise<void> {
  const before = getState().doc.show;
  await openShow();
  const after = getState().doc.show;
  if (after === before || !after.filePath) return;
  rememberShow(after.filePath, after.data, { opened: true, force: true });
  closeLauncher();
}

export function openTeamCreator(): void {
  if (getState().output.phase !== 'off') {
    notify.warning('Stop output before creating a team.');
    return;
  }
  setState({ launcherOpen: true, creatorOpen: true, paletteOpen: false });
}

export function closeTeamCreator(): void {
  setState({ creatorOpen: false });
}

/**
 * Build the show the creator describes, make it the current show and ask
 * where to save it. Saving adds it to the launcher. Resolves false when the
 * operator cancelled before anything changed.
 */
export async function createTeamFromCreator(details: TeamCreatorDetails): Promise<boolean> {
  const show = showFromCreator(details);
  const team = show.team!.data!;
  if (!(await adoptNewShow(show))) return false;
  const paths = [
    ...(team.logo ? [team.logo.path] : []),
    ...(show.media.data?.items.map((item) => item.path) ?? []),
  ];
  if (paths.length > 0)
    await rt()
      .platform.files.allowMedia(paths)
      .catch(() => undefined);
  setState({ creatorOpen: false, launcherOpen: false, mode: 'roster' });
  notify.success(`Created ${team.name}`);
  const saved = await saveShow();
  if (!saved) notify.info('Save the show to add it to Teams.');
  return true;
}

/**
 * Start next season for the open team: same roster, colours, logo, media and
 * Layouts with the season moved on, as a new show saved next to the old one.
 */
export async function startNewSeason(): Promise<boolean> {
  const state = getState();
  const team = state.doc.show.data.team?.data;
  if (!team) {
    notify.info('Open a team first.');
    return false;
  }
  if (state.output.phase !== 'off') {
    notify.warning('Stop output before starting a new season.');
    return false;
  }
  const season = await ask.text({
    title: `New Season for ${team.name}`,
    label: 'Season',
    confirmLabel: 'Create',
    initialValue: nextSeason(team.season),
    placeholder: '2026',
    maxLength: 20,
    validate: (value) => (value.trim() ? null : 'Enter a season.'),
  });
  if (!season?.trim()) return false;
  const show = showForNewSeason(state.doc.show.data, season);
  if (!(await adoptNewShow(show))) return false;
  setState({ launcherOpen: false, mode: 'roster' });
  const created = getState().doc.show.data.team?.data;
  notify.success(`Created ${created?.name ?? team.name} ${created?.season ?? ''}`.trim());
  if (!(await saveShow())) notify.info('Save the show to add it to Teams.');
  return true;
}

/** New Season from a launcher card: open that team, then start its next season. */
export async function startNewSeasonFrom(path: string): Promise<void> {
  if (await openFromLibrary(path)) await startNewSeason();
}
