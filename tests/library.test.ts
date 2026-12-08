import { describe, expect, it } from 'vitest';
import type { MediaResource, ShowDocument } from '../src/core/domain.js';
import {
  entryFromShow,
  groupBySeason,
  LIBRARY_LIMIT,
  markOpened,
  parseLibrary,
  removeEntry,
  setPinned,
  upsertEntry,
  visibleEntries,
  type LibraryEntry,
} from '../src/core/library.js';
import { defaultMediaSet, appendMedia } from '../src/core/media.js';
import { defaultShowDocument } from '../src/core/show-file.js';
import { addPlayer, createTeam, makePlayer } from '../src/core/teams.js';

function teamShow(): ShowDocument {
  let team = createTeam('Wildcats', 'basketball', '#1b4b36', '#f2b705', 'team');
  team = { ...team, shortName: 'WILD', logo: { path: '/art/logo.png' } };
  team = addPlayer(team, makePlayer('3', 'Jordan Ellis', 'G'));
  return {
    ...defaultShowDocument(),
    media: { kind: 'inline', data: appendMedia(defaultMediaSet(), ['/ads/a.png', '/ads/b.mp4']) },
    team: { kind: 'inline', data: team },
  };
}

const entry = (path: string, patch: Partial<LibraryEntry> = {}): LibraryEntry => ({
  path,
  name: path,
  sport: 'volleyball',
  colors: { primary: '#111111', secondary: '#ffffff' },
  players: 0,
  media: 0,
  pinned: false,
  addedAt: 0,
  lastOpenedAt: null,
  ...patch,
});

describe('team library', () => {
  it('describes a show by its team', () => {
    const result = entryFromShow('/shows/Wildcats.picta', teamShow(), 'posix', 100);
    expect(result).toEqual({
      path: '/shows/Wildcats.picta',
      name: 'Wildcats',
      shortName: 'WILD',
      sport: 'basketball',
      colors: { primary: '#1b4b36', secondary: '#f2b705' },
      logo: '/art/logo.png',
      players: 1,
      media: 2,
      pinned: false,
      addedAt: 100,
      lastOpenedAt: null,
    });
  });

  it('falls back to the file name for a show without a team', () => {
    const result = entryFromShow('/shows/Senior Night.picta', defaultShowDocument(), 'posix', 1);
    expect(result.name).toBe('Senior Night');
    expect(result.sport).toBeNull();
    expect(result.logo).toBeUndefined();
  });

  it('counts a second media pool when the show has one', () => {
    const show = {
      ...teamShow(),
      media2: {
        kind: 'inline',
        data: appendMedia(defaultMediaSet(), ['/ads/c.png']),
      } satisfies MediaResource,
    };
    expect(entryFromShow('/s.picta', show, 'posix', 1).media2).toBe(1);
    expect(entryFromShow('/s.picta', teamShow(), 'posix', 1).media2).toBeUndefined();
  });

  it('keeps pin and history when an entry is refreshed', () => {
    const previous = entry('/s.picta', { pinned: true, addedAt: 5, lastOpenedAt: 9 });
    const refreshed = entryFromShow('/s.picta', teamShow(), 'posix', 100, previous);
    expect(refreshed).toMatchObject({ pinned: true, addedAt: 5, lastOpenedAt: 9 });
  });

  it('upserts by path, newest first, and removes, pins and marks opened', () => {
    let list = upsertEntry([], entry('/a.picta'));
    list = upsertEntry(list, entry('/b.picta'));
    list = upsertEntry(list, entry('/a.picta', { name: 'A2' }));
    expect(list.map((item) => item.name)).toEqual(['A2', '/b.picta']);
    list = setPinned(list, '/b.picta', true);
    list = markOpened(list, '/a.picta', 42);
    expect(list.find((item) => item.path === '/b.picta')?.pinned).toBe(true);
    expect(list.find((item) => item.path === '/a.picta')?.lastOpenedAt).toBe(42);
    expect(removeEntry(list, '/a.picta').map((item) => item.path)).toEqual(['/b.picta']);
  });

  it('drops the least recently used unpinned entries beyond the limit', () => {
    let list: LibraryEntry[] = [entry('/pinned.picta', { pinned: true, addedAt: -1 })];
    for (let i = 0; i < LIBRARY_LIMIT; i += 1)
      list = upsertEntry(list, entry(`/t${i}.picta`, { addedAt: i }));
    expect(list).toHaveLength(LIBRARY_LIMIT);
    expect(list.some((item) => item.path === '/pinned.picta')).toBe(true);
    expect(list.some((item) => item.path === '/t0.picta')).toBe(false);
  });

  it('sorts pinned first, then most recently used, and filters', () => {
    const list = [
      entry('/old.picta', { name: 'Old Eagles', lastOpenedAt: 1 }),
      entry('/new.picta', { name: 'New Hawks', lastOpenedAt: 9, sport: 'basketball' }),
      entry('/pin.picta', { name: 'Pinned Wildcats', pinned: true, lastOpenedAt: 0 }),
    ];
    expect(visibleEntries(list).map((item) => item.path)).toEqual([
      '/pin.picta',
      '/new.picta',
      '/old.picta',
    ]);
    expect(visibleEntries(list, { sport: 'basketball' }).map((item) => item.path)).toEqual([
      '/new.picta',
    ]);
    expect(visibleEntries(list, { query: 'eag' }).map((item) => item.path)).toEqual(['/old.picta']);
  });

  it('records, searches and groups by season, newest first', () => {
    const team = { ...teamShow().team!.data!, season: '2025–26' };
    const show = { ...teamShow(), team: { kind: 'inline' as const, data: team } };
    expect(entryFromShow('/s.picta', show, 'posix', 1).season).toBe('2025–26');
    const list = [
      entry('/a.picta', { name: 'JV Volleyball', season: '2024' }),
      entry('/b.picta', { name: 'JV Volleyball', season: '2025–26' }),
      entry('/c.picta', { name: 'Old Team' }),
      entry('/d.picta', { name: 'JV Volleyball', season: '2025' }),
    ];
    expect(groupBySeason(list).map((group) => group.season)).toEqual([
      '2025–26',
      '2025',
      '2024',
      null,
    ]);
    expect(
      visibleEntries(list, { query: '2025' })
        .map((item) => item.path)
        .sort(),
    ).toEqual(['/b.picta', '/d.picta']);
  });

  it('parses stored entries defensively', () => {
    const parsed = parseLibrary([
      { path: '/a.picta', name: 'A', sport: 'hockey', colors: { primary: 'red' }, players: -3 },
      { path: '/a.picta', name: 'Duplicate' },
      { path: '/b.pictateam', name: 'Not a show' },
      { name: 'No path' },
      'junk',
      {
        path: '/c.picta',
        name: 'C',
        sport: 'volleyball',
        shortName: 'CCC',
        logo: '/c.png',
        pinned: true,
        media: 3,
        media2: 2,
        addedAt: 7,
        lastOpenedAt: 8,
      },
    ]);
    expect(parsed.map((item) => item.path)).toEqual(['/a.picta', '/c.picta']);
    expect(parsed[0]).toMatchObject({ sport: null, players: 0, colors: { primary: '#374151' } });
    expect(parsed[1]).toMatchObject({
      shortName: 'CCC',
      logo: '/c.png',
      pinned: true,
      media: 3,
      media2: 2,
      lastOpenedAt: 8,
    });
    expect(parseLibrary(null)).toEqual([]);
  });
});
