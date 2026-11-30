/**
 * Sport definitions.
 *
 * Controllers and renderers consume these definitions rather than branching
 * on a sport id.  A sport describes labels, positions, counters and useful
 * default groups; the shared player and board code remains sport-neutral.
 */

import type {
  BoardColumn,
  BoardData,
  BoardRow,
  Player,
  PlayerGroup,
  RawPlayerStats,
  Team,
} from './domain.js';

export interface PositionDefinition {
  id: string;
  label: string;
  shortLabel: string;
}

export interface StatDefinition {
  id: string;
  label: string;
  shortLabel: string;
  /** Lower values are removed first when a board becomes too narrow. */
  priority: number;
}

export interface GroupPreset {
  id: string;
  name: string;
  maxPlayers?: number;
}

export interface SportDefinition {
  id: string;
  name: string;
  positions: PositionDefinition[];
  stats: StatDefinition[];
  defaultGroups: GroupPreset[];
  defaultFeaturedStats: string[];
  defaultBoardStats: string[];
  /** Optional compound actions, keyed by the action that the operator taps. */
  compoundActions?: Record<string, string[]>;
}

export const SPORT_IDS = ['volleyball', 'basketball'] as const;

export type SportId = (typeof SPORT_IDS)[number];

export function isSportId(value: unknown): value is SportId {
  return typeof value === 'string' && (SPORT_IDS as readonly string[]).includes(value);
}

const stat = (id: string, label: string, shortLabel: string, priority: number): StatDefinition => ({
  id,
  label,
  shortLabel,
  priority,
});

const position = (
  id: string,
  label: string,
  shortLabel = id.toUpperCase(),
): PositionDefinition => ({
  id,
  label,
  shortLabel,
});

const group = (id: string, name: string, maxPlayers?: number): GroupPreset => ({
  id,
  name,
  ...(maxPlayers === undefined ? {} : { maxPlayers }),
});

const VOLLEYBALL: SportDefinition = {
  id: 'volleyball',
  name: 'Volleyball',
  positions: [
    position('outside-hitter', 'Outside Hitter', 'OH'),
    position('opposite', 'Opposite', 'OPP'),
    position('middle-blocker', 'Middle Blocker', 'MB'),
    position('setter', 'Setter', 'S'),
    position('libero', 'Libero', 'L'),
    position('defensive-specialist', 'Defensive Specialist', 'DS'),
  ],
  stats: [
    stat('kills', 'Kills', 'K', 100),
    stat('attackErrors', 'Attack Errors', 'E', 35),
    stat('attempts', 'Attempts', 'TA', 90),
    stat('assists', 'Assists', 'A', 80),
    stat('aces', 'Aces', 'SA', 75),
    stat('serviceErrors', 'Service Errors', 'SE', 20),
    stat('digs', 'Digs', 'D', 70),
    stat('blockSolos', 'Block Solos', 'BS', 60),
    stat('blockAssists', 'Block Assists', 'BA', 55),
  ],
  defaultGroups: [group('starting-lineup', 'Starting Lineup', 6), group('on-court', 'On Court', 6)],
  defaultFeaturedStats: ['kills', 'digs', 'aces'],
  defaultBoardStats: ['kills', 'assists', 'digs', 'blockSolos'],
  compoundActions: {
    kills: ['attempts'],
    attackErrors: ['attempts'],
  },
};

const BASKETBALL: SportDefinition = {
  id: 'basketball',
  name: 'Basketball',
  positions: [
    position('point-guard', 'Point Guard', 'PG'),
    position('shooting-guard', 'Shooting Guard', 'SG'),
    position('small-forward', 'Small Forward', 'SF'),
    position('power-forward', 'Power Forward', 'PF'),
    position('center', 'Center', 'C'),
  ],
  stats: [
    stat('points', 'Points', 'PTS', 100),
    stat('rebounds', 'Rebounds', 'REB', 80),
    stat('assists', 'Assists', 'AST', 75),
    stat('steals', 'Steals', 'STL', 60),
    stat('blocks', 'Blocks', 'BLK', 55),
    stat('fouls', 'Fouls', 'PF', 20),
  ],
  defaultGroups: [group('starters', 'Starters', 5), group('on-court', 'On Court', 5)],
  defaultFeaturedStats: ['points', 'rebounds', 'assists'],
  defaultBoardStats: ['points', 'rebounds', 'assists', 'steals'],
};

const BUILT_INS: Record<SportId, SportDefinition> = {
  volleyball: VOLLEYBALL,
  basketball: BASKETBALL,
};

function copyDefinition(definition: SportDefinition): SportDefinition {
  return {
    ...definition,
    positions: definition.positions.map((item) => ({ ...item })),
    stats: definition.stats.map((item) => ({ ...item })),
    defaultGroups: definition.defaultGroups.map((item) => ({ ...item })),
    defaultFeaturedStats: definition.defaultFeaturedStats.slice(),
    defaultBoardStats: definition.defaultBoardStats.slice(),
  };
}

export function sportDefinition(id: SportId): SportDefinition {
  return BUILT_INS[id];
}

export const getSportDefinition = sportDefinition;

/**
 * A team from an older Picta whose sport is no longer supported. It has no
 * statistics or positions; the team opens read-only so it is never rewritten.
 */
export function unsupportedSportDefinition(sport: string): SportDefinition {
  return {
    id: sport,
    name: `${sport.charAt(0).toUpperCase()}${sport.slice(1)} (not supported)`,
    positions: [],
    stats: [],
    defaultGroups: [],
    defaultFeaturedStats: [],
    defaultBoardStats: [],
  };
}

/** The definition a team's players and statistics use. */
export function teamSportDefinition(team: Pick<Team, 'sport' | 'legacy'>): SportDefinition {
  return team.legacy ? unsupportedSportDefinition(team.legacy.sport) : sportDefinition(team.sport);
}

export function allSports(): SportDefinition[] {
  return SPORT_IDS.map((id) => copyDefinition(BUILT_INS[id]));
}

export function defaultGroupsForSport(definition: SportDefinition): PlayerGroup[] {
  return definition.defaultGroups.map((preset) => ({
    id: preset.id,
    name: preset.name,
    ...(preset.maxPlayers === undefined ? {} : { maxPlayers: preset.maxPlayers }),
    playerIds: [],
  }));
}

export function emptyRawStats(definition: SportDefinition): RawPlayerStats {
  return Object.fromEntries(definition.stats.map((item) => [item.id, 0]));
}

function counter(value: number | undefined): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(9999, Math.floor(value as number))) : 0;
}

/** Apply one operator action, including sport-defined compound counters. */
export function recordStat(
  definition: SportDefinition,
  stats: RawPlayerStats,
  statId: string,
  delta = 1,
): RawPlayerStats {
  const known = definition.stats.some((item) => item.id === statId);
  if (!known || !Number.isFinite(delta)) return { ...stats };
  const next = { ...stats };
  next[statId] = counter((next[statId] ?? 0) + delta);
  for (const compound of definition.compoundActions?.[statId] ?? []) {
    next[compound] = counter((next[compound] ?? 0) + delta);
  }
  return next;
}

export function setRawStat(
  definition: SportDefinition,
  stats: RawPlayerStats,
  statId: string,
  value: number,
): RawPlayerStats {
  if (!definition.stats.some((item) => item.id === statId) || !Number.isFinite(value))
    return { ...stats };
  return { ...stats, [statId]: counter(value) };
}

export interface VolleyballDerivedStats {
  hittingPercentage: number | null;
  totalBlocks: number;
  points: number;
}

export function volleyballDerivedStats(stats: RawPlayerStats): VolleyballDerivedStats {
  const kills = counter(stats['kills']);
  const errors = counter(stats['attackErrors']);
  const attempts = counter(stats['attempts']);
  const blockSolos = counter(stats['blockSolos']);
  const blockAssists = counter(stats['blockAssists']);
  const aces = counter(stats['aces']);
  return {
    hittingPercentage: attempts > 0 ? (kills - errors) / attempts : null,
    totalBlocks: blockSolos + blockAssists / 2,
    points: kills + aces + blockSolos + blockAssists / 2,
  };
}

export function featuredStatIds(player: Player, definition: SportDefinition): string[] {
  const allowed = new Set(definition.stats.map((item) => item.id));
  const selected = (player.featuredStats ?? definition.defaultFeaturedStats).filter((id) =>
    allowed.has(id),
  );
  return selected.slice(0, 4);
}

export function boardStatDefinitions(
  definition: SportDefinition,
  player?: Player,
): StatDefinition[] {
  const ids = player ? featuredStatIds(player, definition) : definition.defaultBoardStats;
  const byId = new Map(definition.stats.map((item) => [item.id, item]));
  return ids
    .map((id) => byId.get(id))
    .filter((item): item is StatDefinition => item !== undefined)
    .slice(0, 4);
}

export function formatBoardData(
  players: readonly Player[],
  group: PlayerGroup | undefined,
  definition: SportDefinition,
  statsByPlayer: Record<string, RawPlayerStats>,
): BoardData {
  const ordered = group
    ? group.playerIds
        .map((id) => players.find((player) => player.id === id))
        .filter((item): item is Player => item !== undefined)
    : [];
  const columns = boardStatDefinitions(definition).map<BoardColumn>((item) => ({
    id: item.id,
    shortLabel: item.shortLabel,
    label: item.label,
  }));
  const rows = ordered.map<BoardRow>((player) => {
    const stats = statsByPlayer[player.id] ?? {};
    return {
      playerId: player.id,
      number: player.number,
      name: player.name,
      values: columns.map((column) => String(counter(stats[column.id]))),
    };
  });
  return { columns, rows };
}
