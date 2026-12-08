/**
 * Export Show: copy the show and every file it uses into a new folder that
 * can be moved to another computer and opened there.
 *
 * The export reads the show as it is on screen, unsaved edits included, and
 * never changes the show, its linked files or the media. Files that are
 * missing or cannot be copied are reported, not skipped silently.
 */

import { basename, type PathStyle } from '@core/paths.js';
import { formatBytes } from '@core/show-export.js';
import type { ExportOutcome, ExportProblem } from '@app/show-export-io.js';
import { rt } from '../runtime.js';
import { showTitle } from '../state/derive.js';
import { getState } from '../state/store.js';
import { notify } from './notify.js';
import { rememberDirectory, revealPath } from './document.js';

let running = false;

function names(problems: readonly { path: string }[], style: PathStyle): string {
  const shown = problems.slice(0, 4).map((problem) => basename(problem.path, style));
  const more = problems.length - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ');
}

const plural = (count: number, one: string, many = `${one}s`) => (count === 1 ? one : many);

function report(outcome: Extract<ExportOutcome, { ok: true }>): void {
  const style = getState().pathStyle;
  const folderName = basename(outcome.folder, style);
  const summary =
    outcome.copied === 0
      ? `Exported the show to ${folderName}. It has no media files.`
      : `Exported the show to ${folderName}: ${outcome.copied} ${plural(outcome.copied, 'file')}, ${formatBytes(outcome.bytes)}.`;
  notify.success(summary, { label: 'Reveal', run: () => void revealPath(outcome.showPath) });
  const problems = (list: readonly ExportProblem[]) => names(list, style);
  if (outcome.missing.length > 0)
    notify.warning(
      `${outcome.missing.length} media ${plural(outcome.missing.length, 'file was', 'files were')} missing and not copied: ${problems(outcome.missing)}. The exported show still lists ${outcome.missing.length === 1 ? 'it' : 'them'}.`,
    );
  if (outcome.failed.length > 0)
    notify.error(
      `${outcome.failed.length} ${plural(outcome.failed.length, 'file')} could not be copied: ${problems(outcome.failed)}.`,
      outcome.failed[0]?.reason,
    );
  if (outcome.unlinked.length > 0)
    notify.warning(
      `Could not include ${names(outcome.unlinked, style)}. The exported show still links to ${outcome.unlinked.length === 1 ? 'its' : 'their'} original ${plural(outcome.unlinked.length, 'location')}.`,
    );
}

export async function exportShowFolder(): Promise<void> {
  const { platform } = rt();
  if (running) {
    notify.warning('An export is already running.');
    return;
  }
  if (getState().output.phase !== 'off') {
    notify.warning('Stop output before exporting the show.');
    return;
  }
  running = true;
  let progress: ReturnType<typeof notify.working> | null = null;
  try {
    const parent = await platform.dialogs.chooseFolder(
      getState().prefs.lastDirectory,
      'Choose where to export the show',
    );
    if (!parent) return;
    progress = notify.working('Exporting the show…');
    const state = getState();
    const outcome = await platform.files.exportShow(
      state.doc.show.data,
      { parent, showName: showTitle(state.doc, state.pathStyle) },
      state.pathStyle,
      ({ done, total }) => progress?.update(`Exporting the show… ${done} of ${total} files`),
    );
    if (!outcome.ok) {
      notify.error('The show could not be exported', outcome.message);
      return;
    }
    rememberDirectory(outcome.showPath);
    report(outcome);
  } catch (error) {
    notify.error('The show could not be exported', String(error));
  } finally {
    progress?.finish();
    running = false;
  }
}
