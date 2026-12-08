import { describe, expect, it } from 'vitest';
import { parseShow, serializeShow } from '../src/core/show-file.js';
import {
  emptyTeamCreatorDetails,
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

  it('requires a name and an image logo', () => {
    expect(validateTeamCreator(emptyTeamCreatorDetails()).name).toBeTruthy();
    expect(
      validateTeamCreator({ ...emptyTeamCreatorDetails(), name: 'X', logo: '/a.mp4' }).logo,
    ).toBeTruthy();
    expect(validateTeamCreator({ ...emptyTeamCreatorDetails(), name: 'X' })).toEqual({});
  });
});
