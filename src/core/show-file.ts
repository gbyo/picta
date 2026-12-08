/** `.picta` v4 parsing, serialization and in-memory migration of v1 to v3. */

import type {
  BasketballScoreState,
  LayoutNode,
  MediaItem,
  MediaResource,
  OpponentSlot,
  QuickOpponent,
  Scene,
  ScoreSide,
  ScoreState,
  ScoreTeamState,
  Screen,
  ShowDocument,
  Team,
  TeamResource,
  VolleyballScoreState,
} from './domain.js';
import { defaultMediaSet } from './media.js';
import { legacyLayoutToTree } from './layouts.js';
import { parseMediaSet, resolveMediaSetPaths, serializeMediaSet } from './media-set-file.js';
import { resolveStoredPath, storedPathFor, type PathStyle } from './paths.js';
import { validateScenes } from './scenes.js';
import { defaultScore, scoreForSport } from './score.js';
import { defaultScreens, flattenLegacyLayout, validateScreens } from './screens.js';
import {
  parseTeam,
  resolveTeamPaths,
  serializeTeam,
  teamBody,
  TEAM_FORMAT_VERSION,
} from './team-file.js';
import type { ParsedPicta } from './picta-file.js';

export const PICTA_V2_FORMAT_VERSION = 2;
export const PICTA_V3_FORMAT_VERSION = 3;
export const PICTA_V4_FORMAT_VERSION = 4;
export const PICTA_V2_MAX_SUPPORTED_VERSION = 4;
export const PICTA_FORMAT_VERSION = PICTA_V4_FORMAT_VERSION;
export const PICTA_MAX_SUPPORTED_VERSION = PICTA_V4_FORMAT_VERSION;

export type ShowParseErrorKind =
  | 'invalid-json'
  | 'not-an-object'
  | 'missing-version'
  | 'unsupported-version'
  | 'invalid-media'
  | 'invalid-team'
  | 'invalid-event'
  | 'invalid-scenes'
  | 'invalid-screens'
  | 'invalid-score'
  | 'invalid-opponent'
  | 'invalid-field';

export type ShowParseResult =
  { ok: true; value: ShowDocument } | { ok: false; kind: ShowParseErrorKind; message: string };

export interface LegacyShowDocumentV2 {
  version: 2;
  media: MediaResource;
  team?: TeamResource;
  event: { stats: Record<string, Record<string, number>>; liveGroups: Record<string, string[]> };
  scenes: Scene[];
  defaultSceneId: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(kind: ShowParseErrorKind, message: string): ShowParseResult {
  return { ok: false, kind, message };
}

function validPath(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && !value.includes('\0');
}

function hasExtension(path: string, extension: string): boolean {
  return path.toLowerCase().endsWith(`.${extension}`);
}

function parseMediaResource(value: unknown): MediaResource | string {
  if (!isObject(value) || (value['kind'] !== 'inline' && value['kind'] !== 'file'))
    return 'The show has an invalid media resource.';
  if (value['kind'] === 'file') {
    if (!validPath(value['path']) || !hasExtension(value['path'], 'pictaset'))
      return 'The show has an invalid media-set path.';
    if (value['data'] !== undefined) {
      const parsed = parseMediaSet(JSON.stringify(value['data']));
      if (!parsed.ok) return parsed.message;
      return { kind: 'file', path: value['path'], data: parsed.value };
    }
    return { kind: 'file', path: value['path'] };
  }
  const parsed = parseMediaSet(JSON.stringify(value['data']));
  if (!parsed.ok) return parsed.message;
  return { kind: 'inline', data: parsed.value };
}

function parseTeamResource(value: unknown): TeamResource | string {
  if (!isObject(value) || (value['kind'] !== 'inline' && value['kind'] !== 'file'))
    return 'The show has an invalid team resource.';
  if (value['kind'] === 'file') {
    if (!validPath(value['path']) || !hasExtension(value['path'], 'pictateam'))
      return 'The show has an invalid team path.';
    if (value['data'] !== undefined) {
      const parsed = parseTeam(JSON.stringify(value['data']));
      if (!parsed.ok) return parsed.message;
      return { kind: 'file', path: value['path'], data: parsed.value };
    }
    return { kind: 'file', path: value['path'] };
  }
  const parsed = parseTeam(JSON.stringify(value['data']));
  if (!parsed.ok) return parsed.message;
  return { kind: 'inline', data: parsed.value };
}

function parseScoreSides(
  value: Record<string, unknown>,
): { home: ScoreTeamState; away: ScoreTeamState } | null {
  const side = (raw: unknown): raw is { name: string; primaryColor: string } =>
    isObject(raw) && validPath(raw['name']) && typeof raw['primaryColor'] === 'string';
  const home = value['home'];
  const away = value['away'];
  if (!side(home) || !side(away)) return null;
  return {
    home: { name: home.name.trim(), primaryColor: home.primaryColor },
    away: { name: away.name.trim(), primaryColor: away.primaryColor },
  };
}

const whole = (raw: unknown, minimum: number): raw is number =>
  typeof raw === 'number' && Number.isInteger(raw) && raw >= minimum;

function parseVolleyballScore(value: Record<string, unknown>): VolleyballScoreState | string {
  const sides = parseScoreSides(value);
  if (!sides) return 'The show has invalid score teams.';
  if (
    !whole(value['homePoints'], 0) ||
    !whole(value['awayPoints'], 0) ||
    !whole(value['homeSets'], 0) ||
    !whole(value['awaySets'], 0) ||
    !whole(value['setNumber'], 1) ||
    ![null, 'home', 'away'].includes(value['serving'] as null | string) ||
    !['best-of-3', 'best-of-5'].includes(String(value['matchFormat']))
  )
    return 'The show has invalid score state.';
  return {
    sport: 'volleyball',
    ...sides,
    homePoints: value['homePoints'],
    awayPoints: value['awayPoints'],
    homeSets: value['homeSets'],
    awaySets: value['awaySets'],
    setNumber: value['setNumber'],
    serving: value['serving'] as ScoreSide | null,
    matchFormat: value['matchFormat'] as 'best-of-3' | 'best-of-5',
  };
}

function parseBasketballScore(value: Record<string, unknown>): BasketballScoreState | string {
  const sides = parseScoreSides(value);
  if (!sides) return 'The show has invalid score teams.';
  const counters = [
    'homePoints',
    'awayPoints',
    'homeFouls',
    'awayFouls',
    'homeTimeouts',
    'awayTimeouts',
    'timeoutsPerGame',
  ];
  if (
    counters.some((key) => !whole(value[key], 0)) ||
    !whole(value['period'], 1) ||
    !whole(value['bonusFouls'], 1) ||
    (value['regulationPeriods'] !== 2 && value['regulationPeriods'] !== 4) ||
    ![null, 'home', 'away'].includes(value['possession'] as null | string)
  )
    return 'The show has invalid score state.';
  const timeoutsPerGame = value['timeoutsPerGame'] as number;
  return {
    sport: 'basketball',
    ...sides,
    homePoints: value['homePoints'] as number,
    awayPoints: value['awayPoints'] as number,
    period: value['period'],
    regulationPeriods: value['regulationPeriods'],
    possession: value['possession'] as ScoreSide | null,
    homeFouls: value['homeFouls'] as number,
    awayFouls: value['awayFouls'] as number,
    bonusFouls: value['bonusFouls'],
    homeTimeouts: Math.min(value['homeTimeouts'] as number, timeoutsPerGame),
    awayTimeouts: Math.min(value['awayTimeouts'] as number, timeoutsPerGame),
    timeoutsPerGame,
  };
}

function parseScore(value: unknown, team?: Team): ScoreState | string {
  if (value === undefined) return defaultScore(team?.sport ?? 'volleyball', team);
  if (!isObject(value)) return 'The show has invalid score state.';
  if (value['sport'] === 'volleyball') return parseVolleyballScore(value);
  if (value['sport'] === 'basketball') return parseBasketballScore(value);
  return 'The show has invalid score state.';
}

function parseEvent(value: unknown, team?: Team): ShowDocument['event'] | string {
  if (!isObject(value)) return 'The show has invalid event state.';
  const rawStats = value['stats'] ?? {};
  const rawGroups = value['liveGroups'] ?? {};
  if (!isObject(rawStats) || !isObject(rawGroups)) return 'The show has invalid event state.';
  const stats: Record<string, Record<string, number>> = {};
  for (const [playerId, rawPlayerStats] of Object.entries(rawStats)) {
    if (!validPath(playerId) || !isObject(rawPlayerStats))
      return 'The show has invalid player statistics.';
    const counters: Record<string, number> = {};
    for (const [statId, rawValue] of Object.entries(rawPlayerStats)) {
      if (
        !validPath(statId) ||
        typeof rawValue !== 'number' ||
        !Number.isInteger(rawValue) ||
        rawValue < 0
      )
        return 'The show has invalid player statistics.';
      counters[statId] = rawValue;
    }
    stats[playerId] = counters;
  }
  const liveGroups: Record<string, string[]> = {};
  for (const [groupId, rawIds] of Object.entries(rawGroups)) {
    if (!validPath(groupId) || !Array.isArray(rawIds) || rawIds.some((id) => !validPath(id)))
      return 'The show has invalid live group state.';
    liveGroups[groupId] = [...new Set(rawIds.map((id) => String(id)))];
  }
  const score = parseScore(value['score'], team);
  if (typeof score === 'string') return score;
  return { stats, liveGroups, score };
}

export function validateShowEventReferences(
  event: ShowDocument['event'],
  ...teams: (Team | undefined)[]
): string | null {
  const present = teams.filter((item): item is Team => item !== undefined);
  if (present.length === 0) return null;
  const team = {
    players: present.flatMap((item) => item.players),
    groups: present.flatMap((item) => item.groups),
  };
  const playerIds = new Set(team.players.map((player) => player.id));
  for (const playerId of Object.keys(event.stats)) {
    if (!playerIds.has(playerId)) return `Event statistics reference missing player "${playerId}".`;
  }
  for (const [groupId, ids] of Object.entries(event.liveGroups)) {
    const group = team.groups.find((item) => item.id === groupId);
    if (!group) return `Live group state references missing group "${groupId}".`;
    if (ids.some((playerId) => !playerIds.has(playerId))) {
      return `Live group "${groupId}" references a missing player.`;
    }
    if (group.maxPlayers !== undefined && ids.length > group.maxPlayers) {
      return `Live group "${groupId}" exceeds its maximum player count.`;
    }
  }
  return null;
}

function screenContentRole(
  kind: Screen['panels'][number]['content']['kind'],
): 'program' | 'live-board' | 'media' | 'blank' {
  if (kind === 'score' || kind === 'stats') return 'live-board';
  if (kind === 'media2') return 'media';
  return kind === 'media' ? 'program' : 'blank';
}

/**
 * Temporary projection for the pre-v3 controller editor. The v3 file and
 * presentation renderer use Screens directly; this is not serialized.
 */
function legacySceneForScreen(screen: Screen): Scene {
  const zones = screen.panels.map((item) => ({
    type: 'zone' as const,
    id: item.id,
    role: screenContentRole(item.content.kind),
  }));
  let layout: LayoutNode = zones[0] ?? { type: 'zone', id: 'blank', role: 'blank' };
  if (zones.length === 2) {
    const [first, second] = screen.panels;
    const horizontal = Boolean(
      first && second && first.rect.height === 1 && second.rect.height === 1,
    );
    layout = {
      type: 'split',
      direction: horizontal ? 'columns' : 'rows',
      ratio: horizontal ? first!.rect.width : first!.rect.height,
      first: zones[0]!,
      second: zones[1]!,
    };
  }
  const stats = screen.panels.find((item) => item.content.kind === 'stats');
  return {
    id: screen.id,
    name: screen.name,
    layout,
    ...(stats?.content.kind === 'stats' && stats.content.groupId
      ? { liveBoardGroupId: stats.content.groupId }
      : {}),
    background: { ...screen.background },
  };
}

type ShowCore = Omit<ShowDocument, 'scenes' | 'defaultSceneId'>;

/** A v1–v3 show, before it gains v4 sides. */
type PreV4Core = Omit<ShowCore, 'version' | 'teamSide' | 'opponent'>;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function quickFrom(side: ScoreTeamState): QuickOpponent {
  return {
    name: side.name,
    color: HEX_COLOR.test(side.primaryColor) ? side.primaryColor : '#4b5563',
  };
}

/**
 * v3 → v4: the loaded team keeps the side the score shows it on (home unless
 * only the away name matches), and the other score side becomes a Quick
 * Opponent with the same name and colour.
 */
function upgradeToV4(core: PreV4Core): ShowDocument {
  const team = core.team?.data;
  const score = core.event.score ?? defaultScore(team?.sport ?? 'volleyball', team);
  const teamSide: ScoreSide =
    team && score.away.name === team.name && score.home.name !== team.name ? 'away' : 'home';
  const other = teamSide === 'home' ? 'away' : 'home';
  return reconcileScoreSport(
    withLegacyProjection({
      ...core,
      version: 4,
      teamSide,
      opponent: { kind: 'quick', opponent: quickFrom(score[other]) },
      event: { ...core.event, score },
    }),
  );
}

/**
 * Keep the event score in the loaded team's sport. A v3 show always stored a
 * volleyball score, even for a basketball team. Call again after a file-backed
 * team has been loaded.
 */
export function reconcileScoreSport(show: ShowDocument): ShowDocument {
  const team = show.team?.data;
  const score = show.event.score;
  if (!team || team.legacy || !score || score.sport === team.sport) return show;
  return { ...show, event: { ...show.event, score: scoreForSport(score, team.sport) } };
}

/** The opponent as the scoreboard shows it: a Quick Opponent or a team resource. */
export function opponentScoreTeam(show: Pick<ShowDocument, 'opponent'>): ScoreTeamState {
  if (show.opponent.kind === 'quick')
    return { name: show.opponent.opponent.name, primaryColor: show.opponent.opponent.color };
  const team = show.opponent.resource.data;
  return team
    ? { name: team.name, primaryColor: team.colors.primary }
    : { name: 'Opponent', primaryColor: '#4b5563' };
}

function withLegacyProjection(core: ShowCore): ShowDocument {
  return {
    ...core,
    scenes: core.screens.map(legacySceneForScreen),
    defaultSceneId: core.defaultScreenId,
  };
}

export function parsePictaV2(text: string): ShowParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('invalid-json', 'This show file is not valid JSON.');
  }
  if (!isObject(raw)) return fail('not-an-object', 'This does not look like a Picta show.');
  const version = raw['version'];
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return fail('missing-version', 'This show has no valid version.');
  if (version > PICTA_V2_MAX_SUPPORTED_VERSION)
    return fail(
      'unsupported-version',
      `This show uses version ${version}. Update Picta to open it.`,
    );
  if (version === PICTA_V4_FORMAT_VERSION) return parsePictaV4(text);
  if (version === PICTA_V3_FORMAT_VERSION) return parsePictaV3(text);
  if (version !== PICTA_V2_FORMAT_VERSION)
    return fail(
      'unsupported-version',
      `This parser expects Picta show version ${PICTA_V2_FORMAT_VERSION}.`,
    );
  const media = parseMediaResource(raw['media']);
  if (typeof media === 'string') return fail('invalid-media', media);
  const team = raw['team'] === undefined ? undefined : parseTeamResource(raw['team']);
  if (typeof team === 'string') return fail('invalid-team', team);
  const event = parseEvent(raw['event'] ?? {}, team?.data);
  if (typeof event === 'string') return fail('invalid-event', event);
  const referenceError = validateShowEventReferences(event, team?.data);
  if (referenceError) return fail('invalid-event', referenceError);
  let scenesValue: unknown = raw['scenes'];
  let defaultSceneId: unknown = raw['defaultSceneId'];
  // PR #1 briefly used a single layout at the top level. Read that shape as
  // one scene, but always return the final v2 scenes schema to callers.
  if (scenesValue === undefined) {
    const layout = raw['layout'];
    const background = raw['background'] ?? { kind: 'black' };
    const groupId = raw['liveBoardGroupId'];
    scenesValue = [
      {
        id: 'scene-1',
        name: 'Default',
        layout,
        ...(groupId === undefined ? {} : { liveBoardGroupId: groupId }),
        background,
      },
    ];
    defaultSceneId = 'scene-1';
  }
  const sceneCheck = validateScenes(scenesValue, defaultSceneId, team?.data);
  if (!sceneCheck.ok) return fail('invalid-scenes', sceneCheck.message);
  const screens = sceneCheck.scenes.map<Screen>((scene) => {
    const panels = flattenLegacyLayout(scene.layout, scene.liveBoardGroupId);
    const mediaPanel = panels.find((item) => item.content.kind === 'media');
    return {
      id: scene.id,
      name: scene.name,
      panels,
      background: { ...scene.background },
      ...(mediaPanel ? { cueTargetPanelId: mediaPanel.id } : {}),
      ...(panels.length > 2 ? { importedLayout: true } : {}),
    };
  });
  return {
    ok: true,
    value: upgradeToV4({
      media,
      ...(team === undefined ? {} : { team }),
      event,
      screens,
      defaultScreenId: sceneCheck.defaultSceneId,
    }),
  };
}

export function parsePictaV3(text: string): ShowParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('invalid-json', 'This show file is not valid JSON.');
  }
  if (!isObject(raw)) return fail('not-an-object', 'This does not look like a Picta show.');
  if (raw['version'] !== PICTA_V3_FORMAT_VERSION)
    return fail(
      'unsupported-version',
      `This parser expects Picta show version ${PICTA_V3_FORMAT_VERSION}.`,
    );
  const media = parseMediaResource(raw['media']);
  if (typeof media === 'string') return fail('invalid-media', media);
  const team = raw['team'] === undefined ? undefined : parseTeamResource(raw['team']);
  if (typeof team === 'string') return fail('invalid-team', team);
  const event = parseEvent(raw['event'] ?? {}, team?.data);
  if (typeof event === 'string') return fail('invalid-event', event);
  const referenceError = validateShowEventReferences(event, team?.data);
  if (referenceError) return fail('invalid-event', referenceError);
  const checked = validateScreens(raw['screens'], raw['defaultScreenId']);
  if (!checked.ok) return fail('invalid-screens', checked.message);
  return {
    ok: true,
    value: upgradeToV4({
      media,
      ...(team === undefined ? {} : { team }),
      event,
      screens: checked.screens,
      defaultScreenId: checked.defaultScreenId,
    }),
  };
}

function parseQuickOpponent(value: Record<string, unknown>): QuickOpponent | string {
  const name = value['name'];
  const shortName = value['shortName'];
  if (!validPath(name)) return 'A Quick Opponent needs a name.';
  if (shortName !== undefined && (typeof shortName !== 'string' || shortName.trim().length > 12))
    return 'A Quick Opponent short name must be text of at most 12 characters.';
  if (typeof value['color'] !== 'string' || !HEX_COLOR.test(value['color']))
    return 'A Quick Opponent needs a hex colour.';
  return {
    name: name.trim(),
    ...(typeof shortName === 'string' && shortName.trim() ? { shortName: shortName.trim() } : {}),
    color: value['color'],
  };
}

type ParsedSide =
  { kind: 'team'; resource: TeamResource } | { kind: 'quick'; opponent: QuickOpponent };

function parseSide(value: unknown, label: string): ParsedSide | string {
  if (!isObject(value)) return `The show has no ${label} side.`;
  if (value['kind'] === 'team') {
    const resource = parseTeamResource(value['team']);
    return typeof resource === 'string' ? resource : { kind: 'team', resource };
  }
  if (value['kind'] === 'quick') {
    const opponent = parseQuickOpponent(value);
    return typeof opponent === 'string' ? opponent : { kind: 'quick', opponent };
  }
  return `The show has an invalid ${label} side.`;
}

export function parsePictaV4(text: string): ShowParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('invalid-json', 'This show file is not valid JSON.');
  }
  if (!isObject(raw)) return fail('not-an-object', 'This does not look like a Picta show.');
  if (raw['version'] !== PICTA_V4_FORMAT_VERSION)
    return fail(
      'unsupported-version',
      `This parser expects Picta show version ${PICTA_V4_FORMAT_VERSION}.`,
    );
  const media = parseMediaResource(raw['media']);
  if (typeof media === 'string') return fail('invalid-media', media);
  const media2 = raw['media2'] === undefined ? undefined : parseMediaResource(raw['media2']);
  if (typeof media2 === 'string') return fail('invalid-media', `Media 2: ${media2}`);
  const home = parseSide(raw['home'], 'home');
  if (typeof home === 'string') return fail('invalid-opponent', home);
  const away = parseSide(raw['away'], 'away');
  if (typeof away === 'string') return fail('invalid-opponent', away);
  // The show's own team is the home team when home has one, else the away team.
  const teamSide: ScoreSide = home.kind === 'team' || away.kind !== 'team' ? 'home' : 'away';
  const own = teamSide === 'home' ? home : away;
  const other = teamSide === 'home' ? away : home;
  const team = own.kind === 'team' ? own.resource : undefined;
  const opponent: OpponentSlot =
    other.kind === 'team'
      ? { kind: 'team', resource: other.resource }
      : { kind: 'quick', opponent: other.opponent };
  const event = parseEvent(raw['event'] ?? {}, team?.data);
  if (typeof event === 'string') return fail('invalid-event', event);
  const referenceError = validateShowEventReferences(
    event,
    team?.data,
    opponent.kind === 'team' ? opponent.resource.data : undefined,
  );
  if (referenceError) return fail('invalid-event', referenceError);
  const checked = validateScreens(raw['screens'], raw['defaultScreenId']);
  if (!checked.ok) return fail('invalid-screens', checked.message);
  return {
    ok: true,
    value: reconcileScoreSport(
      withLegacyProjection({
        version: 4,
        media,
        ...(media2 === undefined ? {} : { media2 }),
        ...(team === undefined ? {} : { team }),
        teamSide,
        opponent,
        event,
        screens: checked.screens,
        defaultScreenId: checked.defaultScreenId,
      }),
    ),
  };
}

export function parseShow(text: string): ShowParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('invalid-json', 'This show file is not valid JSON.');
  }
  if (!isObject(raw)) return fail('not-an-object', 'This does not look like a Picta show.');
  if (raw['version'] === PICTA_V4_FORMAT_VERSION) return parsePictaV4(text);
  return raw['version'] === PICTA_V3_FORMAT_VERSION ? parsePictaV3(text) : parsePictaV2(text);
}

function serializeInlineMedia(
  set: import('./domain.js').MediaSet,
  filePath: string,
  style: PathStyle,
): Record<string, unknown> {
  return JSON.parse(serializeMediaSet(set, filePath, style)) as Record<string, unknown>;
}

function serializeMediaResource(
  resource: MediaResource,
  filePath: string,
  style: PathStyle,
): Record<string, unknown> {
  return resource.kind === 'inline'
    ? { kind: 'inline', data: serializeInlineMedia(resource.data, filePath, style) }
    : { kind: 'file', path: storedPathFor(resource.path, filePath, style) };
}

function serializeTeamResource(
  resource: TeamResource,
  filePath: string,
  style: PathStyle,
): Record<string, unknown> {
  return resource.kind === 'inline'
    ? {
        kind: 'inline',
        data: JSON.parse(serializeTeam(resource.data, filePath, style)) as Record<string, unknown>,
      }
    : { kind: 'file', path: storedPathFor(resource.path, filePath, style) };
}

export function serializePictaV2(
  show: LegacyShowDocumentV2 | ShowDocument,
  filePath: string,
  style: PathStyle,
): string {
  const body: Record<string, unknown> = {
    version: PICTA_V2_FORMAT_VERSION,
    media: serializeMediaResource(show.media, filePath, style),
    ...(show.team === undefined ? {} : { team: serializeTeamResource(show.team, filePath, style) }),
    event: {
      stats: show.event.stats,
      liveGroups: show.event.liveGroups,
    },
    scenes: show.scenes,
    defaultSceneId: show.defaultSceneId,
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}

function serializeQuick(opponent: QuickOpponent): Record<string, unknown> {
  return {
    kind: 'quick',
    name: opponent.name,
    ...(opponent.shortName ? { shortName: opponent.shortName } : {}),
    color: opponent.color,
  };
}

/**
 * The v4 file shape of an in-memory show with its resources left exactly as
 * they are in memory (absolute paths, loaded data). Recovery snapshots use
 * it so `parseShow` can read them back.
 */
export function inMemoryShowBody(show: ShowDocument): Record<string, unknown> {
  const plainTeam = (resource: TeamResource) =>
    resource.data ? { ...resource, data: teamBody(resource.data) } : resource;
  const score =
    show.event.score ?? defaultScore(show.team?.data?.sport ?? 'volleyball', show.team?.data);
  const own = show.team
    ? { kind: 'team', team: plainTeam(show.team) }
    : serializeQuick(quickFrom(score[show.teamSide]));
  const other =
    show.opponent.kind === 'team'
      ? { kind: 'team', team: plainTeam(show.opponent.resource) }
      : serializeQuick(show.opponent.opponent);
  return {
    version: PICTA_V4_FORMAT_VERSION,
    media: show.media,
    ...(show.media2 === undefined ? {} : { media2: show.media2 }),
    home: show.teamSide === 'home' ? own : other,
    away: show.teamSide === 'home' ? other : own,
    event: { ...show.event, score },
    screens: show.screens,
    defaultScreenId: show.defaultScreenId,
  };
}

/** New and updated shows are always written as v4. */
export function serializeShow(show: ShowDocument, filePath: string, style: PathStyle): string {
  const score =
    show.event.score ?? defaultScore(show.team?.data?.sport ?? 'volleyball', show.team?.data);
  const own = show.team
    ? { kind: 'team', team: serializeTeamResource(show.team, filePath, style) }
    : serializeQuick(quickFrom(score[show.teamSide]));
  const other =
    show.opponent.kind === 'team'
      ? { kind: 'team', team: serializeTeamResource(show.opponent.resource, filePath, style) }
      : serializeQuick(show.opponent.opponent);
  const body: Record<string, unknown> = {
    version: PICTA_V4_FORMAT_VERSION,
    media: serializeMediaResource(show.media, filePath, style),
    ...(show.media2 === undefined
      ? {}
      : { media2: serializeMediaResource(show.media2, filePath, style) }),
    home: show.teamSide === 'home' ? own : other,
    away: show.teamSide === 'home' ? other : own,
    event: {
      stats: show.event.stats,
      liveGroups: show.event.liveGroups,
      score,
    },
    screens: show.screens,
    defaultScreenId: show.defaultScreenId,
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}

export function resolveShowPaths(
  show: ShowDocument,
  filePath: string,
  style: PathStyle,
): ShowDocument {
  const resolveMedia = (resource: MediaResource): MediaResource =>
    resource.kind === 'inline'
      ? { kind: 'inline', data: resolveMediaSetPaths(resource.data, filePath, style) }
      : {
          kind: 'file',
          path: resolveStoredPath(resource.path, filePath, style),
          ...(resource.data ? { data: resolveMediaSetPaths(resource.data, filePath, style) } : {}),
        };
  const resolveTeam = (resource: TeamResource): TeamResource =>
    resource.kind === 'inline'
      ? { kind: 'inline', data: resolveTeamPaths(resource.data, filePath, style) }
      : {
          kind: 'file',
          path: resolveStoredPath(resource.path, filePath, style),
          ...(resource.data ? { data: resolveTeamPaths(resource.data, filePath, style) } : {}),
        };
  return {
    ...show,
    media: resolveMedia(show.media),
    ...(show.media2 === undefined ? {} : { media2: resolveMedia(show.media2) }),
    ...(show.team === undefined ? {} : { team: resolveTeam(show.team) }),
    opponent:
      show.opponent.kind === 'team'
        ? { kind: 'team', resource: resolveTeam(show.opponent.resource) }
        : show.opponent,
  };
}

/** Convert a real v1 parse result without rewriting the source file. */
export function migratePictaV1(parsed: ParsedPicta): ShowDocument {
  const media = defaultMediaSet('Inline Media');
  media.imageDurationSeconds = parsed.intervalSeconds;
  media.transition = parsed.transition;
  media.imageSizing = parsed.imageSizing;
  media.items = parsed.storedPaths.map<MediaItem>((path, index) => ({
    id: `media-v1-${index + 1}`,
    type: 'image',
    path,
  }));
  let team: Team | undefined;
  const stats: Record<string, Record<string, number>> = {};
  const liveIds: string[] = [];
  if (parsed.roster.length > 0) {
    const players = parsed.roster.map((player, index) => {
      const id = `player-v1-${index + 1}`;
      stats[id] = {
        kills: player.stats.kills,
        assists: player.stats.assists,
        digs: player.stats.digs,
        blockSolos: player.stats.blocks,
      };
      if (player.onCourt) liveIds.push(id);
      return {
        id,
        number: player.number,
        name: player.name,
        ...(player.position ? { position: player.position } : {}),
        media: {},
      };
    });
    team = {
      version: TEAM_FORMAT_VERSION,
      id: 'team-v1-inline',
      name: 'Imported Team',
      sport: 'volleyball',
      colors: { primary: '#111111', secondary: '#ffffff' },
      players,
      introOrder: players.map((player) => player.id),
      groups: [
        {
          id: 'starting-lineup',
          name: 'Starting Lineup',
          playerIds: players.map((player) => player.id),
        },
        { id: 'on-court', name: 'On Court', playerIds: liveIds },
      ],
    };
  }
  const legacyLayout = legacyLayoutToTree(parsed.layout);
  const legacyScene: Scene = {
    id: 'screen-1',
    name: 'Imported Screen',
    layout: legacyLayout,
    ...(team === undefined ? {} : { liveBoardGroupId: 'on-court' }),
    background: { kind: 'black' },
  };
  const panels = flattenLegacyLayout(legacyLayout, team === undefined ? undefined : 'on-court');
  const importedScreen: Screen = {
    id: legacyScene.id,
    name: legacyScene.name,
    panels,
    background: { kind: 'black' },
    ...(panels.find((item) => item.content.kind === 'media')
      ? { cueTargetPanelId: panels.find((item) => item.content.kind === 'media')!.id }
      : {}),
  };
  return upgradeToV4({
    media: { kind: 'inline', data: media },
    ...(team === undefined ? {} : { team: { kind: 'inline', data: team } }),
    event: {
      stats,
      liveGroups: liveIds.length > 0 ? { 'on-court': liveIds } : {},
      score: defaultScore('volleyball', team),
    },
    screens: [importedScreen],
    defaultScreenId: importedScreen.id,
  });
}

/** Default document for a new volleyball-oriented show. */
export function defaultShowDocument(): ShowDocument {
  const screenSet = defaultScreens();
  return withLegacyProjection({
    version: 4,
    media: { kind: 'inline', data: defaultMediaSet('Inline Media') },
    teamSide: 'home',
    opponent: { kind: 'quick', opponent: { name: 'Opponent', color: '#4b5563' } },
    event: { stats: {}, liveGroups: {}, score: defaultScore('volleyball') },
    ...screenSet,
  });
}
