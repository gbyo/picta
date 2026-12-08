import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportShow } from '../src/app/show-export-io.js';
import { installNative } from '../src/app/native.js';
import { openShowDocument } from '../src/app/show-io.js';
import type { MediaSet, ShowDocument, Team } from '../src/core/domain.js';
import { defaultShowDocument } from '../src/core/show-file.js';
import { teamMediaPaths } from '../src/core/teams.js';
import type { PathStyle } from '../src/core/paths.js';
import { MemoryDisk } from './memory-disk.js';

const team: Team = {
  version: 2,
  id: 't',
  name: 'Wildcats',
  sport: 'volleyball',
  colors: { primary: '#004b32', secondary: '#ffffff' },
  players: [
    {
      id: 'p1',
      number: '1',
      name: 'Ada',
      media: { photo: { path: '/photos/ada.jpg' }, introVideo: { path: '/videos/ada.mp4' } },
    },
  ],
  groups: [],
  introOrder: ['p1'],
  logo: { path: '/brand/logo.png' },
};

const set = (name: string, paths: string[]): MediaSet => ({
  version: 1,
  name,
  items: paths.map((path, index) => ({
    id: `${name}${index}`,
    type: path.endsWith('.mp4') ? 'video' : 'image',
    path,
  })),
  transition: 'none',
  imageSizing: 'fit',
  imageDurationSeconds: 10,
});

function show(): ShowDocument {
  return {
    ...defaultShowDocument(),
    media: { kind: 'inline', data: set('Ads', ['/ads/a.png', '/more/a.png', '/ads/clip.mp4']) },
    media2: { kind: 'file', path: '/sets/half.pictaset', data: set('Half', ['/half/spirit.png']) },
    team: { kind: 'file', path: '/teams/wild.pictateam', data: team },
  };
}

const SOURCES = [
  '/ads/a.png',
  '/more/a.png',
  '/ads/clip.mp4',
  '/half/spirit.png',
  '/photos/ada.jpg',
  '/videos/ada.mp4',
  '/brand/logo.png',
];

let disk: MemoryDisk;
beforeEach(() => {
  disk = new MemoryDisk('posix');
  disk.addFolder('/out');
  for (const [index, path] of SOURCES.entries()) disk.add(path, 1000 * (index + 1));
  installNative(disk.bridge());
});
afterEach(() => undefined);

describe('exportShow', () => {
  it('copies everything the show uses and writes a show that opens with nothing missing', async () => {
    const progress: number[] = [];
    const outcome = await exportShow(
      show(),
      { parent: '/out', showName: 'Game Night' },
      'posix',
      (p) => progress.push(p.done),
    );
    if (!outcome.ok) throw new Error(outcome.message);

    expect(outcome.folder).toBe('/out/Game Night Export');
    expect(outcome.copied).toBe(SOURCES.length);
    expect(outcome.bytes).toBe(1000 * (1 + 2 + 3 + 4 + 5 + 6 + 7));
    expect(outcome.missing).toEqual([]);
    expect(outcome.failed).toEqual([]);
    expect(progress).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(disk.listUnder(outcome.folder)).toEqual([
      'Game Night.picta',
      'Media 2/spirit.png',
      'Media/a 2.png',
      'Media/a.png',
      'Media/clip.mp4',
      'Team/ada.jpg',
      'Team/ada.mp4',
      'Team/logo.png',
    ]);

    // Open the exported show the way the app does on another computer: with
    // only the export folder present.
    const other = new MemoryDisk('posix');
    for (const [key, file] of disk.files)
      if (key.startsWith('/out/Game Night Export/'))
        other.files.set(key.replace('/out/', '/Volumes/Stick/'), {
          ...file,
          path: file.path.replace('/out/', '/Volumes/Stick/'),
        });
    installNative(other.bridge());
    const opened = await openShowDocument(
      '/Volumes/Stick/Game Night Export/Game Night.picta',
      'posix',
    );
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.missingCount).toBe(0);
    expect(opened.missingResources).toEqual([]);
    const paths = [
      ...opened.data.media.data!.items.map((item) => item.path),
      ...opened.data.media2!.data!.items.map((item) => item.path),
      ...teamMediaPaths(opened.data.team!.data!),
    ];
    expect(paths).toHaveLength(SOURCES.length);
    for (const path of paths) {
      expect(path.startsWith('/Volumes/Stick/Game Night Export/')).toBe(true);
      expect(other.has(path)).toBe(true);
    }
  });

  it('never changes the original files, the show or the destination of other exports', async () => {
    const original = show();
    const before = structuredClone(original);
    const sizes = SOURCES.map((path) => disk.files.get(path)?.size);
    await exportShow(original, { parent: '/out', showName: 'Game' }, 'posix');
    const second = await exportShow(original, { parent: '/out', showName: 'Game' }, 'posix');
    expect(original).toEqual(before);
    expect(SOURCES.map((path) => disk.files.get(path)?.size)).toEqual(sizes);
    expect(second.ok && second.folder).toBe('/out/Game Export 2');
    expect([...disk.files.keys()].filter((key) => !key.startsWith('/out/'))).toEqual(SOURCES);
  });

  it('reports missing media, still names it in the show, and copies the rest', async () => {
    disk.files.delete('/ads/clip.mp4');
    disk.files.delete('/brand/logo.png');
    const outcome = await exportShow(show(), { parent: '/out', showName: 'Game' }, 'posix');
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.copied).toBe(5);
    expect(outcome.missing.map((item) => item.path)).toEqual(['/ads/clip.mp4', '/brand/logo.png']);
    expect(outcome.failed).toEqual([]);
    expect(disk.text(outcome.showPath)).toContain('Media/clip.mp4');
    expect(disk.has('/out/Game Export/Media/clip.mp4')).toBe(false);

    // On the other computer the same two files show as missing, nothing else.
    const opened = await openShowDocument(outcome.showPath, 'posix');
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.missingCount).toBe(1);
  });

  it('reports a file that exists but could not be copied', async () => {
    disk.failCopyOf.add('/photos/ada.jpg');
    const outcome = await exportShow(show(), { parent: '/out', showName: 'Game' }, 'posix');
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.copied).toBe(SOURCES.length - 1);
    expect(outcome.failed).toEqual([
      { path: '/photos/ada.jpg', reason: expect.stringContaining('disk full') },
    ]);
  });

  it('reports linked files that were never loaded', async () => {
    const outcome = await exportShow(
      { ...show(), team: { kind: 'file', path: '/teams/lost.pictateam' } },
      { parent: '/out', showName: 'Game' },
      'posix',
    );
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.unlinked).toEqual([{ kind: 'team', path: '/teams/lost.pictateam' }]);
  });

  it('writes the show file last, so a failed export has none', async () => {
    const bridge = disk.bridge();
    installNative({
      ...bridge,
      writeDocument: async () => {
        throw 'Disk full';
      },
    });
    const outcome = await exportShow(show(), { parent: '/out', showName: 'Game' }, 'posix');
    expect(outcome).toEqual({ ok: false, message: expect.stringContaining('Disk full') });
    expect(disk.listUnder('/out/Game Export').some((path) => path.endsWith('.picta'))).toBe(false);
  });

  it('fails cleanly when the destination folder is gone', async () => {
    const bridge = disk.bridge();
    installNative({
      ...bridge,
      beginExport: async () => {
        throw 'That folder no longer exists.';
      },
    });
    expect(await exportShow(show(), { parent: '/gone', showName: 'Game' }, 'posix')).toEqual({
      ok: false,
      message: 'That folder no longer exists.',
    });
  });

  it('exports for a Windows computer with case-insensitive collisions', async () => {
    const win = new MemoryDisk('win32');
    win.addFolder('E:\\Out');
    win.add('D:\\Ads\\Logo.png');
    win.add('d:\\other\\logo.PNG');
    installNative(win.bridge());
    const data: ShowDocument = {
      ...defaultShowDocument(),
      media: {
        kind: 'inline',
        data: set('Ads', ['D:\\Ads\\Logo.png', 'd:\\other\\logo.PNG', 'D:\\Ads\\logo.png']),
      },
    };
    const style: PathStyle = 'win32';
    const outcome = await exportShow(data, { parent: 'E:\\Out', showName: 'Game: Final?' }, style);
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.folder).toBe('E:\\Out\\Game_ Final_ Export');
    expect(outcome.copied).toBe(2);
    expect(win.listUnder(outcome.folder)).toEqual([
      'game_ final_.picta',
      'media/logo 2.png',
      'media/logo.png',
    ]);
    const opened = await openShowDocument(outcome.showPath, style);
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.missingCount).toBe(0);
  });
});
