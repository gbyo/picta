/**
 * Starting lineup production: the team's intro order, opener and closer, and
 * the runner that introduces them on the live output.
 */

import type { Cue, MediaRef, Team } from '@core/domain.js';
import { isSupportedVideoPath } from '@core/media.js';
import { lineupCues, lineupCueTitle, lineupPlayers, moveInIntroOrder } from '@core/lineup-run.js';
import { setIntroOrder } from '@core/teams.js';
import { rt } from '../runtime.js';
import { cueTargetFor, programScreen, teamOf } from '../state/derive.js';
import { getState, setState } from '../state/store.js';
import { setTeam } from './edit.js';
import { notify } from './notify.js';
import { setMode } from './ui.js';

export const LINEUP_LABEL = 'Starting lineup';

function team(): Team | undefined {
  return teamOf(getState().doc.show.data);
}

function edit(update: (team: Team) => Team): void {
  const current = team();
  if (!current) return;
  const next = update(current);
  if (next !== current) setTeam(next);
}

// ---------------------------------------------------------------------------
// Editing the lineup (saved with the team)
// ---------------------------------------------------------------------------

export function setStarters(playerIds: readonly string[]): void {
  edit((current) => setIntroOrder(current, playerIds));
}

export function addStarter(playerId: string): void {
  edit((current) =>
    current.introOrder.includes(playerId)
      ? current
      : setIntroOrder(current, [...current.introOrder, playerId]),
  );
}

export function removeStarter(playerId: string): void {
  edit((current) =>
    setIntroOrder(
      current,
      current.introOrder.filter((id) => id !== playerId),
    ),
  );
}

export function moveStarter(playerId: string, delta: number): void {
  edit((current) => {
    const from = current.introOrder.indexOf(playerId);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= current.introOrder.length) return current;
    return setIntroOrder(current, moveInIntroOrder(current.introOrder, from, to));
  });
}

/** Drag reorder: put `playerId` where `overId` is. */
export function moveStarterTo(playerId: string, overId: string): void {
  edit((current) => {
    const from = current.introOrder.indexOf(playerId);
    const to = current.introOrder.indexOf(overId);
    if (from < 0 || to < 0 || from === to) return current;
    return setIntroOrder(current, moveInIntroOrder(current.introOrder, from, to));
  });
}

export async function chooseLineupVideo(which: 'opener' | 'closer'): Promise<void> {
  const { platform } = rt();
  const picked = await platform.dialogs.chooseMedia(getState().prefs.lastDirectory);
  const path = picked.find(isSupportedVideoPath);
  if (!path) {
    if (picked.length > 0) notify.warning('Choose an MP4 or WebM video.');
    return;
  }
  await platform.files.allowMedia([path]).catch(() => undefined);
  setLineupVideo(which, { path });
}

export function setLineupVideo(which: 'opener' | 'closer', ref: MediaRef | null): void {
  edit((current) => {
    const next = { ...current };
    if (ref) next[which] = ref;
    else delete next[which];
    return next;
  });
}

// ---------------------------------------------------------------------------
// Running it
// ---------------------------------------------------------------------------

/**
 * Introduce the starters on the live output: opener, each player (intro
 * video, or their card when there is none or it will not play), closer.
 */
export async function runLineup(): Promise<void> {
  const state = getState();
  const current = team();
  if (state.output.phase !== 'live' || !current || state.lineupRunning) return;
  if (lineupPlayers(current).length === 0) {
    notify.warning('Choose the starting lineup on the Team tab first.');
    return;
  }
  const cues = lineupCues(current, state.doc.show.data.event, cueTargetFor(programScreen(state)));
  await rt()
    .platform.files.allowMedia(cueMediaPaths(cues))
    .catch(() => undefined);
  if (getState().output.phase !== 'live' || getState().lineupRunning) return;
  setState({
    lineupRunning: true,
    lineupTitles: cues.map((cue) => lineupCueTitle(cue)),
    correcting: false,
    manual: null,
  });
  setMode('console');
  try {
    const outcomes = await rt().output.playCues(
      cues,
      { kind: 'ordered-group', label: LINEUP_LABEL },
      { hold: !getState().lineupAutoAdvance },
    );
    const failed = outcomes.filter((outcome) => outcome === 'failed').length;
    if (failed > 0)
      notify.warning(
        `${failed} step${failed === 1 ? '' : 's'} of the lineup could not play and were skipped.`,
      );
    else if (outcomes.length === cues.length && outcomes.every((outcome) => outcome === 'played'))
      notify.info('Starting lineup finished.');
  } finally {
    setState({ lineupRunning: false });
  }
}

/** Files a cue sequence needs the host to serve: videos, images and card photos. */
export function cueMediaPaths(cues: readonly Cue[]): string[] {
  return cues.flatMap((cue) => {
    if (cue.type === 'video')
      return [cue.path, ...(cue.fallback?.photo ? [cue.fallback.photo.path] : [])];
    if (cue.type === 'image') return [cue.path];
    if (cue.type === 'player-card' && cue.photo) return [cue.photo.path];
    return [];
  });
}

export function setLineupAutoAdvance(autoAdvance: boolean): void {
  setState({ lineupAutoAdvance: autoAdvance });
  if (getState().lineupRunning) rt().output.setCueHold(!autoAdvance);
}
