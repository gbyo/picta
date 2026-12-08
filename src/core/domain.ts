/**
 * General Picta domain values.
 *
 * This module deliberately contains data and small value types only.  It does
 * not know about the native host, the DOM, files on disk, or a particular sport.
 */

export type MediaType = 'image' | 'video';

/** A path to media owned by a team or media set. */
export interface MediaRef {
  path: string;
  /** True when the controller could not find the path during its last check. */
  missing?: boolean;
}

export interface PlayerMedia {
  photo?: MediaRef;
  introVideo?: MediaRef;
}

/** A reusable, sport-neutral player. */
export interface Player {
  id: string;
  number: string;
  name: string;
  position?: string;
  media: PlayerMedia;
  /** Optional per-player override of the sport's board statistics. */
  featuredStats?: string[];
}

export interface PlayerGroup {
  id: string;
  name: string;
  /** Order is meaningful, especially for lineup cues. */
  playerIds: string[];
  maxPlayers?: number;
}

export interface TeamColors {
  primary: string;
  secondary: string;
}

export interface Team {
  version: 2;
  id: string;
  name: string;
  /** Up to six characters for tight score panels, e.g. "WILD". */
  shortName?: string;
  /** The season this roster is for, e.g. "2025" or "2025–26". */
  season?: string;
  sport: import('./sports.js').SportId;
  colors: TeamColors;
  logo?: MediaRef;
  players: Player[];
  groups: PlayerGroup[];
  /** Player ids in the order the starting lineup is introduced. */
  introOrder: string[];
  /** Played before the first player of the lineup intro. */
  opener?: MediaRef;
  /** Played after the last player of the lineup intro. */
  closer?: MediaRef;
  /**
   * Runtime only. Set when a version 1 file uses a sport this Picta no longer
   * supports; such a team is read-only and is written back unchanged as v1.
   */
  legacy?: LegacyTeamSport;
}

export interface LegacyTeamSport {
  sport: string;
  /** The v1 custom sport block, kept verbatim so it round-trips. */
  customSport?: unknown;
}

export type RawPlayerStats = Record<string, number>;

/** Event-only state.  It is intentionally not part of a reusable Team. */
export interface EventState {
  stats: Record<string, RawPlayerStats>;
  /** Live group overrides such as the current on-court or on-field players. */
  liveGroups: Record<string, string[]>;
  /** Match state belongs to a show/event, never to a reusable team file. */
  score?: ScoreState;
}

export interface MediaItem {
  id: string;
  type: MediaType;
  path: string;
  /** Images use this when no item override is provided. Videos ignore it. */
  durationSeconds?: number;
  /** Runtime-only existence marker; never serialized. */
  missing?: boolean;
}

export interface MediaSet {
  version: 1;
  name: string;
  items: MediaItem[];
  transition: 'none' | 'crossfade';
  imageSizing: 'fit' | 'fill';
  imageDurationSeconds: number;
}

export type MediaResource =
  { kind: 'inline'; data: MediaSet } | { kind: 'file'; path: string; data?: MediaSet };

export type TeamResource =
  { kind: 'inline'; data: Team } | { kind: 'file'; path: string; data?: Team };

export type ZoneRole = 'program' | 'live-board' | 'media' | 'blank';

export interface ZoneNode {
  type: 'zone';
  id: string;
  role: ZoneRole;
}

export interface SplitNode {
  type: 'split';
  /** columns means left/right; rows means top/bottom. */
  direction: 'columns' | 'rows';
  /** Share allocated to the first child. */
  ratio: number;
  first: LayoutNode;
  second: LayoutNode;
}

export type LayoutNode = ZoneNode | SplitNode;

export interface ShowBackground {
  kind: 'black' | 'primary' | 'secondary';
}

export interface PanelRect {
  /** Normalized coordinates in the inclusive 0..1 output canvas. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PanelContent =
  | { kind: 'media' }
  | { kind: 'media2' }
  | { kind: 'score' }
  | { kind: 'stats'; groupId?: string }
  | { kind: 'blank' };

export interface ScreenPanel {
  id: string;
  rect: PanelRect;
  content: PanelContent;
}

/** A complete, flat output composition. */
export interface Screen {
  id: string;
  name: string;
  panels: ScreenPanel[];
  background: ShowBackground;
  cueTargetPanelId?: string;
  /** Set only when a migrated unusual layout does not match an editable template. */
  importedLayout?: boolean;
}

export type ScoreSide = 'home' | 'away';
export type MatchFormat = 'best-of-3' | 'best-of-5';

export interface ScoreTeamState {
  name: string;
  primaryColor: string;
}

/** Volleyball event state. Rules are intentionally operator-driven. */
export interface VolleyballScoreState {
  sport: 'volleyball';
  home: ScoreTeamState;
  away: ScoreTeamState;
  homePoints: number;
  awayPoints: number;
  homeSets: number;
  awaySets: number;
  setNumber: number;
  serving: ScoreSide | null;
  matchFormat: MatchFormat;
}

/** Basketball event state. The operator drives periods, fouls and timeouts. */
export interface BasketballScoreState {
  sport: 'basketball';
  home: ScoreTeamState;
  away: ScoreTeamState;
  homePoints: number;
  awayPoints: number;
  /** 1-based. Periods past `regulationPeriods` are overtimes. */
  period: number;
  regulationPeriods: 2 | 4;
  /** Alternating-possession arrow; null when not shown. */
  possession: ScoreSide | null;
  /** Team fouls in the current period. */
  homeFouls: number;
  awayFouls: number;
  /** The opponent shoots bonus free throws from this many team fouls. */
  bonusFouls: number;
  homeTimeouts: number;
  awayTimeouts: number;
  /** Timeouts each team starts the game with. */
  timeoutsPerGame: number;
}

export type ScoreState = VolleyballScoreState | BasketballScoreState;

/** A reusable output composition and its live-board/background choices. */
export interface Scene {
  id: string;
  name: string;
  layout: LayoutNode;
  liveBoardGroupId?: string;
  background: ShowBackground;
}

/** An opponent entered by name only, without a roster file. */
export interface QuickOpponent {
  name: string;
  /** Up to six characters for tight score panels. */
  shortName?: string;
  color: string;
}

/** The other side of the scoreboard: a full team resource or a Quick Opponent. */
export type OpponentSlot =
  { kind: 'quick'; opponent: QuickOpponent } | { kind: 'team'; resource: TeamResource };

export interface ShowDocument {
  version: 4;
  media: MediaResource;
  /** The second, independent media rotation ("Media 2"). Optional in the file. */
  media2?: MediaResource;
  /** The team this show is produced for: roster, statistics and lineups. */
  team?: TeamResource;
  /** The scoreboard side `team` plays on. */
  teamSide: ScoreSide;
  opponent: OpponentSlot;
  event: EventState;
  screens: Screen[];
  defaultScreenId: string;
  /** @deprecated Runtime compatibility only; never written to a file. */
  scenes: Scene[];
  /** @deprecated Runtime compatibility only; never written to a file. */
  defaultSceneId: string;
}

export interface BoardColumn {
  id: string;
  shortLabel: string;
  label?: string;
}

export interface BoardRow {
  playerId: string;
  number: string;
  name: string;
  values: string[];
}

export interface BoardData {
  columns: BoardColumn[];
  rows: BoardRow[];
}

export interface PlayerCardCue {
  type: 'player-card';
  playerId: string;
  target: 'program' | 'full-board';
  holdMs: number;
  number: string;
  name: string;
  position: string;
  photo?: MediaRef;
  stats: { label: string; value: string }[];
}

export interface VideoCue {
  type: 'video';
  target: 'program' | 'full-board';
  path: string;
  playerId?: string;
  label?: string;
  /** Shown instead when the video cannot play (a lineup player's card). */
  fallback?: PlayerCardCue;
  /** Lineup opener or closer, for operator labels. */
  role?: 'opener' | 'closer';
}

export interface ImageCue {
  type: 'image';
  target: 'program' | 'full-board';
  path: string;
  holdMs: number;
  label?: string;
}

export interface GroupCue {
  type: 'group';
  target: 'program' | 'full-board';
  groupId: string;
  groupName: string;
  playerIds: string[];
}

export type Cue = PlayerCardCue | VideoCue | ImageCue | GroupCue;
