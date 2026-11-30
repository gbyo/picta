import { describe, expect, it } from 'vitest';
import type { Team } from '../src/core/domain.js';
import {
  defaultStarterCount,
  lineupCues,
  lineupSteps,
  lineupSummary,
  moveInIntroOrder,
} from '../src/core/lineup-run.js';

function team(overrides: Partial<Team> = {}): Team {
  return {
    version: 2,
    id: 't',
    name: 'Wildcats',
    sport: 'volleyball',
    colors: { primary: '#000000', secondary: '#ffffff' },
    players: [
      { id: 'a', number: '3', name: 'Ada', media: { introVideo: { path: '/a.mp4' } } },
      { id: 'b', number: '7', name: 'Bea', media: {} },
      {
        id: 'c',
        number: '9',
        name: 'Cleo',
        media: { introVideo: { path: '/c.mp4', missing: true } },
      },
    ],
    groups: [],
    introOrder: ['b', 'a', 'c', 'gone'],
    opener: { path: '/open.mp4' },
    closer: { path: '/close.mp4', missing: true },
    ...overrides,
  };
}

describe('starting lineup', () => {
  it('introduces starters in intro order between the opener and closer, skipping missing files', () => {
    const steps = lineupSteps(team());
    expect(steps.map((step) => (step.kind === 'player' ? step.player.id : step.kind))).toEqual([
      'opener',
      'b',
      'a',
      'c',
    ]);
    expect(steps.slice(1).map((step) => step.kind === 'player' && step.presentation)).toEqual([
      'card',
      'video',
      'card',
    ]);
  });

  it('gives each intro video the player card as a fallback', () => {
    const { opener: _opener, ...withoutOpener } = team();
    const cues = lineupCues(
      { ...withoutOpener, introOrder: ['b', 'a', 'c'] },
      { stats: {}, liveGroups: {} },
      'program',
    );
    expect(cues.map((cue) => cue.type)).toEqual(['player-card', 'video', 'player-card']);
    const video = cues[1]!;
    expect(video).toMatchObject({
      type: 'video',
      path: '/a.mp4',
      fallback: { type: 'player-card', playerId: 'a' },
    });
  });

  it('marks the opener and closer', () => {
    const cues = lineupCues(
      team({ closer: { path: '/close.mp4' } }),
      { stats: {}, liveGroups: {} },
      'full-board',
    );
    expect(cues[0]).toMatchObject({ type: 'video', role: 'opener', target: 'full-board' });
    expect(cues.at(-1)).toMatchObject({ type: 'video', role: 'closer' });
  });

  it('summarises what is ready', () => {
    expect(lineupSummary(team())).toMatchObject({
      players: 3,
      videos: 1,
      missingVideos: 1,
      opener: true,
      closer: false,
      missingCloser: true,
    });
  });

  it('reorders and knows the usual starter counts', () => {
    expect(moveInIntroOrder(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveInIntroOrder(['a', 'b', 'c'], 0, 9)).toEqual(['b', 'c', 'a']);
    expect(defaultStarterCount('volleyball')).toBe(6);
    expect(defaultStarterCount('basketball')).toBe(5);
  });
});

describe('team media', () => {
  it('covers the logo, opener and closer and marks presence both ways', async () => {
    const { teamMediaPaths, withTeamMediaPresence } = await import('../src/core/teams.js');
    const base = team({ logo: { path: '/logo.png' } });
    expect(teamMediaPaths(base)).toEqual(
      expect.arrayContaining(['/a.mp4', '/c.mp4', '/logo.png', '/open.mp4', '/close.mp4']),
    );
    const checked = withTeamMediaPresence(base, new Set(['/a.mp4', '/close.mp4', '/logo.png']));
    expect(checked.opener).toEqual({ path: '/open.mp4', missing: true });
    expect(checked.closer).toEqual({ path: '/close.mp4' });
    expect(checked.logo).toEqual({ path: '/logo.png' });
    expect(checked.players[0]!.media.introVideo).toEqual({ path: '/a.mp4' });
    expect(checked.players[2]!.media.introVideo).toEqual({ path: '/c.mp4', missing: true });
  });
});
