/**
 * Export a show and everything it needs into a new folder, through the
 * native bridge. The planning is pure (`core/show-export.ts`); this only
 * runs it: create the folder, copy each file, then write the show file last,
 * so a folder without a show file is an export that did not finish.
 *
 * The original show and media are only ever read.
 */

import type { ShowDocument } from '../core/domain.js';
import type { PathStyle } from '../core/paths.js';
import {
  exportFolderName,
  planShowExport,
  serializeExportedShow,
  type ExportCopy,
  type UnlinkedResource,
} from '../core/show-export.js';
import { native } from './native.js';

export interface ExportRequest {
  /** The folder the operator chose; the export gets its own new folder inside. */
  parent: string;
  /** Name for the show file and the export folder, usually the show's file name. */
  showName: string;
}

export interface ExportProgress {
  done: number;
  total: number;
}

export interface ExportProblem {
  /** The original path. */
  path: string;
  /** Why it was not copied. */
  reason: string;
}

export type ExportOutcome =
  | {
      ok: true;
      folder: string;
      showPath: string;
      copied: number;
      bytes: number;
      /** Files the show refers to that do not exist; the export still names them. */
      missing: ExportProblem[];
      /** Files that exist but could not be copied. */
      failed: ExportProblem[];
      /** Linked `.pictaset` / `.pictateam` files that could not be embedded. */
      unlinked: UnlinkedResource[];
    }
  | { ok: false; message: string };

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function existence(copies: readonly ExportCopy[]): Promise<boolean[]> {
  if (copies.length === 0) return [];
  try {
    const result = await native().pathsExist(copies.map((copy) => copy.from));
    return copies.map((_, index) => result[index] !== false);
  } catch {
    // Unknown: try every copy and let the native layer report what fails.
    return copies.map(() => true);
  }
}

export async function exportShow(
  show: ShowDocument,
  request: ExportRequest,
  style: PathStyle,
  onProgress?: (progress: ExportProgress) => void,
): Promise<ExportOutcome> {
  const bridge = native();
  let folder: string;
  try {
    folder = await bridge.beginExport(request.parent, exportFolderName(request.showName));
  } catch (error) {
    return { ok: false, message: describe(error) };
  }

  const plan = planShowExport(show, { exportDir: folder, showName: request.showName, style });
  const present = await existence(plan.copies);
  const missing: ExportProblem[] = [];
  const failed: ExportProblem[] = [];
  let copied = 0;
  let bytes = 0;
  const total = plan.copies.length;
  onProgress?.({ done: 0, total });
  for (const [index, copy] of plan.copies.entries()) {
    if (!present[index]) {
      missing.push({ path: copy.from, reason: 'The file does not exist.' });
    } else {
      try {
        bytes += await bridge.copyIntoExport(copy.from, copy.to);
        copied += 1;
      } catch (error) {
        failed.push({ path: copy.from, reason: describe(error) });
      }
    }
    onProgress?.({ done: index + 1, total });
  }

  try {
    await bridge.writeDocument(plan.showPath, serializeExportedShow(plan, style));
  } catch (error) {
    return { ok: false, message: `The show file could not be written: ${describe(error)}` };
  }
  return {
    ok: true,
    folder,
    showPath: plan.showPath,
    copied,
    bytes,
    missing,
    failed,
    unlinked: plan.unlinked,
  };
}
