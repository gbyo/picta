/** Pure, operator-driven basketball score state. */

import type { BasketballScoreState, ScoreSide, ScoreTeamState } from './domain.js';

export type BasketballAction =
  /** A made basket or free throw for a side. */
  | { type: 'score'; side: ScoreSide; points: 1 | 2 | 3 }
  /** Correction of a side's points. */
  | { type: 'points'; side: ScoreSide; delta: number }
  | { type: 'foul'; side: ScoreSide; delta: 1 | -1 }
  /** Use (-1) or give back (+1) a timeout. */
  | { type: 'timeout'; side: ScoreSide; delta: 1 | -1 }
  | { type: 'possession'; side: ScoreSide | null }
  /** Move to the next period; team fouls start again at zero. */
  | { type: 'next-period' }
  | { type: 'period'; value: number }
  | { type: 'regulation-periods'; value: 2 | 4 }
  | { type: 'bonus-fouls'; value: number }
  | { type: 'timeouts-per-game'; value: number }
  | { type: 'swap-sides' }
  | { type: 'team-name'; side: ScoreSide; value: string }
  | { type: 'team-color'; side: ScoreSide; value: string }
  | { type: 'reset' };

const MAX_POINTS = 999;
const MAX_PERIOD = 20;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function cloneBasketball(score: BasketballScoreState): BasketballScoreState {
  return { ...score, home: { ...score.home }, away: { ...score.away } };
}

export function defaultBasketballScore(
  home: ScoreTeamState = { name: 'Home', primaryColor: '#20242b' },
  away: ScoreTeamState = { name: 'Opponent', primaryColor: '#4b5563' },
): BasketballScoreState {
  return {
    sport: 'basketball',
    home: { ...home },
    away: { ...away },
    homePoints: 0,
    awayPoints: 0,
    period: 1,
    regulationPeriods: 4,
    possession: null,
    homeFouls: 0,
    awayFouls: 0,
    bonusFouls: 5,
    homeTimeouts: 5,
    awayTimeouts: 5,
    timeoutsPerGame: 5,
  };
}

const pointsKey = (side: ScoreSide) => (side === 'home' ? 'homePoints' : 'awayPoints');
const foulsKey = (side: ScoreSide) => (side === 'home' ? 'homeFouls' : 'awayFouls');
const timeoutsKey = (side: ScoreSide) => (side === 'home' ? 'homeTimeouts' : 'awayTimeouts');

export function isOvertime(score: BasketballScoreState): boolean {
  return score.period > score.regulationPeriods;
}

/** "Q1"…"Q4", "H1"/"H2", then "OT", "2OT", … */
export function periodLabel(score: BasketballScoreState): string {
  if (isOvertime(score)) {
    const overtime = score.period - score.regulationPeriods;
    return overtime === 1 ? 'OT' : `${overtime}OT`;
  }
  return `${score.regulationPeriods === 2 ? 'H' : 'Q'}${score.period}`;
}

/** True when `side` shoots bonus free throws, i.e. the other side is at the limit. */
export function inBonus(score: BasketballScoreState, side: ScoreSide): boolean {
  const other = side === 'home' ? 'away' : 'home';
  return score[foulsKey(other)] >= score.bonusFouls;
}

export function reduceBasketball(
  state: BasketballScoreState,
  action: BasketballAction,
): BasketballScoreState {
  const score = cloneBasketball(state);
  switch (action.type) {
    case 'score':
      score[pointsKey(action.side)] = clamp(
        score[pointsKey(action.side)] + action.points,
        0,
        MAX_POINTS,
      );
      return score;
    case 'points': {
      const next = clamp(score[pointsKey(action.side)] + action.delta, 0, MAX_POINTS);
      if (next === score[pointsKey(action.side)]) return state;
      score[pointsKey(action.side)] = next;
      return score;
    }
    case 'foul': {
      const next = clamp(score[foulsKey(action.side)] + action.delta, 0, 99);
      if (next === score[foulsKey(action.side)]) return state;
      score[foulsKey(action.side)] = next;
      return score;
    }
    case 'timeout': {
      const next = clamp(score[timeoutsKey(action.side)] + action.delta, 0, score.timeoutsPerGame);
      if (next === score[timeoutsKey(action.side)]) return state;
      score[timeoutsKey(action.side)] = next;
      return score;
    }
    case 'possession':
      if (score.possession === action.side) return state;
      score.possession = action.side;
      return score;
    case 'next-period':
      if (score.period >= MAX_PERIOD) return state;
      score.period += 1;
      score.homeFouls = 0;
      score.awayFouls = 0;
      return score;
    case 'period': {
      const next = clamp(action.value, 1, MAX_PERIOD);
      if (next === score.period) return state;
      score.period = next;
      return score;
    }
    case 'regulation-periods':
      score.regulationPeriods = action.value;
      return score;
    case 'bonus-fouls':
      score.bonusFouls = clamp(action.value, 1, 99);
      return score;
    case 'timeouts-per-game':
      score.timeoutsPerGame = clamp(action.value, 0, 20);
      score.homeTimeouts = Math.min(score.homeTimeouts, score.timeoutsPerGame);
      score.awayTimeouts = Math.min(score.awayTimeouts, score.timeoutsPerGame);
      return score;
    case 'swap-sides':
      return {
        ...score,
        home: score.away,
        away: score.home,
        homePoints: score.awayPoints,
        awayPoints: score.homePoints,
        homeFouls: score.awayFouls,
        awayFouls: score.homeFouls,
        homeTimeouts: score.awayTimeouts,
        awayTimeouts: score.homeTimeouts,
        possession:
          score.possession === 'home' ? 'away' : score.possession === 'away' ? 'home' : null,
      };
    case 'team-name':
      score[action.side] = {
        ...score[action.side],
        name: action.value.trim() || (action.side === 'home' ? 'Home' : 'Opponent'),
      };
      return score;
    case 'team-color':
      score[action.side] = { ...score[action.side], primaryColor: action.value };
      return score;
    case 'reset':
      return {
        ...defaultBasketballScore(score.home, score.away),
        regulationPeriods: score.regulationPeriods,
        bonusFouls: score.bonusFouls,
        timeoutsPerGame: score.timeoutsPerGame,
        homeTimeouts: score.timeoutsPerGame,
        awayTimeouts: score.timeoutsPerGame,
      };
  }
}

/** Describe a change in operator language so Undo can say what it reverses. */
export function describeBasketballChange(
  before: BasketballScoreState,
  after: BasketballScoreState,
): string {
  if (
    before.home.name === after.away.name &&
    before.away.name === after.home.name &&
    before.home.name !== before.away.name
  )
    return 'Swap sides';
  if (after.period !== before.period)
    return after.period === 1 && after.homePoints === 0 && after.awayPoints === 0
      ? 'Reset game'
      : `Period → ${periodLabel(after)}`;
  for (const side of ['home', 'away'] as const) {
    const name = after[side].name;
    const points = after[pointsKey(side)] - before[pointsKey(side)];
    if (points !== 0)
      return `${name} ${points > 0 ? '+' : '−'}${Math.abs(points)} (${after.homePoints}–${after.awayPoints})`;
    const fouls = after[foulsKey(side)] - before[foulsKey(side)];
    if (fouls !== 0)
      return `${name} team foul ${fouls > 0 ? '+' : '−'}${Math.abs(fouls)} (${after[foulsKey(side)]})`;
    const timeouts = after[timeoutsKey(side)] - before[timeoutsKey(side)];
    if (timeouts !== 0) return timeouts < 0 ? `${name} timeout` : `${name} timeout given back`;
  }
  if (before.possession !== after.possession)
    return after.possession ? `Possession → ${after[after.possession].name}` : 'Clear possession';
  if (before.home.name !== after.home.name || before.away.name !== after.away.name)
    return 'Team name';
  if (
    before.home.primaryColor !== after.home.primaryColor ||
    before.away.primaryColor !== after.away.primaryColor
  )
    return 'Team colour';
  return 'Score change';
}
