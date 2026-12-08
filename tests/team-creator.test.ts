import { describe, expect, it } from 'vitest';
import { parseShow, serializeShow } from '../src/core/show-file.js';
import {
  defaultSeason,
  emptyTeamCreatorDetails,
  nextSeason,
  showForNewSeason,
  showFileNameFor,
  showFromCreator,
  suggestShortName,
  validateTeamCreator,
} from '../src/core/team-creator.js';

describe('team creator', () => {
  it('builds a complete show: team, roster, logo, media and a fresh score', () => {
    const show = showFromCreator({
      ...emptyTeamCreatorDetails('basketball'),
      name: '  Wildcats  ',
      shortName: 'WILD',
      primary: '#9a1b2f',
      secondary: '#ffffff',
      logo: '/art/logo.png',
      roster: '#,Name,Position\n3, Jordan Ellis, G\n24 Hannah Brooks C\n',
      media: ['/ads/a.png', '/ads/promo.mp4', '/ads/readme.txt'],
      imageSeconds: 8,
    });
    const team = show.team!.data!;
    expect(show.team!.kind).toBe('inline');
    expect(team).toMatchObject({
      name: 'Wildcats',
      shortName: 'WILD',
      sport: 'basketball',
      colors: { primary: '#9a1b2f', secondary: '#ffffff' },
      logo: { path: '/art/logo.png' },
    });
    expect(team.players.map((player) => [player.number, player.name, player.position])).toEqual([
      ['3', 'Jordan Ellis', 'G'],
      ['24', 'Hannah Brooks', 'C'],
    ]);
    const media = show.media.kind === 'inline' ? show.media.data : null;
    expect(media?.name).toBe('Wildcats Media');
    expect(media?.imageDurationSeconds).toBe(8);
    expect(media?.items.map((item) => [item.type, item.path])).toEqual([
      ['image', '/ads/a.png'],
      ['video', '/ads/promo.mp4'],
    ]);
    expect(show.event.score?.sport).toBe('basketball');
    expect(show.event.score?.home.name).toBe('Wildcats');
    expect(show.screens.length).toBeGreaterThan(0);
  });

  it('round-trips through the show file format', () => {
    const show = showFromCreator({
      ...emptyTeamCreatorDetails(),
      name: 'Eagles',
      roster: '7 Avery Chen OH',
      media: ['/shows/ads/a.png'],
    });
    const text = serializeShow(show, '/shows/Eagles.picta', 'posix');
    const parsed = parseShow(text);
    expect(parsed.ok).toBe(true);
  });

  it('suggests short names and safe file names', () => {
    expect(suggestShortName('Ninety Six Wildcats')).toBe('NSW');
    expect(suggestShortName('Eagles')).toBe('EAGL');
    expect(suggestShortName('  ')).toBe('');
    expect(showFileNameFor('A/B: "Varsity"')).toBe('AB Varsity.picta');
    expect(showFileNameFor('')).toBe('Team.picta');
  });

  it('stores a second media rotation only when it has items', () => {
    const details = { ...emptyTeamCreatorDetails(), name: 'Eagles', media: ['/a.png'] };
    expect(showFromCreator(details).media2).toBeUndefined();
    const show = showFromCreator({ ...details, media2: ['/b.png', '/c.mp4'] });
    expect(show.media2?.kind === 'inline' && show.media2.data.items.map((i) => i.path)).toEqual([
      '/b.png',
      '/c.mp4',
    ]);
    expect(parseShow(serializeShow(show, '/s/Eagles.picta', 'posix')).ok).toBe(true);
  });

  it('picks the season by sport and date', () => {
    expect(defaultSeason('volleyball', new Date(2026, 8, 1))).toBe('2026');
    expect(defaultSeason('basketball', new Date(2026, 10, 1))).toBe('2026–27');
    expect(defaultSeason('basketball', new Date(2027, 1, 1))).toBe('2026–27');
    expect(defaultSeason('basketball', new Date(2099, 9, 1))).toBe('2099–00');
    expect(nextSeason('2025')).toBe('2026');
    expect(nextSeason('2025–26')).toBe('2026–27');
    expect(nextSeason('2025-2026')).toBe('2026–2027');
    expect(nextSeason('Spring')).toBe('');
    expect(nextSeason(undefined)).toBe('');
  });

  it('names the file with the season and round-trips it', () => {
    expect(showFileNameFor('JV Volleyball', '2025')).toBe('JV Volleyball 2025.picta');
    expect(showFileNameFor('JV Volleyball 2025', '2025')).toBe('JV Volleyball 2025.picta');
    const show = showFromCreator({ ...emptyTeamCreatorDetails(), name: 'JV', season: '2025' });
    const parsed = parseShow(serializeShow(show, '/s/JV.picta', 'posix'));
    expect(parsed.ok && parsed.value.team?.data?.season).toBe('2025');
  });

  it('starts a new season with the same roster and a clean game', () => {
    const first = showFromCreator({
      ...emptyTeamCreatorDetails(),
      name: 'JV Volleyball',
      season: '2025',
      roster: '7 Avery Chen OH',
      media: ['/a.png'],
    });
    first.event.stats = { someone: { kills: 4 } };
    const next = showForNewSeason(first, '2026');
    const team = next.team!.data!;
    expect(team.season).toBe('2026');
    expect(team.id).not.toBe(first.team!.data!.id);
    expect(team.players.map((player) => player.name)).toEqual(['Avery Chen']);
    expect(team.players[0]!.id).toBe(first.team!.data!.players[0]!.id);
    expect(next.event.stats).toEqual({});
    expect(next.media).toBe(first.media);
    expect(first.team!.data!.season).toBe('2025');
    expect(showForNewSeason(first, '  ').team!.data!.season).toBeUndefined();
  });

  it('requires a name and an image logo', () => {
    expect(validateTeamCreator(emptyTeamCreatorDetails()).name).toBeTruthy();
    expect(
      validateTeamCreator({ ...emptyTeamCreatorDetails(), name: 'X', logo: '/a.mp4' }).logo,
    ).toBeTruthy();
    expect(validateTeamCreator({ ...emptyTeamCreatorDetails(), name: 'X' })).toEqual({});
  });
});
