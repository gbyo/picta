import { describe, expect, it } from 'vitest';
import type { MediaSet, ShowDocument, Team } from '../src/core/domain.js';
import { resolveShowPaths, defaultShowDocument, parseShow } from '../src/core/show-file.js';
import {
  exportFolderName,
  formatBytes,
  planShowExport,
  safeFileName,
  serializeExportedShow,
} from '../src/core/show-export.js';
import { isAbsolutePath, type PathStyle } from '../src/core/paths.js';
import { teamMediaPaths } from '../src/core/teams.js';

type Loose<T> = { [K in keyof T]?: T[K] | undefined };

/** Spread `overrides` over `base`, dropping keys set to undefined. */
function merge<T extends object>(base: T, overrides: Loose<T>): T {
  const merged: Record<string, unknown> = { ...base, ...overrides };
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  return merged as T;
}

function team(overrides: Loose<Team> = {}): Team {
  return merge<Team>(
    {
      version: 2,
      id: 't',
      name: 'Wildcats',
      sport: 'volleyball',
      colors: { primary: '#004b32', secondary: '#ffffff' },
      players: [
        { id: 'p1', number: '1', name: 'Ada', media: { photo: { path: '/photos/ada.jpg' } } },
        {
          id: 'p2',
          number: '2',
          name: 'Bea',
          media: {
            photo: { path: '/other/ada.jpg' },
            introVideo: { path: '/videos/bea.mp4', missing: true },
          },
        },
      ],
      groups: [],
      introOrder: ['p1', 'p2'],
      logo: { path: '/brand/logo.png' },
      opener: { path: '/brand/opener.mp4' },
      closer: { path: '/brand/closer.mp4' },
    },
    overrides,
  );
}

function mediaSet(name: string, paths: string[]): MediaSet {
  return {
    version: 1,
    name,
    items: paths.map((path, index) => ({
      id: `${name}-${index}`,
      type: path.endsWith('.mp4') ? ('video' as const) : ('image' as const),
      path,
      ...(index === 0 ? { missing: true } : {}),
    })),
    transition: 'none',
    imageSizing: 'fit',
    imageDurationSeconds: 10,
  };
}

function show(overrides: Loose<ShowDocument> = {}): ShowDocument {
  return merge<ShowDocument>(
    {
      ...defaultShowDocument(),
      media: { kind: 'inline', data: mediaSet('Sponsors', ['/ads/a.png', '/ads/b.mp4']) },
      media2: {
        kind: 'file',
        path: '/sets/half.pictaset',
        data: mediaSet('Half', ['/half/a.png']),
      },
      team: { kind: 'file', path: '/teams/wild.pictateam', data: team() },
    },
    overrides,
  );
}

const options = { exportDir: '/out/Game Export', showName: 'Game', style: 'posix' as const };

function storedPaths(text: string): string[] {
  const found: string[] = [];
  const walk = (value: unknown, key = ''): void => {
    if (Array.isArray(value)) value.forEach((item) => walk(item));
    else if (typeof value === 'object' && value !== null)
      for (const [k, v] of Object.entries(value)) walk(v, k);
    else if (
      typeof value === 'string' &&
      ['path', 'photo', 'introVideo', 'logo', 'opener', 'closer'].includes(key)
    )
      found.push(value);
  };
  walk(JSON.parse(text));
  return found;
}

describe('safeFileName', () => {
  it('replaces characters Windows rejects and trims trailing dots and spaces', () => {
    expect(safeFileName('a:b?c*.png')).toBe('a_b_c_.png');
    expect(safeFileName('name. ')).toBe('name');
    expect(safeFileName('tab\tname.png')).toBe('tab_name.png');
  });
  it('avoids reserved Windows device names and empty names', () => {
    expect(safeFileName('CON.png')).toBe('_CON.png');
    expect(safeFileName('com1.mp4')).toBe('_com1.mp4');
    expect(safeFileName('...')).toBe('file');
    expect(safeFileName('', 'Show')).toBe('Show');
  });
  it('shortens very long names but keeps the extension', () => {
    const name = safeFileName(`${'x'.repeat(300)}.webm`);
    expect(name.length).toBeLessThanOrEqual(120);
    expect(name.endsWith('.webm')).toBe(true);
  });
  it('names the export folder after the show', () => {
    expect(exportFolderName('Game Night')).toBe('Game Night Export');
    expect(exportFolderName('Game.picta')).toBe('Game Export');
  });
});

describe('formatBytes', () => {
  it('uses short units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatBytes(200 * 1024 ** 3)).toBe('200 GB');
  });
});

describe('planShowExport', () => {
  it('puts every referenced file in a folder per role', () => {
    const plan = planShowExport(show(), options);
    expect(plan.copies.map((copy) => copy.relative)).toEqual([
      'Media/a.png',
      'Media/b.mp4',
      'Media 2/a.png',
      'Team/logo.png',
      'Team/opener.mp4',
      'Team/closer.mp4',
      'Team/ada.jpg',
      'Team/ada 2.jpg',
      'Team/bea.mp4',
    ]);
    expect(plan.showPath).toBe('/out/Game Export/Game.picta');
    expect(plan.copies[0]?.to).toBe('/out/Game Export/Media/a.png');
  });

  it('gives different files with the same name different names', () => {
    const plan = planShowExport(
      show({
        media: { kind: 'inline', data: mediaSet('S', ['/x/a.png', '/y/a.png', '/z/A.PNG']) },
      }),
      options,
    );
    expect(plan.copies.slice(0, 3).map((copy) => copy.relative)).toEqual([
      'Media/a.png',
      'Media/a 2.png',
      'Media/A 3.PNG',
    ]);
  });

  it('copies a file used twice once, from wherever it is first used', () => {
    const plan = planShowExport(
      show({
        media: { kind: 'inline', data: mediaSet('S', ['/shared/logo.png', '/ads/b.mp4']) },
        media2: { kind: 'inline', data: mediaSet('H', ['/shared/logo.png']) },
        team: undefined,
      }),
      options,
    );
    expect(plan.copies.map((copy) => copy.relative)).toEqual(['Media/logo.png', 'Media/b.mp4']);
    const media2 = plan.show.media2!.data!;
    expect(media2.items[0]?.path).toBe('/out/Game Export/Media/logo.png');
  });

  it('keeps the same name for the same path spelled two ways', () => {
    const plan = planShowExport(
      show({
        media: { kind: 'inline', data: mediaSet('S', ['/ads/a.png', '/ads/../ads/./a.png']) },
        media2: undefined,
        team: undefined,
      }),
      options,
    );
    expect(plan.copies).toHaveLength(1);
  });

  it('embeds linked sets and teams and leaves the original untouched', () => {
    const original = show();
    const before = structuredClone(original);
    const plan = planShowExport(original, options);
    expect(original).toEqual(before);
    expect(plan.show.media2?.kind).toBe('inline');
    expect(plan.show.team?.kind).toBe('inline');
    expect(plan.unlinked).toEqual([]);
  });

  it('drops runtime missing flags from the exported show', () => {
    const plan = planShowExport(show(), options);
    expect(JSON.stringify(plan.show.media)).not.toContain('missing');
    expect(JSON.stringify(plan.show.team)).not.toContain('missing');
  });

  it('includes the opponent team and its media in its own folder', () => {
    const plan = planShowExport(
      show({
        opponent: {
          kind: 'team',
          resource: {
            kind: 'inline',
            data: team({
              id: 'o',
              name: 'Tigers',
              logo: { path: '/rival/logo.png' },
              opener: { path: '/rival/opener.mp4' },
              closer: { path: '/rival/closer.mp4' },
              players: [],
            }),
          },
        },
      }),
      options,
    );
    const opponent = plan.copies.filter((copy) => copy.folder === 'Opponent');
    expect(opponent.map((copy) => copy.relative)).toEqual([
      'Opponent/logo.png',
      'Opponent/opener.mp4',
      'Opponent/closer.mp4',
    ]);
  });

  it('keeps linked files with nothing loaded linked and reports them', () => {
    const plan = planShowExport(
      show({
        media2: { kind: 'file', path: '/sets/lost.pictaset' },
        team: { kind: 'file', path: '/teams/lost.pictateam' },
      }),
      options,
    );
    expect(plan.unlinked).toEqual([
      { kind: 'media-set', path: '/sets/lost.pictaset' },
      { kind: 'team', path: '/teams/lost.pictateam' },
    ]);
    expect(plan.show.team).toEqual({ kind: 'file', path: '/teams/lost.pictateam' });
  });

  it('exports a show with no media or team', () => {
    const plan = planShowExport(defaultShowDocument(), options);
    expect(plan.copies).toEqual([]);
    expect(parseShow(serializeExportedShow(plan, 'posix')).ok).toBe(true);
  });
});

describe('the exported show file', () => {
  const cases: { style: PathStyle; exportDir: string; sources: string[] }[] = [
    {
      style: 'posix',
      exportDir: '/Users/op/Shows/Game Export',
      sources: ['/Volumes/Media/ads/a.png', '/Users/op/Pictures/b.png', '/Users/op/clip/c.mp4'],
    },
    {
      style: 'win32',
      exportDir: 'E:\\Shows\\Game Export',
      sources: ['D:\\Media\\ads\\a.png', '\\\\server\\share\\clips\\b.png', 'e:\\Shows\\c.mp4'],
    },
  ];
  for (const { style, exportDir, sources } of cases) {
    it(`resolves every path inside the export, ${style}`, () => {
      const items = sources.map((path, index) => ({
        id: `m${index}`,
        type: path.endsWith('.mp4') ? ('video' as const) : ('image' as const),
        path,
      }));
      const source = show({
        media: { kind: 'inline', data: { ...mediaSet('S', []), items } },
        media2: undefined,
        team: {
          kind: 'inline',
          data: team({
            logo: { path: sources[0]! },
            players: [{ id: 'p', number: '1', name: 'A', media: { photo: { path: sources[1]! } } }],
            introOrder: ['p'],
            opener: undefined,
            closer: undefined,
          }),
        },
      });
      const plan = planShowExport(source, { exportDir, showName: 'Game', style });
      const text = serializeExportedShow(plan, style);

      // Nothing in the file is absolute or points outside the export folder.
      const stored = storedPaths(text);
      expect(stored.length).toBeGreaterThan(0);
      for (const path of stored) {
        expect(isAbsolutePath(path, style)).toBe(false);
        expect(path.startsWith('..')).toBe(false);
        expect(path).not.toContain('\\');
      }

      // Reading it back from where it was written finds exactly the copies.
      const parsed = parseShow(text);
      if (!parsed.ok) throw new Error(parsed.message);
      const reopened = resolveShowPaths(parsed.value, plan.showPath, style);
      const destinations = new Set(plan.copies.map((copy) => copy.to));
      const used = [
        ...reopened.media.data!.items.map((item) => item.path),
        ...teamMediaPaths(reopened.team!.data!),
      ];
      expect(used.length).toBeGreaterThan(0);
      for (const path of used) expect(destinations.has(path)).toBe(true);
      for (const copy of plan.copies) expect(copy.to.startsWith(exportDir)).toBe(true);
    });
  }

  it('does not carry the original absolute paths', () => {
    const plan = planShowExport(show(), options);
    const text = serializeExportedShow(plan, 'posix');
    for (const original of ['/ads/', '/photos/', '/brand/', '/sets/', '/teams/'])
      expect(text).not.toContain(original);
  });
});
