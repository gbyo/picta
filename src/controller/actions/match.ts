/**
 * Live match state: the score and per-player statistics.
 *
 * Both are event data stored in the show. Volleyball keeps a score history
 * and a statistics history, so a mis-tap during a rally is one keystroke to
 * reverse. Basketball keeps one game history, because a basket by #12 changes
 * the player's points and the team score together and Undo must reverse both.
 */

import type {
  BasketballScoreState,
  ScoreSide,
  ShowDocument,
  VolleyballScoreState,
} from '@core/domain.js';
import { newGameDefaults, startNewGame } from '@core/new-game.js';
import type { BasketballAction } from '@core/basketball.js';
import {
  basketballPlayerFoul,
  basketballPlayerScore,
  basketballPlayerStat,
  basketballTeamAction,
  emptyGameLog,
  lastGameEntry,
  undoGame,
  type GameChange,
} from '@core/game-log.js';
import {
  applyScoreAction,
  createScoreHistory,
  previewEndSet,
  setPointTarget,
  undoDescription,
  undoScore,
  type ScoreAction,
  type ScoreHistory,
} from '@core/score.js';
import { setLiveGroupPlayers } from '@core/teams.js';
import { emptyStatLog, setStatValue, stepStat, undoStat } from '@core/stat-log.js';
import { ask } from '../state/dialogs.js';
import { definitionOf, effectiveGroupIds, scoreOf, teamOf } from '../state/derive.js';
import { getState, setState } from '../state/store.js';
import { setEvent, updateOpponent, updateShow } from './edit.js';
import { notify } from './notify.js';

function commitHistory(history: ScoreHistory): void {
  setState({ scoreHistory: history });
  setEvent((event) => ({ ...event, score: history.present }));
}

/** The score history follows the document; rebuild it if the show was replaced. */
function history(): ScoreHistory {
  const state = getState();
  const score = scoreOf(state.doc.show.data);
  return state.scoreHistory.present === score ? state.scoreHistory : createScoreHistory(score);
}

export function scoreAction(action: ScoreAction): boolean {
  const before = history();
  const next = applyScoreAction(before, action);
  if (next === before) return false;
  commitHistory(next);
  return true;
}

export function rally(side: ScoreSide): void {
  scoreAction({ type: 'rally', side });
}

function volleyball(): VolleyballScoreState | null {
  const score = history().present;
  return score.sport === 'volleyball' ? score : null;
}

export function undoScoreAction(): void {
  if (basketball()) {
    undoGameAction();
    return;
  }
  const before = history();
  const label = undoDescription(before);
  const next = undoScore(before);
  if (next === before) return;
  commitHistory(next);
  if (label) notify.info(`Undid ${label}`);
}

/**
 * End the set. A regulation finish ends immediately (Undo reverses it); an
 * unusual finish is explained and confirmed first, because it is usually a
 * mistake but may be a correction or a local rule.
 */
export async function endSet(): Promise<void> {
  const score = volleyball();
  if (!score) return;
  const preview = previewEndSet(score);
  if (preview.kind === 'match-complete') {
    notify.info('The match is complete. Undo or start a new match to keep scoring.');
    return;
  }
  if (preview.kind === 'tied') {
    notify.warning('The set is tied. Change the score before ending the set.');
    return;
  }
  const winner = score[preview.winner].name;
  if (!preview.regulation) {
    const confirmed = await ask.confirm({
      title: `End set ${score.setNumber} at ${preview.winnerPoints}–${preview.loserPoints}?`,
      body: `That is not a standard finish (first to ${setPointTarget(score)}, win by two). ${winner} would win the set. Confirm only for a correction or a local rule.`,
      confirmLabel: `End Set · ${winner} wins`,
    });
    if (!confirmed) return;
  }
  if (scoreAction({ type: 'end-set', winner: preview.winner }))
    notify.undoable(
      preview.endsMatch
        ? `Final: ${winner} wins the match`
        : `Set ${score.setNumber} to ${winner}, ${preview.winnerPoints}–${preview.loserPoints}`,
      { run: undoIfStillLatest(history().present) },
    );
}

/**
 * A toast's Undo reverses that specific change, and only while it is still
 * the latest score change. Otherwise it would reverse a later rally instead.
 */
function undoIfStillLatest(after: ReturnType<typeof history>['present']): () => void {
  return () => {
    if (history().present === after) undoScoreAction();
    else
      notify.info('The score has changed since. Use Undo (Z) to step back one change at a time.');
  };
}

export async function resetMatch(): Promise<void> {
  const confirmed = await ask.confirm({
    title: 'Start a new match?',
    body: 'Points, sets won, set number and serve are reset to zero. Team names and colours stay. You can still Undo afterwards.',
    confirmLabel: 'Reset Score',
    tone: 'danger',
  });
  if (confirmed && scoreAction({ type: 'reset' }))
    notify.undoable('Score reset for a new match', { run: undoIfStillLatest(history().present) });
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

export function recordStat(playerId: string, statId: string, delta: 1 | -1 = 1): void {
  if (basketball()) {
    // Points and fouls also move the team score, in the same undo step.
    if (statId === 'points') playerScore(playerId, delta);
    else if (statId === 'fouls') playerFoul(playerId, delta);
    else
      applyGame(
        (game, log, definition, player) =>
          basketballPlayerStat(definition, game, log, player, statId, delta),
        playerId,
      );
    return;
  }
  const state = getState();
  const definition = definitionOf(teamOf(state.doc.show.data));
  if (!definition) return;
  const change = stepStat(
    definition,
    state.doc.show.data.event.stats,
    state.statLog,
    playerId,
    statId,
    delta,
  );
  if (!change.changed) return;
  setState({ statLog: change.log });
  setEvent((event) => ({ ...event, stats: change.stats }));
}

export function setStat(playerId: string, statId: string, value: number): void {
  if (basketball()) {
    notify.info('Correct basketball statistics with + and −, so the score stays in step.');
    return;
  }
  const state = getState();
  const definition = definitionOf(teamOf(state.doc.show.data));
  if (!definition) return;
  const change = setStatValue(
    definition,
    state.doc.show.data.event.stats,
    state.statLog,
    playerId,
    statId,
    value,
  );
  if (!change.changed) return;
  setState({ statLog: change.log });
  setEvent((event) => ({ ...event, stats: change.stats }));
}

export function undoLastStat(): void {
  if (basketball()) {
    undoGameAction();
    return;
  }
  const state = getState();
  const change = undoStat(state.doc.show.data.event.stats, state.statLog);
  if (!change.changed) return;
  setState({ statLog: change.log });
  setEvent((event) => ({ ...event, stats: change.stats }));
}

/** Put a player into, or take them out of, tonight's membership of a group. */
export function setLiveMembership(groupId: string, playerId: string, member: boolean): boolean {
  const state = getState();
  const data = state.doc.show.data;
  const team = teamOf(data);
  const group = team?.groups.find((item) => item.id === groupId);
  if (!group) return false;
  const ids = effectiveGroupIds(data, group).slice();
  const index = ids.indexOf(playerId);
  if (member) {
    if (index >= 0) return true;
    if (group.maxPlayers !== undefined && ids.length >= group.maxPlayers) {
      notify.warning(`${group.name} already has ${group.maxPlayers}. Take someone out first.`);
      return false;
    }
    ids.push(playerId);
  } else {
    if (index < 0) return true;
    ids.splice(index, 1);
  }
  setEvent((event) => ({
    ...event,
    liveGroups: setLiveGroupPlayers(event.liveGroups, groupId, ids),
  }));
  return true;
}

/** Swap one player for another in tonight's group, keeping their place. */
export function substitute(groupId: string, outId: string, inId: string): void {
  const data = getState().doc.show.data;
  const group = teamOf(data)?.groups.find((item) => item.id === groupId);
  if (!group) return;
  const ids = effectiveGroupIds(data, group).slice();
  const index = ids.indexOf(outId);
  if (index < 0 || ids.includes(inId)) return;
  ids[index] = inId;
  setEvent((event) => ({
    ...event,
    liveGroups: setLiveGroupPlayers(event.liveGroups, groupId, ids),
  }));
}

/** Forget tonight's changes and use the saved group again. */
export function resetLiveMembership(groupId: string): void {
  setEvent((event) => {
    if (!(groupId in event.liveGroups)) return event;
    const liveGroups = { ...event.liveGroups };
    delete liveGroups[groupId];
    return { ...event, liveGroups };
  });
}

export function setStatsGroup(groupId: string | null): void {
  setState({ statsGroupId: groupId });
}

// ---------------------------------------------------------------------------
// Basketball
// ---------------------------------------------------------------------------

function basketball(): BasketballScoreState | null {
  const score = scoreOf(getState().doc.show.data);
  return score.sport === 'basketball' ? score : null;
}

function commitGame(change: GameChange): boolean {
  if (!change.changed) return false;
  setState({ gameLog: change.log });
  setEvent((event) => ({ ...event, score: change.game.score, stats: change.game.stats }));
  return true;
}

type PlayerGameStep = (
  game: { score: BasketballScoreState; stats: Record<string, Record<string, number>> },
  log: ReturnType<typeof getState>['gameLog'],
  definition: NonNullable<ReturnType<typeof definitionOf>>,
  player: { id: string; number: string; name: string },
  side: ScoreSide,
) => GameChange;

function applyGame(step: PlayerGameStep, playerId: string): boolean {
  const state = getState();
  const data = state.doc.show.data;
  const score = basketball();
  const team = teamOf(data);
  const definition = definitionOf(team);
  const player = team?.players.find((item) => item.id === playerId);
  if (!score || !definition || !player) return false;
  return commitGame(
    step({ score, stats: data.event.stats }, state.gameLog, definition, player, data.teamSide),
  );
}

/** A team-level basketball change: correction, team foul, timeout, period, possession… */
export function basketballAction(action: BasketballAction): boolean {
  const score = basketball();
  if (!score) return false;
  const state = getState();
  return commitGame(
    basketballTeamAction({ score, stats: state.doc.show.data.event.stats }, state.gameLog, action),
  );
}

/** A player's basket or free throw (or its correction): player and team score together. */
export function playerScore(playerId: string, points: 1 | 2 | 3 | -1 | -2 | -3): boolean {
  return applyGame(
    (game, log, definition, player, side) =>
      basketballPlayerScore(definition, game, log, player, side, points),
    playerId,
  );
}

/** A personal foul (or its correction): player fouls and team fouls together. */
export function playerFoul(playerId: string, delta: 1 | -1 = 1): boolean {
  return applyGame(
    (game, log, definition, player, side) =>
      basketballPlayerFoul(definition, game, log, player, side, delta),
    playerId,
  );
}

export function undoGameAction(): void {
  const state = getState();
  const score = basketball();
  if (!score) return;
  const label = lastGameEntry(state.gameLog)?.label;
  if (
    commitGame(undoGame({ score, stats: state.doc.show.data.event.stats }, state.gameLog)) &&
    label
  )
    notify.info(`Undid ${label}`);
}

/** Rename a scoreboard side; a Quick Opponent keeps the same name. */
export function renameSide(side: ScoreSide, value: string): void {
  if (basketball()) basketballAction({ type: 'team-name', side, value });
  else scoreAction({ type: 'team-name', side, value });
  syncQuickOpponent(side);
}

export function recolorSide(side: ScoreSide, value: string): void {
  if (basketball()) basketballAction({ type: 'team-color', side, value });
  else scoreAction({ type: 'team-color', side, value });
  syncQuickOpponent(side);
}

function syncQuickOpponent(side: ScoreSide): void {
  const data = getState().doc.show.data;
  if (side === data.teamSide || data.opponent.kind !== 'quick') return;
  const shown = scoreOf(data)[side];
  const quick = data.opponent.opponent;
  if (quick.name === shown.name && quick.color === shown.primaryColor) return;
  updateOpponent({ ...quick, name: shown.name, color: shown.primaryColor });
}

// ---------------------------------------------------------------------------
// New game
// ---------------------------------------------------------------------------

/**
 * Start the next game in this show: ask for the opponent and side, then reset
 * the score, statistics and tonight's group changes. The team, media and
 * Layouts stay. The toast's Undo puts the previous game back exactly, as long
 * as nothing has been scored in the new one.
 */
export async function newGame(): Promise<boolean> {
  const before = getState();
  const data = before.doc.show.data;
  const details = await ask.newGame(newGameDefaults(data), teamOf(data)?.name ?? null);
  if (!details) return false;
  const latest = getState().doc.show.data;
  const next = startNewGame(latest, details);
  if (next === latest) return false;
  const saved = {
    data: latest,
    scoreHistory: getState().scoreHistory,
    statLog: getState().statLog,
    gameLog: getState().gameLog,
  };
  updateShow(() => next, ['show']);
  setState({
    scoreHistory: createScoreHistory(scoreOf(next)),
    statLog: emptyStatLog(),
    gameLog: emptyGameLog(),
    correcting: false,
  });
  notify.undoable(`New game against ${details.opponent.name.trim()}`, {
    run: () => {
      const current = getState().doc.show.data;
      if (current.event !== next.event || current.opponent !== next.opponent) {
        notify.info('The new game has changed since. Correct it instead.');
        return;
      }
      updateShow(() => ({ ...current, ...pickGame(saved.data) }), ['show']);
      setState({
        scoreHistory: saved.scoreHistory,
        statLog: saved.statLog,
        gameLog: saved.gameLog,
      });
    },
  });
  return true;
}

function pickGame(show: ShowDocument): Pick<ShowDocument, 'event' | 'opponent' | 'teamSide'> {
  return { event: show.event, opponent: show.opponent, teamSide: show.teamSide };
}
