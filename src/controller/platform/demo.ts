/**
 * A self-contained browser preview of the controller (`npm run dev` in a plain
 * browser). It simulates two displays, an output and a sample volleyball show
 * so the operator UI can be explored and reviewed without the desktop shell.
 * Nothing here is used by the desktop app.
 */

import type { MediaItem, ShowDocument, Team } from '@core/domain.js';
import { defaultShowDocument } from '@core/show-file.js';
import { defaultVolleyballScore } from '@core/score.js';
import { emptyPrefs, type Prefs } from '@app/prefs.js';
import { entryFromShow, type LibraryEntry } from '@core/library.js';
import { showFileNameFor } from '@core/team-creator.js';
import { FakeOutput } from './fake-output';
import type { Platform } from './types';
import { setState } from '../state/store';
import { documentFor } from '../state/store';
import { createScoreHistory } from '@core/score.js';

const PALETTE = [
  '#1d4ed8',
  '#047857',
  '#b45309',
  '#7c3aed',
  '#be123c',
  '#0f766e',
  '#4338ca',
  '#a16207',
];

function hash(text: string): number {
  let value = 0;
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) >>> 0;
  return value;
}

/** Stand-in artwork so thumbnails and the program monitor look like a real show. */
function artwork(path: string): string {
  const name = path.split('/').pop() ?? path;
  const color = PALETTE[hash(name) % PALETTE.length]!;
  const label = name.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="#0b0d10"/></linearGradient></defs><rect width="1920" height="1080" fill="url(#g)"/><text x="120" y="610" font-family="Helvetica, Arial" font-size="140" font-weight="800" fill="white" opacity="0.92">${label.toUpperCase()}</text><text x="124" y="700" font-family="Helvetica, Arial" font-size="44" fill="white" opacity="0.6">Picta demo media</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const MEDIA = [
  'Sponsors/acme-hardware.png',
  'Sponsors/riverside-dental.jpg',
  'Sponsors/the-corner-diner.png',
  'Promo/season-tickets.png',
  'Promo/senior-night.webp',
  'Promo/hype-reel.mp4',
  'Sponsors/blue-ridge-bank.png',
  'Promo/booster-club.png',
];

/** A second, faster rotation for the Media 1 + Media 2 Layout. */
const MEDIA2 = ['Halftime/snack-bar.png', 'Halftime/spirit-wear.png', 'Halftime/50-50-raffle.png'];

const ROSTER: [string, string, string][] = [
  ['2', 'Maya Okafor', 'S'],
  ['4', 'Lena Park', 'L'],
  ['7', 'Avery Chen', 'OH'],
  ['9', 'Jordan Ellis', 'MB'],
  ['11', 'Sofia Ramirez', 'OPP'],
  ['12', 'Hannah Brooks', 'OH'],
  ['14', 'Dana Whitfield', 'MB'],
  ['15', 'Riley Nguyen', 'DS'],
  ['18', 'Camille Laurent', 'OH'],
  ['21', 'Tess Morgan', 'DS'],
];

function demoShow(): ShowDocument {
  const base = defaultShowDocument();
  const items: MediaItem[] = MEDIA.map((path, index) => ({
    id: `media-${index + 1}`,
    type: path.endsWith('.mp4') ? 'video' : 'image',
    path: `/Demo/${path}`,
    ...(index === 3 ? { durationSeconds: 15 } : {}),
  }));
  const players = ROSTER.map(([number, name, position], index) => ({
    id: `player-${index + 1}`,
    number,
    name,
    position,
    media: index === 2 ? { introVideo: { path: '/Demo/Players/avery.mp4' } } : {},
  }));
  const team: Team = {
    version: 2,
    id: 'team-demo',
    name: 'Wildcats',
    sport: 'volleyball',
    colors: { primary: '#0f6b46', secondary: '#ffffff' },
    players,
    groups: [
      {
        id: 'starting-lineup',
        name: 'Starting Lineup',
        playerIds: players.slice(0, 6).map((p) => p.id),
        maxPlayers: 6,
      },
      {
        id: 'on-court',
        name: 'On Court',
        playerIds: players.slice(0, 6).map((p) => p.id),
        maxPlayers: 6,
      },
      {
        id: 'seniors',
        name: 'Senior Night',
        playerIds: [players[2]!.id, players[6]!.id, players[9]!.id],
      },
    ],
    introOrder: players.slice(0, 6).map((p) => p.id),
  };
  const score = {
    ...defaultVolleyballScore(team),
    away: { name: 'Eagles', primaryColor: '#9a1b2f' },
    homePoints: 14,
    awayPoints: 11,
    homeSets: 1,
    serving: 'home' as const,
    setNumber: 2,
  };
  return {
    ...base,
    media: {
      kind: 'inline',
      data: {
        version: 1,
        name: 'Fall Sponsors',
        items,
        transition: 'crossfade',
        imageSizing: 'fit',
        imageDurationSeconds: 8,
      },
    },
    media2: {
      kind: 'inline',
      data: {
        version: 1,
        name: 'Halftime',
        items: MEDIA2.map((path, index) => ({
          id: `media2-${index + 1}`,
          type: 'image',
          path: `/Demo/${path}`,
        })),
        transition: 'crossfade',
        imageSizing: 'fit',
        imageDurationSeconds: 5,
      },
    },
    team: { kind: 'inline', data: team },
    teamSide: 'home',
    opponent: { kind: 'quick', opponent: { name: 'Eagles', color: '#9a1b2f' } },
    event: {
      stats: {
        'player-3': { kills: 6, attackErrors: 2, attempts: 15, aces: 1, digs: 4 },
        'player-6': { kills: 4, attempts: 9, digs: 2 },
        'player-1': { assists: 14, digs: 3 },
        'player-4': { blockSolos: 2, blockAssists: 1, kills: 3, attempts: 5 },
      },
      liveGroups: {},
      score,
    },
  };
}

const DAY = 24 * 60 * 60 * 1000;

/** Teams the browser preview's launcher starts with. */
function demoLibrary(show: ShowDocument, now: number): LibraryEntry[] {
  const card = (entry: Partial<LibraryEntry> & Pick<LibraryEntry, 'path' | 'name'>) => ({
    sport: 'volleyball' as const,
    colors: { primary: '#374151', secondary: '#ffffff' },
    players: 12,
    media: 6,
    pinned: false,
    addedAt: now - 60 * DAY,
    lastOpenedAt: null,
    ...entry,
  });
  return [
    {
      ...entryFromShow('/Demo/Teams/Ninety Six Wildcats.picta', show, 'posix', now - 90 * DAY),
      season: '2026',
      pinned: true,
      lastOpenedAt: now - 2 * 60 * 60 * 1000,
    },
    card({
      path: '/Demo/Teams/Wildcats Boys Basketball.picta',
      name: 'Wildcats Boys Basketball',
      shortName: 'WILD',
      sport: 'basketball',
      colors: { primary: '#1b4b36', secondary: '#f2b705' },
      season: '2026–27',
      players: 14,
      media: 9,
      lastOpenedAt: now - 1 * DAY,
    }),
    card({
      path: '/Demo/Teams/JV Volleyball.picta',
      name: 'JV Volleyball',
      shortName: 'JV',
      colors: { primary: '#14294d', secondary: '#f2b705' },
      season: '2026',
      players: 15,
      media: 4,
      lastOpenedAt: now - 5 * DAY,
    }),
    card({
      path: '/Demo/Teams/Lady Wildcats Basketball.picta',
      name: 'Lady Wildcats Basketball',
      shortName: 'LWC',
      sport: 'basketball',
      colors: { primary: '#9a1b2f', secondary: '#ffffff' },
      players: 11,
      season: '2025–26',
      media: 7,
      media2: 3,
      lastOpenedAt: now - 20 * DAY,
    }),
  ];
}

export function createDemoPlatform(): Platform {
  const data = demoShow();
  let prefs: Prefs = { ...emptyPrefs, library: demoLibrary(data, Date.now()) };
  /** Shows "saved" in this preview, by path, so the launcher can reopen them. */
  const saved = new Map<string, ShowDocument>([['/Demo/Teams/Ninety Six Wildcats.picta', data]]);
  const doc = documentFor(data);
  setState({
    doc,
    armedScreenId: data.defaultScreenId,
    scoreHistory: createScoreHistory(data.event.score!),
  });
  let extra = 0;
  const unavailable = async () => {
    throw new Error('Not available in the browser preview.');
  };
  return {
    native: false,
    pathStyle: async () => 'posix',
    assetUrl: (path) => artwork(path),
    subscribeAssetUrls: () => () => undefined,
    createOutput: (handlers) =>
      new FakeOutput(handlers, { stageDelayMs: 280, autoAdvance: true, videoMs: 6000 }),
    displays: {
      list: async () => [
        {
          id: 'builtin',
          index: 1,
          name: 'Built-in Retina Display',
          width: 3024,
          height: 1964,
          x: 0,
          y: 0,
          scaleFactor: 2,
          isPrimary: true,
        },
        {
          id: 'tv',
          index: 2,
          name: 'Samsung Scoreboard TV',
          width: 1920,
          height: 1080,
          x: 3024,
          y: 0,
          scaleFactor: 1,
          isPrimary: false,
        },
      ],
      identify: async () => undefined,
    },
    presentation: {
      prepare: async (id) => ({
        id,
        index: 2,
        name: 'Samsung Scoreboard TV',
        width: 1920,
        height: 1080,
        x: 3024,
        y: 0,
        scaleFactor: 1,
        isPrimary: false,
      }),
      show: async (id) => ({
        id,
        index: 2,
        name: 'Samsung Scoreboard TV',
        width: 1920,
        height: 1080,
        x: 3024,
        y: 0,
        scaleFactor: 1,
        isPrimary: false,
      }),
      close: async () => undefined,
    },
    files: {
      allowMedia: async () => undefined,
      pathsExist: async (paths) => paths.map(() => true),
      reveal: unavailable,
      startupFile: async () => null,
      openShow: async (path) => {
        const show = saved.get(path);
        return show
          ? {
              ok: true,
              filePath: path,
              data: show,
              missingCount: 0,
              missingResources: [],
              migratedFromV1: false,
            }
          : { ok: false, message: 'Opening files needs the desktop app.' };
      },
      saveShow: async (path, show) => {
        saved.set(path, show);
        return { ok: true };
      },
      openMediaSet: async () => ({ ok: false, message: 'Opening files needs the desktop app.' }),
      saveMediaSet: async () => ({ ok: false, message: 'Saving needs the desktop app.' }),
      openTeam: async () => ({ ok: false, message: 'Opening files needs the desktop app.' }),
      saveTeam: async () => ({ ok: false, message: 'Saving needs the desktop app.' }),
    },
    dialogs: {
      chooseMedia: async () => {
        extra += 1;
        return [`/Demo/Added/new-sponsor-${extra}.png`];
      },
      chooseFolder: async () => null,
      chooseShowToOpen: async () => null,
      chooseShowToSave: async (_directory, name) =>
        `/Demo/Teams/${name.endsWith('.picta') ? name : showFileNameFor(name)}`,
      chooseTeamToOpen: async () => null,
      chooseTeamToSave: async () => null,
      chooseMediaSetToOpen: async () => null,
      chooseMediaSetToSave: async () => null,
    },
    preflight: {
      check: async (items) => ({ total: items.length, ready: items.length, failed: [] }),
      invalidate: () => undefined,
    },
    prefs: {
      read: async () => prefs,
      write: (next) => {
        prefs = next;
      },
      flush: async (next) => {
        prefs = next;
      },
    },
    recovery: {
      read: async () => null,
      write: async () => undefined,
      discard: async () => undefined,
    },
    updates: { check: async () => null, openReleases: async () => undefined },
    window: {
      setTitle: async (title) => {
        document.title = title;
      },
      reveal: async () => undefined,
      geometry: async () => ({ width: 2400, height: 1600, x: 200, y: 100 }),
      restoreGeometry: async () => undefined,
      quit: async () => undefined,
    },
    events: {
      onMenu: async () => () => undefined,
      onPresentationKey: async () => () => undefined,
      onFileDrag: async () => () => undefined,
      onPresentationLost: async () => () => undefined,
      onCloseRequested: async () => () => undefined,
    },
  };
}
