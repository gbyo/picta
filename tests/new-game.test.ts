import { describe, expect, it } from 'vitest';
import type {
  BasketballScoreState,
  ShowDocument,
  VolleyballScoreState,
} from '../src/core/domain.js';
import { cleanQuickOpponent, newGameDefaults, startNewGame } from '../src/core/new-game.js';
import { defaultScore } from '../src/core/score.js';
import { defaultShowDocument, parseShow, serializeShow } from '../src/core/show-file.js';
import { createTeam } from '../src/core/teams.js';

function showFor(sport: 'volleyball' | 'basketball'): ShowDocument {
  const team = createTeam('Wildcats', sport, '#0f6b46', '#ffffff', 'team');
  return {
    ...defaultShowDocument(),
    team: { kind: 'inline', data: team },
    event: {
      stats: { p1: { kills: 3 } },
      liveGroups: { 'on-court': [] },
      score: defaultScore(sport, team),
    },
  };
}

describe('new game', () => {
  it('starts a volleyball game against a Quick Opponent on the chosen side', () => {
    const show = showFor('volleyball');
    show.event.score = {
      ...(show.event.score as VolleyballScoreState),
      homeSets: 2,
      homePoints: 14,
      matchFormat: 'best-of-3',
    };
    const next = startNewGame(show, {
      opponent: { name: '  Eagles ', shortName: ' EAG ', color: '#9a1b2f' },
      teamSide: 'away',
    });
    expect(next.teamSide).toBe('away');
    expect(next.opponent).toEqual({
      kind: 'quick',
      opponent: { name: 'Eagles', shortName: 'EAG', color: '#9a1b2f' },
    });
    expect(next.event.stats).toEqual({});
    expect(next.event.liveGroups).toEqual({});
    expect(next.event.score).toMatchObject({
      sport: 'volleyball',
      home: { name: 'Eagles', primaryColor: '#9a1b2f' },
      away: { name: 'Wildcats' },
      homeSets: 0,
      homePoints: 0,
      matchFormat: 'best-of-3',
    });
    expect(next.team).toBe(show.team);
    expect(next.screens).toBe(show.screens);
    expect(next.media).toBe(show.media);
  });

  it('keeps basketball periods, bonus and timeout settings', () => {
    const show = showFor('basketball');
    show.event.score = {
      ...(show.event.score as BasketballScoreState),
      regulationPeriods: 2,
      bonusFouls: 7,
      timeoutsPerGame: 3,
      homeTimeouts: 0,
      homePoints: 60,
      period: 3,
    };
    const next = startNewGame(show, {
      opponent: { name: 'Hornets', color: '#222222' },
      teamSide: 'home',
    });
    expect(next.event.score).toMatchObject({
      sport: 'basketball',
      homePoints: 0,
      period: 1,
      regulationPeriods: 2,
      bonusFouls: 7,
      timeoutsPerGame: 3,
      homeTimeouts: 3,
      awayTimeouts: 3,
      away: { name: 'Hornets' },
    });
  });

  it('ignores a blank opponent and repairs a bad colour', () => {
    const show = showFor('volleyball');
    expect(
      startNewGame(show, { opponent: { name: '  ', color: '#000000' }, teamSide: 'home' }),
    ).toBe(show);
    expect(cleanQuickOpponent({ name: 'X', color: 'red', shortName: '' })).toEqual({
      name: 'X',
      color: '#4b5563',
    });
  });

  it('offers the current opponent and side as defaults and saves as v4', () => {
    const show = startNewGame(showFor('volleyball'), {
      opponent: { name: 'Eagles', color: '#9a1b2f' },
      teamSide: 'away',
    });
    expect(newGameDefaults(show)).toEqual({
      opponent: { name: 'Eagles', color: '#9a1b2f' },
      teamSide: 'away',
    });
    const parsed = parseShow(serializeShow(show, '/shows/g.picta', 'posix'));
    expect(parsed.ok && parsed.value.teamSide).toBe('away');
    expect(parsed.ok && parsed.value.opponent).toEqual(show.opponent);
  });
});
