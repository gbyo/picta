/**
 * Builds a `.picta` show from the Team Creator's form: the team (with its
 * pasted roster) and the media rotation are stored inside the show.
 */

import type { ShowDocument, Team } from './domain.js';
import { appendMedia, defaultMediaSet, isSupportedImagePath } from './media.js';
import { parseRosterText } from './roster-import.js';
import { defaultScore } from './score.js';
import { defaultShowDocument } from './show-file.js';
import { sportDefinition, type SportId } from './sports.js';
import { addPlayer, createTeam, makePlayer, opaqueId } from './teams.js';

export interface TeamCreatorDetails {
  name: string;
  shortName: string;
  /** e.g. "2025" or "2025–26"; empty for none. */
  season: string;
  sport: SportId;
  primary: string;
  secondary: string;
  /** A PNG, JPEG or WebP path, or null. */
  logo: string | null;
  /** Pasted roster text: one player per line. */
  roster: string;
  /** Images and videos for the main media rotation (Media 1), in order. */
  media: string[];
  /** The second rotation (Media 2), in order. */
  media2: string[];
  /** Seconds each image stays up in the rotation. */
  imageSeconds: number;
}

export const TEAM_COLOR_PRESETS: ReadonlyArray<{
  name: string;
  primary: string;
  secondary: string;
}> = [
  { name: 'Forest', primary: '#1b4b36', secondary: '#ffffff' },
  { name: 'Navy', primary: '#14294d', secondary: '#f2b705' },
  { name: 'Crimson', primary: '#9a1b2f', secondary: '#ffffff' },
  { name: 'Royal', primary: '#1f4fbf', secondary: '#ffffff' },
  { name: 'Purple', primary: '#4b2a85', secondary: '#f2c94c' },
  { name: 'Orange', primary: '#d9561f', secondary: '#111111' },
  { name: 'Black', primary: '#111111', secondary: '#c9a227' },
  { name: 'Maroon', primary: '#5c1a26', secondary: '#d9d9d9' },
  { name: 'Teal', primary: '#0f6f73', secondary: '#ffffff' },
  { name: 'Gold', primary: '#b8860b', secondary: '#111111' },
];

export function emptyTeamCreatorDetails(
  sport: SportId = 'volleyball',
  now: Date = new Date(),
): TeamCreatorDetails {
  return {
    name: '',
    shortName: '',
    season: defaultSeason(sport, now),
    sport,
    primary: TEAM_COLOR_PRESETS[0]!.primary,
    secondary: TEAM_COLOR_PRESETS[0]!.secondary,
    logo: null,
    roster: '',
    media: [],
    media2: [],
    imageSeconds: 10,
  };
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * The season a new team is most likely for. Volleyball is a fall sport within
 * one year ("2026"); basketball runs across the new year ("2026–27"), and
 * from January to June it is still the season that started last year.
 */
export function defaultSeason(sport: SportId, now: Date = new Date()): string {
  const year = now.getFullYear();
  if (sport !== 'basketball') return String(year);
  const start = now.getMonth() >= 6 ? year : year - 1;
  return `${start}–${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The season after this one: "2025" → "2026", "2025–26" → "2026–27"; "" when unknown. */
export function nextSeason(season: string | undefined): string {
  const value = season?.trim() ?? '';
  const span = /^(\d{4})\s*[–-]\s*(\d{2}|\d{4})$/.exec(value);
  if (span) {
    const start = Number(span[1]) + 1;
    const end = (start + 1) % 100;
    return `${start}–${span[2]!.length === 4 ? start + 1 : String(end).padStart(2, '0')}`;
  }
  if (/^\d{4}$/.test(value)) return String(Number(value) + 1);
  return '';
}

/** The sport's default season label shape follows a change of sport in the form. */
export function seasonForSport(
  current: string,
  from: SportId,
  to: SportId,
  now = new Date(),
): string {
  return current === defaultSeason(from, now) ? defaultSeason(to, now) : current;
}

/** A short name from the team name: "Ninety Six Wildcats" → "NSW", "Eagles" → "EAGL". */
export function suggestShortName(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) return words[0]!.slice(0, 4).toLocaleUpperCase();
  return words
    .map((word) => word[0])
    .join('')
    .slice(0, 4)
    .toLocaleUpperCase();
}

/** What is wrong with the details, step by step, or an empty object. */
export function validateTeamCreator(details: TeamCreatorDetails): { name?: string; logo?: string } {
  const errors: { name?: string; logo?: string } = {};
  if (!details.name.trim()) errors.name = 'Enter a team name.';
  if (details.logo && !isSupportedImagePath(details.logo))
    errors.logo = 'Choose a PNG, JPEG or WebP logo.';
  return errors;
}

/** The team the creator describes, roster included. */
export function teamFromCreator(details: TeamCreatorDetails): Team {
  const primary = HEX_COLOR.test(details.primary) ? details.primary : '#111111';
  const secondary = HEX_COLOR.test(details.secondary) ? details.secondary : '#ffffff';
  let team = createTeam(details.name.trim().slice(0, 80), details.sport, primary, secondary);
  const shortName = details.shortName.trim().slice(0, 12);
  if (shortName) team = { ...team, shortName };
  const season = details.season.trim().slice(0, 20);
  if (season) team = { ...team, season };
  if (details.logo && isSupportedImagePath(details.logo))
    team = { ...team, logo: { path: details.logo } };
  const { players } = parseRosterText(details.roster, sportDefinition(details.sport).positions);
  for (const imported of players)
    team = addPlayer(team, makePlayer(imported.number, imported.name, imported.position));
  return team;
}

/** The complete show: the team and its media stored inside, a fresh score and the default Layouts. */
export function showFromCreator(details: TeamCreatorDetails): ShowDocument {
  const team = teamFromCreator(details);
  const base = defaultShowDocument();
  const seconds = Number.isFinite(details.imageSeconds)
    ? Math.min(600, Math.max(1, Math.round(details.imageSeconds)))
    : 10;
  const media = appendMedia(
    { ...defaultMediaSet(`${team.name} Media`), imageDurationSeconds: seconds },
    details.media,
  );
  const second = appendMedia(
    { ...defaultMediaSet(`${team.name} Media 2`), imageDurationSeconds: seconds },
    details.media2,
  );
  return {
    ...base,
    media: { kind: 'inline', data: media },
    ...(second.items.length > 0 ? { media2: { kind: 'inline' as const, data: second } } : {}),
    team: { kind: 'inline', data: team },
    teamSide: 'home',
    event: { stats: {}, liveGroups: {}, score: defaultScore(team.sport, team, 'home') },
  };
}

/** A file name for a team's show, safe on every platform: "JV Volleyball 2025.picta". */
export function showFileNameFor(name: string, season?: string): string {
  const label = season?.trim() && !name.includes(season.trim()) ? `${name} ${season}` : name;
  const safe = label
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 80);
  return `${safe || 'Team'}.picta`;
}

/**
 * Next season's show from this one: the same roster, colours, logo, media and
 * Layouts, with the season moved on and the score and statistics cleared. The
 * team is stored inside the new show even if this one linked a `.pictateam`,
 * so editing next year's roster never changes last year's.
 */
export function showForNewSeason(show: ShowDocument, season: string): ShowDocument {
  const current = show.team?.data;
  if (!current) return show;
  const { season: _old, ...rest } = current;
  const label = season.trim().slice(0, 20);
  const team: Team = { ...rest, id: opaqueId('team'), ...(label ? { season: label } : {}) };
  return {
    ...show,
    team: { kind: 'inline', data: team },
    event: {
      stats: {},
      liveGroups: {},
      score: defaultScore(team.sport, team, show.teamSide),
    },
  };
}
