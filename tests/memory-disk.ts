/**
 * An in-memory stand-in for the native file layer, enforcing the same narrow
 * rules as `native/export.go` and `native/files.go`: documents and media by
 * extension only, exports only into a folder `beginExport` made, no
 * overwriting. Used to run export, open and parse end to end with no disk.
 *
 * This is a fake. It proves Picta's own logic, not the real Go copy or a real
 * file system.
 */

import type { NativeBridge } from '../src/app/native.js';
import { dirname, normalizeAbsolute, type PathStyle } from '../src/core/paths.js';

const MEDIA = ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'webm'];
const DOCUMENTS = ['picta', 'pictateam', 'pictaset'];

const extensionOf = (path: string) => (/\.([^./\\]+)$/.exec(path)?.[1] ?? '').toLowerCase();

export class MemoryDisk {
  readonly files = new Map<string, { path: string; size: number; text?: string }>();
  readonly folders = new Set<string>();
  readonly #roots = new Set<string>();
  readonly copyLog: { from: string; to: string }[] = [];
  /** Source paths whose copy should fail, to exercise partial failures. */
  readonly failCopyOf = new Set<string>();

  constructor(readonly style: PathStyle = 'posix') {}

  key(path: string): string {
    const normal = normalizeAbsolute(path, this.style);
    return this.style === 'win32' ? normal.toLowerCase() : normal;
  }

  add(path: string, size = 100): this {
    this.files.set(this.key(path), { path, size });
    return this;
  }

  addFolder(path: string): this {
    this.folders.add(this.key(path));
    return this;
  }

  has(path: string): boolean {
    return this.files.has(this.key(path));
  }

  text(path: string): string {
    const file = this.files.get(this.key(path));
    if (file?.text === undefined) throw new Error(`No document at ${path}`);
    return file.text;
  }

  /** Every file path under `folder`, relative to it, with forward slashes. */
  listUnder(folder: string): string[] {
    const prefix = `${this.key(folder)}${this.style === 'win32' ? '\\' : '/'}`;
    return [...this.files.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key]) => key.slice(prefix.length).replace(/\\/g, '/'))
      .sort();
  }

  bridge(): NativeBridge {
    const disk = this;
    const sep = this.style === 'win32' ? '\\' : '/';
    return {
      pathStyle: async () => disk.style,
      pathsExist: async (paths: readonly string[]) =>
        paths.map((path) => {
          const ext = extensionOf(path);
          return (MEDIA.includes(ext) || DOCUMENTS.includes(ext)) && disk.has(path);
        }),
      allowMedia: async () => undefined,
      mediaUrl: (path: string) => `asset://${path}`,
      readDocument: async (path: string) => {
        if (!DOCUMENTS.includes(extensionOf(path))) throw 'Picta can only open its own files.';
        const file = disk.files.get(disk.key(path));
        if (file?.text === undefined) throw 'Could not open this file: it does not exist.';
        return file.text;
      },
      writeDocument: async (path: string, contents: string) => {
        if (!DOCUMENTS.includes(extensionOf(path))) throw 'Picta can only save its own files.';
        disk.files.set(disk.key(path), { path, size: contents.length, text: contents });
      },
      beginExport: async (parent: string, name: string) => {
        if (!/^[^<>:"/\\|?*\u0000-\u001f]+$/.test(name) || /[. ]$/.test(name))
          throw 'That is not a usable folder name.';
        for (let attempt = 1; ; attempt += 1) {
          const candidate = attempt === 1 ? name : `${name} ${attempt}`;
          const path = `${normalizeAbsolute(parent, disk.style)}${sep}${candidate}`;
          if (disk.folders.has(disk.key(path))) continue;
          disk.folders.add(disk.key(path));
          disk.#roots.add(disk.key(path));
          return path;
        }
      },
      copyIntoExport: async (from: string, to: string) => {
        if (!MEDIA.includes(extensionOf(from))) throw 'That is not a supported media type.';
        if (extensionOf(from) !== extensionOf(to)) throw 'An exported file keeps its type.';
        const key = disk.key(to);
        if (![...disk.#roots].some((root) => key.startsWith(`${root}${sep}`)))
          throw 'That is not inside an export folder Picta created.';
        const source = disk.files.get(disk.key(from));
        if (!source) throw 'Could not read the file: it does not exist.';
        if (disk.failCopyOf.has(from)) throw 'Could not copy the file: disk full.';
        if (disk.files.has(key)) throw 'That file already exists in the export.';
        disk.files.set(key, { path: to, size: source.size });
        disk.folders.add(disk.key(dirname(to, disk.style)));
        disk.copyLog.push({ from, to });
        return source.size;
      },
    } as unknown as NativeBridge;
  }
}
