import { describe, expect, it } from 'vitest';
import {
  defaultBasketballScore,
  describeBasketballChange,
  inBonus,
  periodLabel,
  reduceBasketball,
  type BasketballAction,
} from '../src/core/basketball.js';
import {
  basketballPlayerFoul,
  basketballPlayerScore,
  basketballPlayerStat,
  basketballTeamAction,
  emptyGameLog,
  lastGameEntry,
  undoGame,
  type BasketballGame,
} from '../src/core/game-log.js';
import { sportDefinition } from '../src/core/sports.js';

const run = (...actions: BasketballAction[]) =>
  actions.reduce(reduceBasketball, defaultBasketballScore());

describe('basketball score', () => {
  it('scores, corrects and never goes below zero', () => {
    const score = run(
      { type: 'score', side: 'home', points: 3 },
      { type: 'score', side: 'away', points: 2 },
      { type: 'points', side: 'away', delta: -5 },
    );
    expect(score).toMatchObject({ homePoints: 3, awayPoints: 0 });
  });

  it('labels quarters, halves and overtimes', () => {
    expect(periodLabel(run())).toBe('Q1');
    expect(periodLabel(run({ type: 'period', value: 5 }))).toBe('OT');
    expect(periodLabel(run({ type: 'period', value: 7 }))).toBe('3OT');
    expect(
      periodLabel(run({ type: 'regulation-periods', value: 2 }, { type: 'period', value: 2 })),
    ).toBe('H2');
  });

  it('resets team fouls each period and shows the bonus', () => {
    const fouls = Array.from({ length: 5 }, () => ({
      type: 'foul' as const,
      side: 'away' as const,
      delta: 1 as const,
    }));
    const score = run(...fouls);
    expect(inBonus(score, 'home')).toBe(true);
    expect(inBonus(score, 'away')).toBe(false);
    const next = reduceBasketball(score, { type: 'next-period' });
    expect(next).toMatchObject({ period: 2, awayFouls: 0 });
    expect(inBonus(next, 'home')).toBe(false);
  });

  it('keeps timeouts between zero and the per-game allowance', () => {
    let score = run({ type: 'timeout', side: 'home', delta: 1 });
    expect(score.homeTimeouts).toBe(5);
    score = reduceBasketball(score, { type: 'timeouts-per-game', value: 3 });
    expect(score.homeTimeouts).toBe(3);
    for (let i = 0; i < 5; i += 1)
      score = reduceBasketball(score, { type: 'timeout', side: 'home', delta: -1 });
    expect(score.homeTimeouts).toBe(0);
  });

  it('swaps every per-side value and resets to a new game', () => {
    const score = run(
      { type: 'score', side: 'home', points: 2 },
      { type: 'foul', side: 'home', delta: 1 },
      { type: 'possession', side: 'home' },
      { type: 'swap-sides' },
    );
    expect(score).toMatchObject({ awayPoints: 2, awayFouls: 1, possession: 'away' });
    expect(score.away.name).toBe('Home');
    const reset = reduceBasketball(score, { type: 'reset' });
    expect(reset).toMatchObject({ homePoints: 0, awayPoints: 0, period: 1, possession: null });
    expect(reset.away.name).toBe('Home');
  });

  it('describes changes for Undo', () => {
    const before = run();
    expect(describeBasketballChange(before, run({ type: 'score', side: 'home', points: 3 }))).toBe(
      'Home +3 (3–0)',
    );
    expect(describeBasketballChange(before, run({ type: 'next-period' }))).toBe('Period → Q2');
    expect(
      describeBasketballChange(before, run({ type: 'timeout', side: 'away', delta: -1 })),
    ).toBe('Opponent timeout');
  });
});

describe('basketball game log', () => {
  const definition = sportDefinition('basketball');
  const ana = { id: 'p1', number: '3', name: 'Ana' };
  const start: BasketballGame = { score: defaultBasketballScore(), stats: {} };

  it('records a player basket and the team score as one undo step', () => {
    let change = basketballPlayerScore(definition, start, emptyGameLog(), ana, 'home', 3);
    change = basketballPlayerScore(definition, change.game, change.log, ana, 'home', 2);
    expect(change.game.stats['p1']?.['points']).toBe(5);
    expect(change.game.score.homePoints).toBe(5);
    expect(lastGameEntry(change.log)?.label).toBe('#3 Ana +2 (5–0)');
    const undone = undoGame(change.game, change.log);
    expect(undone.game.stats['p1']?.['points']).toBe(3);
    expect(undone.game.score.homePoints).toBe(3);
    const empty = undoGame(undone.game, undone.log);
    expect(empty.game.stats['p1']).toBeUndefined();
    expect(empty.game.score.homePoints).toBe(0);
  });

  it('takes back no more than the player scored', () => {
    const scored = basketballPlayerScore(definition, start, emptyGameLog(), ana, 'home', 1);
    const team = basketballTeamAction(scored.game, scored.log, {
      type: 'score',
      side: 'home',
      points: 2,
    });
    const corrected = basketballPlayerScore(definition, team.game, team.log, ana, 'home', -3);
    expect(corrected.game.stats['p1']?.['points']).toBe(0);
    expect(corrected.game.score.homePoints).toBe(2);
  });

  it('records a personal foul and the team foul together', () => {
    const fouled = basketballPlayerFoul(definition, start, emptyGameLog(), ana, 'away');
    expect(fouled.game.stats['p1']?.['fouls']).toBe(1);
    expect(fouled.game.score.awayFouls).toBe(1);
    const undone = undoGame(fouled.game, fouled.log);
    expect(undone.game.score.awayFouls).toBe(0);
    expect(undone.game.stats['p1']).toBeUndefined();
    expect(basketballPlayerFoul(definition, start, emptyGameLog(), ana, 'away', -1).changed).toBe(
      false,
    );
  });

  it('interleaves team and player changes in one history', () => {
    let change = basketballPlayerStat(definition, start, emptyGameLog(), ana, 'rebounds', 1);
    change = basketballTeamAction(change.game, change.log, { type: 'next-period' });
    change = undoGame(change.game, change.log);
    expect(change.game.score.period).toBe(1);
    expect(change.game.stats['p1']?.['rebounds']).toBe(1);
    change = undoGame(change.game, change.log);
    expect(change.game.stats['p1']).toBeUndefined();
  });
});
