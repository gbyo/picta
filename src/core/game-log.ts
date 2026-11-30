/**
 * One undo history for a game's score and player statistics.
 *
 * A basketball basket by #12 changes the player's points and the team score in
 * one step, so Undo must reverse both together. Each entry stores the values
 * it replaced (the whole small score object and the raw counters of each
 * player it touched), never an inverse.
 */

import type { BasketballScoreState, Player, RawPlayerStats, ScoreSide } from './domain.js';
import { describeBasketballChange, reduceBasketball, type BasketballAction } from './basketball.js';
import { emptyRawStats, recordStat, type SportDefinition } from './sports.js';
import type { StatsByPlayer } from './stat-log.js';

export interface BasketballGame {
  score: BasketballScoreState;
  stats: StatsByPlayer;
}

export interface GameEntry {
  label: string;
  /** The score before the change, when the change touched it. */
  score?: BasketballScoreState;
  /** Each touched player's counters before the change; null when absent. */
  stats?: Record<string, RawPlayerStats | null>;
  at: number;
}

export interface GameLog {
  entries: GameEntry[];
}

export const GAME_LOG_LIMIT = 100;

export interface GameChange {
  game: BasketballGame;
  log: GameLog;
  changed: boolean;
}

export function emptyGameLog(): GameLog {
  return { entries: [] };
}

function push(log: GameLog, entry: GameEntry): GameLog {
  return { entries: [...log.entries.slice(-(GAME_LOG_LIMIT - 1)), entry] };
}

function unchanged(game: BasketballGame, log: GameLog): GameChange {
  return { game, log, changed: false };
}

const playerLabel = (player: Pick<Player, 'number' | 'name'>) =>
  player.number ? `#${player.number} ${player.name}` : player.name;

/** A team-level change: points correction, team foul, timeout, period, … */
export function basketballTeamAction(
  game: BasketballGame,
  log: GameLog,
  action: BasketballAction,
  at = Date.now(),
): GameChange {
  const score = reduceBasketball(game.score, action);
  if (score === game.score) return unchanged(game, log);
  return {
    game: { ...game, score },
    log: push(log, { label: describeBasketballChange(game.score, score), score: game.score, at }),
    changed: true,
  };
}

/**
 * A player's made basket or free throw (positive) or its correction
 * (negative): player points and team score change together.
 */
export function basketballPlayerScore(
  definition: SportDefinition,
  game: BasketballGame,
  log: GameLog,
  player: Pick<Player, 'id' | 'number' | 'name'>,
  side: ScoreSide,
  points: 1 | 2 | 3 | -1 | -2 | -3,
  at = Date.now(),
): GameChange {
  const before = game.stats[player.id];
  const raw = before ?? emptyRawStats(definition);
  // Never take more off the team than the player had scored.
  const delta = points < 0 ? -Math.min(-points, raw['points'] ?? 0) : points;
  if (delta === 0) return unchanged(game, log);
  const stats = recordStat(definition, raw, 'points', delta);
  const score = reduceBasketball(game.score, { type: 'points', side, delta });
  const sign = delta > 0 ? '+' : '−';
  return {
    game: { score, stats: { ...game.stats, [player.id]: stats } },
    log: push(log, {
      label: `${playerLabel(player)} ${sign}${Math.abs(delta)} (${score.homePoints}–${score.awayPoints})`,
      score: game.score,
      stats: { [player.id]: before ? { ...before } : null },
      at,
    }),
    changed: true,
  };
}

/**
 * A personal foul (+1) or its correction (−1): the player's fouls and the
 * team fouls of the current period change together.
 */
export function basketballPlayerFoul(
  definition: SportDefinition,
  game: BasketballGame,
  log: GameLog,
  player: Pick<Player, 'id' | 'number' | 'name'>,
  side: ScoreSide,
  delta: 1 | -1 = 1,
  at = Date.now(),
): GameChange {
  const before = game.stats[player.id];
  const raw = before ?? emptyRawStats(definition);
  if (delta < 0 && (raw['fouls'] ?? 0) === 0) return unchanged(game, log);
  const stats = recordStat(definition, raw, 'fouls', delta);
  const score = reduceBasketball(game.score, { type: 'foul', side, delta });
  return {
    game: { score, stats: { ...game.stats, [player.id]: stats } },
    log: push(log, {
      label: `${playerLabel(player)} foul ${delta > 0 ? '+1' : '−1'} (${stats['fouls'] ?? 0})`,
      score: game.score,
      stats: { [player.id]: before ? { ...before } : null },
      at,
    }),
    changed: true,
  };
}

/** One player counter that does not touch the score (rebound, assist, …). */
export function basketballPlayerStat(
  definition: SportDefinition,
  game: BasketballGame,
  log: GameLog,
  player: Pick<Player, 'id' | 'number' | 'name'>,
  statId: string,
  delta: 1 | -1,
  at = Date.now(),
): GameChange {
  const before = game.stats[player.id];
  const raw = before ?? emptyRawStats(definition);
  const stats = recordStat(definition, raw, statId, delta);
  if ((stats[statId] ?? 0) === (raw[statId] ?? 0)) return unchanged(game, log);
  const label = definition.stats.find((item) => item.id === statId)?.label ?? statId;
  return {
    game: { ...game, stats: { ...game.stats, [player.id]: stats } },
    log: push(log, {
      label: `${playerLabel(player)} ${label} ${delta > 0 ? '+1' : '−1'}`,
      stats: { [player.id]: before ? { ...before } : null },
      at,
    }),
    changed: true,
  };
}

/** Reverse the most recent entry, score and players together. */
export function undoGame(game: BasketballGame, log: GameLog): GameChange {
  const entry = log.entries.at(-1);
  if (!entry) return unchanged(game, log);
  const stats = { ...game.stats };
  for (const [playerId, before] of Object.entries(entry.stats ?? {})) {
    if (before) stats[playerId] = { ...before };
    else delete stats[playerId];
  }
  return {
    game: { score: entry.score ?? game.score, stats },
    log: { entries: log.entries.slice(0, -1) },
    changed: true,
  };
}

export function lastGameEntry(log: GameLog): GameEntry | null {
  return log.entries.at(-1) ?? null;
}
