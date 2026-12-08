/**
 * Planning a portable export of a show: which files to copy where, and the
 * show document that refers to the copies.
 *
 * Pure: nothing here touches a disk. The caller copies `copies`, then writes
 * `serializeExportedShow(plan)` as the show file.
 *
 * Layout of an export folder:
 *
 *     <folder>/<Show>.picta
 *     <folder>/Media/…      Media 1 items
 *     <folder>/Media 2/…    Media 2 items
 *     <folder>/Team/…       logo, photos, intro videos, opener, closer
 *     <folder>/Opponent/…   the same, for an opponent that is a full team
 *
 * Linked `.pictaset` and `.pictateam` files are embedded in the exported show
 * as inline data instead of being copied. The exported show is then one file
 * plus media, with no second document to lose track of, and its paths are all
 * relative to it. A file that was linked but never loaded has nothing to embed
 * and stays linked at its original path (reported in `unlinked`).
 */

import type {
  MediaItem,
  MediaRef,
  MediaResource,
  MediaSet,
  ShowDocument,
  Team,
  TeamResource,
} from './domain.js';
import { isAbsolutePath, normalizeAbsolute, resolvePath, type PathStyle } from './paths.js';
import { serializeShow } from './show-file.js';

export type ExportFolder = 'Media' | 'Media 2' | 'Team' | 'Opponent';

export interface ExportCopy {
  /** The original file, as the show refers to it. */
  from: string;
  /** Where the copy goes: an absolute, platform-native path inside the export. */
  to: string;
  /** The same place relative to the export folder, written with forward slashes. */
  relative: string;
  folder: ExportFolder;
}

export interface UnlinkedResource {
  kind: 'media-set' | 'team';
  path: string;
}

export interface ExportPlan {
  /** The show with every media path pointing at its copy and linked files embedded. */
  show: ShowDocument;
  showFileName: string;
  /** Absolute path the show file is written to. */
  showPath: string;
  copies: ExportCopy[];
  unlinked: UnlinkedResource[];
}

export interface ExportPlanOptions {
  /** Absolute path of the (new) export folder. */
  exportDir: string;
  /** Used for the show file name; sanitized here. */
  showName: string;
  style: PathStyle;
}

const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_NAME_LENGTH = 120;

/**
 * A file or folder name that is valid on Windows, macOS and Linux. Exports are
 * made to be opened on another computer, so the strictest rules apply
 * whatever the current OS allows.
 */
export function safeFileName(name: string, fallback = 'file'): string {
  let clean = name
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');
  if (clean === '') clean = fallback;
  const dot = clean.lastIndexOf('.');
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : '';
  const room = Math.max(1, MAX_NAME_LENGTH - ext.length);
  let shortened = stem.length > room ? stem.slice(0, room).replace(/[. ]+$/, '') : stem;
  if (shortened === '') shortened = fallback;
  // "CON.png" is reserved on Windows just like "CON".
  if (RESERVED_NAMES.test(shortened)) shortened = `_${shortened}`;
  return `${shortened}${ext}`;
}

function lastSegment(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

/**
 * Hands out one unique destination per distinct source file. The same source
 * always gets the same destination; two different files with the same name
 * (from different folders) get `name.png` and `name 2.png`. Uniqueness ignores
 * case, because the destination may be a case-insensitive disk.
 */
class Placer {
  readonly copies: ExportCopy[] = [];
  readonly #bySource = new Map<string, ExportCopy>();
  readonly #taken = new Set<string>();
  constructor(
    private readonly exportDir: string,
    private readonly style: PathStyle,
  ) {}

  #sourceKey(path: string): string {
    const key = isAbsolutePath(path, this.style) ? normalizeAbsolute(path, this.style) : path;
    return this.style === 'win32' ? key.toLowerCase() : key;
  }

  place(source: string, folder: ExportFolder): string {
    const key = this.#sourceKey(source);
    const known = this.#bySource.get(key);
    if (known) return known.to;
    const name = safeFileName(lastSegment(source));
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let relative = `${folder}/${name}`;
    for (let n = 2; this.#taken.has(relative.toLowerCase()); n += 1) {
      relative = `${folder}/${stem} ${n}${ext}`;
    }
    this.#taken.add(relative.toLowerCase());
    const copy: ExportCopy = {
      from: source,
      to: resolvePath(this.exportDir, relative, this.style),
      relative,
      folder,
    };
    this.#bySource.set(key, copy);
    this.copies.push(copy);
    return copy.to;
  }
}

function exportMediaSet(set: MediaSet, folder: ExportFolder, placer: Placer): MediaSet {
  return {
    ...set,
    items: set.items.map((item): MediaItem => {
      const { missing: _missing, ...rest } = item;
      return { ...rest, path: placer.place(item.path, folder) };
    }),
  };
}

function exportTeam(team: Team, folder: ExportFolder, placer: Placer): Team {
  const ref = (value: MediaRef | undefined): MediaRef | undefined =>
    value ? { path: placer.place(value.path, folder) } : undefined;
  const optional = <K extends string>(key: K, value: MediaRef | undefined) =>
    value ? ({ [key]: value } as Record<K, MediaRef>) : {};
  const { logo: _logo, opener: _opener, closer: _closer, ...rest } = team;
  return {
    ...rest,
    ...optional('logo', ref(team.logo)),
    ...optional('opener', ref(team.opener)),
    ...optional('closer', ref(team.closer)),
    players: team.players.map((player) => ({
      ...player,
      media: {
        ...optional('photo', ref(player.media.photo)),
        ...optional('introVideo', ref(player.media.introVideo)),
      },
    })),
  };
}

/**
 * Plan the export of `show` into `options.exportDir`. The show is read as it is
 * in memory (unsaved edits included) and never modified.
 */
export function planShowExport(show: ShowDocument, options: ExportPlanOptions): ExportPlan {
  const { exportDir, style } = options;
  const placer = new Placer(exportDir, style);
  const unlinked: UnlinkedResource[] = [];

  const media = (resource: MediaResource, folder: ExportFolder): MediaResource => {
    if (resource.kind === 'file' && !resource.data) {
      unlinked.push({ kind: 'media-set', path: resource.path });
      return resource;
    }
    return { kind: 'inline', data: exportMediaSet(resource.data!, folder, placer) };
  };
  const team = (resource: TeamResource, folder: ExportFolder): TeamResource => {
    if (resource.kind === 'file' && !resource.data) {
      unlinked.push({ kind: 'team', path: resource.path });
      return resource;
    }
    return { kind: 'inline', data: exportTeam(resource.data!, folder, placer) };
  };

  const exported: ShowDocument = {
    ...show,
    media: media(show.media, 'Media'),
    ...(show.media2 === undefined ? {} : { media2: media(show.media2, 'Media 2') }),
    ...(show.team === undefined ? {} : { team: team(show.team, 'Team') }),
    opponent:
      show.opponent.kind === 'team'
        ? { kind: 'team', resource: team(show.opponent.resource, 'Opponent') }
        : show.opponent,
  };

  const showFileName = `${safeFileName(options.showName, 'Show').replace(/\.picta$/i, '')}.picta`;
  return {
    show: exported,
    showFileName,
    showPath: resolvePath(exportDir, showFileName, style),
    copies: placer.copies,
    unlinked,
  };
}

/** The text of the exported show file: every stored path relative to it. */
export function serializeExportedShow(plan: ExportPlan, style: PathStyle): string {
  return serializeShow(plan.show, plan.showPath, style);
}

/** A folder or file name for an export of a show called `name`. */
export function exportFolderName(name: string): string {
  return safeFileName(`${name.replace(/\.picta$/i, '')} Export`, 'Picta Export');
}

/** "212 MB", "1.4 GB": short sizes for the export summary. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}
