/**
 * The starting lineup introduction: opener, each starter in intro order,
 * closer. Pure, so the runner, the editor's preview and readiness all agree on
 * exactly what will play.
 */

import type { Cue, EventState, MediaRef, Player, Team, VideoCue } from './domain.js';
import { playerCardCue, playerHasVideo, type CueTarget } from './player-cues.js';
import type { SportId } from './sports.js';

/** How many starters each sport introduces by default. */
export function defaultStarterCount(sport: SportId): number {
  return sport === 'basketball' ? 5 : 6;
}

/** The starters, in intro order, skipping ids that no longer exist. */
export function lineupPlayers(team: Team): Player[] {
  return team.introOrder
    .map((id) => team.players.find((player) => player.id === id))
    .filter((player): player is Player => player !== undefined);
}

export type LineupStep =
  | { kind: 'opener' | 'closer'; media: MediaRef }
  | { kind: 'player'; player: Player; presentation: 'video' | 'card' };

export function lineupSteps(team: Team): LineupStep[] {
  const steps: LineupStep[] = [];
  if (team.opener && !team.opener.missing) steps.push({ kind: 'opener', media: team.opener });
  for (const player of lineupPlayers(team))
    steps.push({
      kind: 'player',
      player,
      presentation: playerHasVideo(player) ? 'video' : 'card',
    });
  if (team.closer && !team.closer.missing) steps.push({ kind: 'closer', media: team.closer });
  return steps;
}

/**
 * The cues the runner plays. A starter's intro video carries their card as a
 * fallback, so a video that will not play still introduces the player.
 */
export function lineupCues(team: Team, event: EventState, target: CueTarget): Cue[] {
  return lineupSteps(team).map((step) => {
    if (step.kind !== 'player') {
      const cue: VideoCue = {
        type: 'video',
        target,
        path: step.media.path,
        role: step.kind,
        label: step.kind === 'opener' ? 'Lineup opener' : 'Lineup closer',
      };
      return cue;
    }
    const card = playerCardCue(step.player, team, event, target);
    if (step.presentation === 'card') return card;
    const video: VideoCue = {
      type: 'video',
      target,
      path: step.player.media.introVideo!.path,
      playerId: step.player.id,
      label: step.player.name,
      fallback: card,
    };
    return video;
  });
}

export interface LineupSummary {
  players: number;
  videos: number;
  /** Starters whose intro video is set but missing on disk (they get a card). */
  missingVideos: number;
  opener: boolean;
  closer: boolean;
  missingOpener: boolean;
  missingCloser: boolean;
}

export function lineupSummary(team: Team): LineupSummary {
  const players = lineupPlayers(team);
  return {
    players: players.length,
    videos: players.filter(playerHasVideo).length,
    missingVideos: players.filter((player) => player.media.introVideo?.missing).length,
    opener: Boolean(team.opener && !team.opener.missing),
    closer: Boolean(team.closer && !team.closer.missing),
    missingOpener: Boolean(team.opener?.missing),
    missingCloser: Boolean(team.closer?.missing),
  };
}

/** A short operator name for a lineup cue. */
export function lineupCueTitle(cue: Cue): string {
  if (cue.type === 'video' && cue.role) return cue.role === 'opener' ? 'Opener' : 'Closer';
  if (cue.type === 'player-card' || (cue.type === 'video' && cue.playerId)) {
    const number = cue.type === 'player-card' ? cue.number : (cue.fallback?.number ?? '');
    const name = cue.type === 'player-card' ? cue.name : (cue.label ?? '');
    return `${number ? `#${number} ` : ''}${name}`;
  }
  return cue.type === 'group' ? cue.groupName : (cue.label ?? 'Cue');
}

/** Move one starter within the intro order. */
export function moveInIntroOrder(order: readonly string[], from: number, to: number): string[] {
  const next = order.slice();
  if (from < 0 || from >= next.length) return next;
  const [id] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, id!);
  return next;
}
