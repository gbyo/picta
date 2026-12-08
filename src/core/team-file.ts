/** Parser and serializer for the portable `.pictateam` format. */

import type { LegacyTeamSport, MediaRef, Player, PlayerGroup, Team } from './domain.js';
import { isSupportedImagePath, isSupportedVideoPath } from './media.js';
import { resolveStoredPath, storedPathFor, type PathStyle } from './paths.js';
import { isSportId, type SportId } from './sports.js';
import { validateTeamReferences } from './teams.js';

export const TEAM_FORMAT_VERSION = 2;
export const TEAM_MAX_SUPPORTED_VERSION = 2;

/** Sports a version 1 team file could name. Only two are still supported. */
const V1_SPORTS = [
  'volleyball',
  'basketball',
  'soccer',
  'football',
  'baseball',
  'softball',
  'custom',
];

/** v1 default groups whose order is the natural starting-lineup intro order. */
const V1_STARTING_GROUPS = ['starting-lineup', 'starters'];

export type TeamParseErrorKind =
  | 'invalid-json'
  | 'not-an-object'
  | 'missing-version'
  | 'unsupported-version'
  | 'invalid-team'
  | 'invalid-player'
  | 'invalid-group'
  | 'invalid-sport';

export type TeamParseResult =
  | {
      ok: true;
      value: Team;
      /** Set when the team opens read-only, with the reason to show the operator. */
      readOnly?: string;
    }
  | { ok: false; kind: TeamParseErrorKind; message: string };

/** Why a team cannot be edited or saved, or null when it can. */
export function teamReadOnlyReason(team: Pick<Team, 'legacy' | 'name'>): string | null {
  if (!team.legacy) return null;
  const sport = team.legacy.sport;
  return `${team.name} is a ${sport} team from an older Picta. Picta now supports volleyball and basketball only, so this team opens read-only and is never rewritten.`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(kind: TeamParseErrorKind, message: string): TeamParseResult {
  return { ok: false, kind, message };
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && !value.includes('\0');
}

function validColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function parseMediaRef(
  value: unknown,
  kind: 'photo' | 'introVideo',
  playerIndex: number,
): MediaRef | undefined | string {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    return `Player ${playerIndex} has an invalid ${kind} path.`;
  }
  const valid = kind === 'photo' ? isSupportedImagePath(value) : isSupportedVideoPath(value);
  if (!valid) return `Player ${playerIndex} has an unsupported ${kind} file.`;
  return { path: value.trim() };
}

function parseTeamMedia(
  value: unknown,
  label: string,
  accept: 'image' | 'image-or-video',
): MediaRef | undefined | string {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0'))
    return `The team has an invalid ${label} path.`;
  const valid =
    isSupportedImagePath(value) || (accept === 'image-or-video' && isSupportedVideoPath(value));
  if (!valid) return `The team has an unsupported ${label} file.`;
  return { path: value.trim() };
}

function parsePlayer(value: unknown, index: number): Player | string {
  if (!isObject(value)) return `Player ${index} is not an object.`;
  if (!validId(value['id'])) return `Player ${index} has no stable id.`;
  if (
    typeof value['number'] !== 'string' ||
    typeof value['name'] !== 'string' ||
    value['name'].trim() === ''
  ) {
    return `Player ${index} needs a name and string jersey number.`;
  }
  if (value['position'] !== undefined && typeof value['position'] !== 'string') {
    return `Player ${index} has an invalid position.`;
  }
  if (!isObject(value['media'] ?? {})) return `Player ${index} has invalid media.`;
  const media = value['media'] as Record<string, unknown>;
  const photo = parseMediaRef(media['photo'], 'photo', index);
  if (typeof photo === 'string') return photo;
  const introVideo = parseMediaRef(media['introVideo'], 'introVideo', index);
  if (typeof introVideo === 'string') return introVideo;
  const featured = value['featuredStats'];
  if (
    featured !== undefined &&
    (!Array.isArray(featured) || featured.some((item) => !validId(item)))
  ) {
    return `Player ${index} has invalid featured statistics.`;
  }
  if (Array.isArray(featured) && new Set(featured).size !== featured.length) {
    return `Player ${index} has duplicate featured statistics.`;
  }
  return {
    id: value['id'],
    number: value['number'].trim(),
    name: value['name'].trim(),
    ...(typeof value['position'] === 'string' && value['position'].trim()
      ? { position: value['position'].trim() }
      : {}),
    media: {
      ...(photo === undefined ? {} : { photo }),
      ...(introVideo === undefined ? {} : { introVideo }),
    },
    ...(Array.isArray(featured) && featured.length > 0
      ? { featuredStats: featured.map((item) => String(item)) }
      : {}),
  };
}

function parseGroup(value: unknown, index: number): PlayerGroup | string {
  if (
    !isObject(value) ||
    !validId(value['id']) ||
    !validId(value['name']) ||
    !Array.isArray(value['playerIds'])
  ) {
    return `Group ${index} is invalid.`;
  }
  if (value['playerIds'].some((item) => !validId(item)))
    return `Group ${index} has invalid player ids.`;
  const max = value['maxPlayers'];
  if (max !== undefined && (typeof max !== 'number' || !Number.isInteger(max) || max < 1)) {
    return `Group ${index} has an invalid maxPlayers value.`;
  }
  const playerIds = value['playerIds'].map((item) => String(item));
  if (new Set(playerIds).size !== playerIds.length)
    return `Group ${index} contains a duplicate player id.`;
  return {
    id: value['id'],
    name: value['name'].trim(),
    playerIds,
    ...(max === undefined ? {} : { maxPlayers: max }),
  };
}

export function parseTeam(text: string): TeamParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('invalid-json', 'This team file is not valid JSON.');
  }
  if (!isObject(raw)) return fail('not-an-object', 'This does not look like a Picta team file.');
  const version = raw['version'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return fail('missing-version', 'This team file has no valid version.');
  if (version > TEAM_MAX_SUPPORTED_VERSION)
    return fail(
      'unsupported-version',
      `This team file uses version ${version}. Update Picta to open it.`,
    );
  if (!validId(raw['id']) || typeof raw['name'] !== 'string' || raw['name'].trim() === '')
    return fail('invalid-team', 'A team needs an id and name.');
  const sport = raw['sport'];
  if (typeof sport !== 'string' || !(version === 1 ? V1_SPORTS.includes(sport) : isSportId(sport)))
    return fail('invalid-sport', 'This team uses an unsupported sport.');
  if (
    !isObject(raw['colors']) ||
    !validColor(raw['colors']['primary']) ||
    !validColor(raw['colors']['secondary'])
  )
    return fail('invalid-team', 'A team needs valid primary and secondary hex colors.');
  if (sport === 'custom' && !isObject(raw['customSport']))
    return fail('invalid-sport', 'Custom teams must include their custom sport definition.');
  const legacy: LegacyTeamSport | undefined = isSportId(sport)
    ? undefined
    : { sport, ...(raw['customSport'] === undefined ? {} : { customSport: raw['customSport'] }) };
  if (!Array.isArray(raw['players']) || !Array.isArray(raw['groups']))
    return fail('invalid-team', 'A team needs players and groups arrays.');
  const players: Player[] = [];
  for (let i = 0; i < raw['players'].length; i += 1) {
    const player = parsePlayer(raw['players'][i], i + 1);
    if (typeof player === 'string') return fail('invalid-player', player);
    players.push(player);
  }
  const groups: PlayerGroup[] = [];
  for (let i = 0; i < raw['groups'].length; i += 1) {
    const group = parseGroup(raw['groups'][i], i + 1);
    if (typeof group === 'string') return fail('invalid-group', group);
    groups.push(group);
  }
  const shortName = raw['shortName'];
  if (shortName !== undefined && (typeof shortName !== 'string' || shortName.trim().length > 12))
    return fail('invalid-team', 'The team short name must be text of at most 12 characters.');
  const season = raw['season'];
  if (season !== undefined && (typeof season !== 'string' || season.trim().length > 20))
    return fail('invalid-team', 'The team season must be text of at most 20 characters.');
  const logo = parseTeamMedia(raw['logo'], 'logo', 'image');
  if (typeof logo === 'string') return fail('invalid-team', logo);
  const opener = parseTeamMedia(raw['opener'], 'opener', 'image-or-video');
  if (typeof opener === 'string') return fail('invalid-team', opener);
  const closer = parseTeamMedia(raw['closer'], 'closer', 'image-or-video');
  if (typeof closer === 'string') return fail('invalid-team', closer);
  let introOrder: string[];
  if (version === 1) {
    const starting = groups.find((group) => V1_STARTING_GROUPS.includes(group.id));
    introOrder = legacy || !starting ? [] : starting.playerIds.slice();
  } else {
    const order = raw['introOrder'] ?? [];
    if (!Array.isArray(order) || order.some((item) => !validId(item)))
      return fail('invalid-team', 'The team has an invalid intro order.');
    introOrder = order.map((item) => String(item));
  }
  const team: Team = {
    version: 2,
    id: raw['id'],
    name: raw['name'].trim(),
    ...(typeof shortName === 'string' && shortName.trim() ? { shortName: shortName.trim() } : {}),
    ...(typeof season === 'string' && season.trim() ? { season: season.trim() } : {}),
    // A legacy team keeps a placeholder supported id; `legacy` is authoritative.
    sport: legacy ? 'volleyball' : (sport as SportId),
    colors: { primary: raw['colors']['primary'], secondary: raw['colors']['secondary'] },
    ...(logo === undefined ? {} : { logo }),
    players,
    groups,
    introOrder,
    ...(opener === undefined ? {} : { opener }),
    ...(closer === undefined ? {} : { closer }),
    ...(legacy === undefined ? {} : { legacy }),
  };
  const referenceError = validateTeamReferences(team);
  if (referenceError) return fail('invalid-group', referenceError);
  const readOnly = teamReadOnlyReason(team);
  return readOnly ? { ok: true, value: team, readOnly } : { ok: true, value: team };
}

function storedRef(
  ref: MediaRef | undefined,
  filePath: string,
  style: PathStyle,
): string | undefined {
  return ref ? storedPathFor(ref.path, filePath, style) : undefined;
}

export function serializeTeam(team: Team, filePath: string, style: PathStyle): string {
  return `${JSON.stringify(
    teamBody(team, (ref) => storedRef(ref, filePath, style)),
    null,
    2,
  )}\n`;
}

/**
 * The file-format object for a team. `stored` turns a media reference into
 * the string written to disk (relative to the file, or unchanged).
 */
export function teamBody(
  team: Team,
  stored: (ref: MediaRef | undefined) => string | undefined = (ref) => ref?.path,
): Record<string, unknown> {
  const optional = (key: string, value: unknown) => (value === undefined ? {} : { [key]: value });
  const players = team.players.map((player) => ({
    id: player.id,
    number: player.number,
    name: player.name,
    ...(player.position ? { position: player.position } : {}),
    media: {
      ...optional('photo', stored(player.media.photo)),
      ...optional('introVideo', stored(player.media.introVideo)),
    },
    ...(player.featuredStats && player.featuredStats.length > 0
      ? { featuredStats: player.featuredStats.slice(0, 4) }
      : {}),
  }));
  const groups = team.groups.map((group) => ({
    id: group.id,
    name: group.name,
    playerIds: group.playerIds.slice(),
    ...(group.maxPlayers === undefined ? {} : { maxPlayers: group.maxPlayers }),
  }));
  // A legacy team is written back in its original version 1 shape.
  if (team.legacy) {
    const body = {
      version: 1,
      id: team.id,
      name: team.name,
      sport: team.legacy.sport,
      colors: { ...team.colors },
      players,
      groups,
      ...optional('customSport', team.legacy.customSport),
    };
    return body;
  }
  const body = {
    version: TEAM_FORMAT_VERSION,
    id: team.id,
    name: team.name,
    ...optional('shortName', team.shortName),
    ...optional('season', team.season),
    sport: team.sport,
    colors: { ...team.colors },
    ...optional('logo', stored(team.logo)),
    players,
    groups,
    introOrder: team.introOrder.slice(),
    ...optional('opener', stored(team.opener)),
    ...optional('closer', stored(team.closer)),
  };
  return body;
}

export function resolveTeamPaths(team: Team, filePath: string, style: PathStyle): Team {
  const resolveRef = (ref: MediaRef | undefined): MediaRef | undefined =>
    ref ? { ...ref, path: resolveStoredPath(ref.path, filePath, style) } : undefined;
  const logo = resolveRef(team.logo);
  const opener = resolveRef(team.opener);
  const closer = resolveRef(team.closer);
  const { logo: _logo, opener: _opener, closer: _closer, ...rest } = team;
  return {
    ...rest,
    ...(logo === undefined ? {} : { logo }),
    ...(opener === undefined ? {} : { opener }),
    ...(closer === undefined ? {} : { closer }),
    players: team.players.map((player) => {
      const photo = resolveRef(player.media.photo);
      const introVideo = resolveRef(player.media.introVideo);
      return {
        ...player,
        media: {
          ...(photo === undefined ? {} : { photo }),
          ...(introVideo === undefined ? {} : { introVideo }),
        },
      };
    }),
  };
}
