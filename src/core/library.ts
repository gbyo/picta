/**
 * The team library behind the launcher.
 *
 * An entry points at a `.picta` show on this computer and caches what the
 * launcher card needs (name, sport, colours, logo, counts) so the launcher can
 * draw instantly without reading every show. The show file stays the source of
 * truth: opening or saving it refreshes its entry.
 *
 * Entries are machine-local (they are paths on this computer), so the list is
 * kept with the preferences rather than in any document. Pure and validated on
 * every read: a corrupt list degrades to the entries that still make sense.
 */

import type { MediaResource, ShowDocument } from './domain.js';
import { basename, type PathStyle } from './paths.js';
import { isSportId, type SportId } from './sports.js';

export interface LibraryEntry {
  /** The `.picta` show, as a native absolute path. */
  path: string;
  name: string;
  shortName?: string;
  /** The team's season, e.g. "2025" or "2025–26". */
  season?: string;
  /** null for a show without a team. */
  sport: SportId | null;
  colors: { primary: string; secondary: string };
  /** The team logo, as a native absolute path. */
  logo?: string;
  players: number;
  /** Items in the main media rotation. */
  media: number;
  /** Items in the second media pool (Media 2), when the show has one. */
  media2?: number;
  pinned: boolean;
  addedAt: number;
  lastOpenedAt: number | null;
}

/** Enough for any real season; old unpinned entries fall off the end. */
export const LIBRARY_LIMIT = 200;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const NEUTRAL = { primary: '#374151', secondary: '#ffffff' };

/** What the card for this show looks like, keeping the entry's own history. */
export function entryFromShow(
  path: string,
  show: ShowDocument,
  style: PathStyle,
  now: number,
  previous?: LibraryEntry,
): LibraryEntry {
  const team = show.team?.data;
  const media = show.media.data?.items.length ?? 0;
  // Media 2 is optional in the show; read it without depending on its type.
  const second = (show as { media2?: MediaResource }).media2;
  const media2 = second?.data?.items.length ?? 0;
  const fallbackName = basename(path, style).replace(/\.picta$/i, '') || 'Untitled Show';
  const entry: LibraryEntry = {
    path,
    name: team?.name.trim() || fallbackName,
    sport: team && !team.legacy && isSportId(team.sport) ? team.sport : null,
    colors: team
      ? {
          primary: HEX_COLOR.test(team.colors.primary) ? team.colors.primary : NEUTRAL.primary,
          secondary: HEX_COLOR.test(team.colors.secondary)
            ? team.colors.secondary
            : NEUTRAL.secondary,
        }
      : { ...NEUTRAL },
    players: team?.players.length ?? 0,
    media,
    pinned: previous?.pinned ?? false,
    addedAt: previous?.addedAt ?? now,
    lastOpenedAt: previous?.lastOpenedAt ?? null,
  };
  if (media2 > 0) entry.media2 = media2;
  if (team?.shortName) entry.shortName = team.shortName;
  if (team?.season) entry.season = team.season;
  if (team?.logo && !team.logo.missing) entry.logo = team.logo.path;
  return entry;
}

export function findEntry(list: readonly LibraryEntry[], path: string): LibraryEntry | undefined {
  return list.find((entry) => entry.path === path);
}

/** Insert or replace by path, then keep the list within its limit. */
export function upsertEntry(list: readonly LibraryEntry[], entry: LibraryEntry): LibraryEntry[] {
  const rest = list.filter((item) => item.path !== entry.path);
  return trim([entry, ...rest]);
}

export function removeEntry(list: readonly LibraryEntry[], path: string): LibraryEntry[] {
  return list.filter((entry) => entry.path !== path);
}

export function setPinned(
  list: readonly LibraryEntry[],
  path: string,
  pinned: boolean,
): LibraryEntry[] {
  return list.map((entry) => (entry.path === path ? { ...entry, pinned } : entry));
}

export function markOpened(
  list: readonly LibraryEntry[],
  path: string,
  now: number,
): LibraryEntry[] {
  return list.map((entry) => (entry.path === path ? { ...entry, lastOpenedAt: now } : entry));
}

function trim(list: LibraryEntry[]): LibraryEntry[] {
  if (list.length <= LIBRARY_LIMIT) return list;
  // Drop the least recently used unpinned entries first.
  const order = [...list].sort((a, b) => recency(a) - recency(b));
  const drop = new Set<string>();
  for (const entry of order) {
    if (list.length - drop.size <= LIBRARY_LIMIT) break;
    if (!entry.pinned) drop.add(entry.path);
  }
  return list.filter((entry) => !drop.has(entry.path));
}

function recency(entry: LibraryEntry): number {
  return entry.lastOpenedAt ?? entry.addedAt;
}

export interface LibraryView {
  query?: string;
  sport?: SportId | 'all';
}

/** Pinned first, then most recently used; filtered by sport and a name search. */
export function visibleEntries(
  list: readonly LibraryEntry[],
  view: LibraryView = {},
): LibraryEntry[] {
  const query = view.query?.trim().toLocaleLowerCase() ?? '';
  return list
    .filter((entry) => !view.sport || view.sport === 'all' || entry.sport === view.sport)
    .filter(
      (entry) =>
        !query ||
        entry.name.toLocaleLowerCase().includes(query) ||
        (entry.shortName?.toLocaleLowerCase().includes(query) ?? false) ||
        (entry.season?.toLocaleLowerCase().includes(query) ?? false),
    )
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || recency(b) - recency(a));
}

/** The first year in a season label: "2025–26" → 2025; null without one. */
export function seasonYear(season: string | undefined): number | null {
  const match = season ? /\b(\d{4})\b/.exec(season) : null;
  return match ? Number(match[1]) : null;
}

export interface SeasonGroup {
  /** The season label, or null for teams without one. */
  season: string | null;
  entries: LibraryEntry[];
}

/**
 * Split already-sorted entries by season, newest season first; teams without
 * a season come last. Order within a season is kept.
 */
export function groupBySeason(entries: readonly LibraryEntry[]): SeasonGroup[] {
  const groups = new Map<string | null, LibraryEntry[]>();
  for (const entry of entries) {
    const key = entry.season ?? null;
    const list = groups.get(key) ?? [];
    list.push(entry);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .map(([season, list]) => ({ season, entries: list }))
    .sort((a, b) => {
      if (a.season === null || b.season === null) return a.season === null ? 1 : -1;
      const year = (seasonYear(b.season) ?? -1) - (seasonYear(a.season) ?? -1);
      return year || b.season.localeCompare(a.season);
    });
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.slice(0, max) : null;
}

function parseEntry(raw: unknown): LibraryEntry | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const path = text(o['path'], 4096);
  const name = text(o['name'], 120);
  if (!path || !name || !/\.picta$/i.test(path)) return null;
  const colors = (
    typeof o['colors'] === 'object' && o['colors'] !== null ? o['colors'] : {}
  ) as Record<string, unknown>;
  const color = (value: unknown, fallback: string) =>
    typeof value === 'string' && HEX_COLOR.test(value) ? value : fallback;
  const count = (value: unknown) => (finite(value) && value >= 0 ? Math.floor(value) : 0);
  const entry: LibraryEntry = {
    path,
    name,
    sport: isSportId(o['sport']) ? o['sport'] : null,
    colors: {
      primary: color(colors['primary'], NEUTRAL.primary),
      secondary: color(colors['secondary'], NEUTRAL.secondary),
    },
    players: count(o['players']),
    media: count(o['media']),
    pinned: o['pinned'] === true,
    addedAt: finite(o['addedAt']) ? o['addedAt'] : 0,
    lastOpenedAt: finite(o['lastOpenedAt']) ? o['lastOpenedAt'] : null,
  };
  const media2 = count(o['media2']);
  if (media2 > 0) entry.media2 = media2;
  const shortName = text(o['shortName'], 12);
  if (shortName) entry.shortName = shortName;
  const season = text(o['season'], 20);
  if (season) entry.season = season;
  const logo = text(o['logo'], 4096);
  if (logo) entry.logo = logo;
  return entry;
}

export function parseLibrary(raw: unknown): LibraryEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const list: LibraryEntry[] = [];
  for (const item of raw) {
    const entry = parseEntry(item);
    if (!entry || seen.has(entry.path)) continue;
    seen.add(entry.path);
    list.push(entry);
  }
  return trim(list);
}
