// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { installNative } from '../../src/app/native.js';
import { exportShow } from '../../src/app/show-export-io.js';
import { openShowDocument } from '../../src/app/show-io.js';
import { openPalette } from '../../src/controller/actions/ui.js';
import { getState, setState } from '../../src/controller/state/store.js';
import { MemoryDisk } from '../memory-disk.js';
import { goLiveFromUi, startApp, type Started } from './harness.js';

let app: Started | null = null;
afterEach(() => {
  app?.dispose();
  app = null;
});

const SAMPLE_FILES = ['/media/one.png', '/media/two.png', '/media/three.mp4', '/media/bea.mp4'];

/** A fake disk behind the real exporter, so the action runs end to end. */
function withDisk(disk: MemoryDisk): void {
  installNative(disk.bridge());
  app!.platform.mocks.exportShow.mockImplementation(exportShow);
  app!.platform.mocks.pathsExist.mockImplementation(async (paths: string[]) =>
    paths.map((path) => disk.has(path)),
  );
}

function activity(): string[] {
  return getState().activity.map((entry) => entry.text);
}

describe('Export Show', () => {
  it('exports from the File menu into a new folder and reports the result', async () => {
    app = await startApp();
    const disk = new MemoryDisk('posix').addFolder('/export-here');
    for (const path of SAMPLE_FILES) disk.add(path, 2_000_000);
    withDisk(disk);
    app.platform.mocks.chooseFolder.mockResolvedValueOnce('/export-here');
    const before = getState().doc;

    act(() => app!.platform.emitMenu('export-show'));
    await waitFor(() => expect(activity().some((text) => text.startsWith('Exported'))).toBe(true));

    expect(app.platform.mocks.chooseFolder).toHaveBeenCalledWith(
      null,
      'Choose where to export the show',
    );
    expect(app.platform.mocks.exportShow).toHaveBeenCalledTimes(1);
    expect(disk.listUnder('/export-here/Untitled Show Export')).toEqual([
      'Media/one.png',
      'Media/three.mp4',
      'Media/two.png',
      'Team/bea.mp4',
      'Untitled Show.picta',
    ]);
    expect(activity()).toContain('Exported the show to Untitled Show Export: 4 files, 7.6 MB.');
    // Nothing about the open show changed.
    expect(getState().doc).toBe(before);
    expect(getState().doc.show.dirty).toBe(false);
    expect(getState().prefs.lastDirectory).toBe('/export-here/Untitled Show Export');

    // The exported show opens with every file in place.
    const opened = await openShowDocument(
      '/export-here/Untitled Show Export/Untitled Show.picta',
      'posix',
    );
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.missingCount).toBe(0);
  });

  it('reveals the exported show from the Reveal action', async () => {
    app = await startApp();
    const disk = new MemoryDisk('posix').addFolder('/export-here');
    for (const path of SAMPLE_FILES) disk.add(path);
    withDisk(disk);
    app.platform.mocks.chooseFolder.mockResolvedValueOnce('/export-here');
    act(() => app!.platform.emitMenu('export-show'));
    const reveal = await screen.findByRole('button', { name: 'Reveal' });
    await userEvent.setup().click(reveal);
    expect(app.platform.mocks.reveal).toHaveBeenCalledWith(
      '/export-here/Untitled Show Export/Untitled Show.picta',
    );
  });

  it('names the show file after the saved show', async () => {
    app = await startApp();
    setState((s) => ({
      doc: { ...s.doc, show: { ...s.doc.show, filePath: '/shows/Wildcats vs Tigers.picta' } },
    }));
    const disk = new MemoryDisk('posix').addFolder('/export-here');
    for (const path of SAMPLE_FILES) disk.add(path);
    withDisk(disk);
    app.platform.mocks.chooseFolder.mockResolvedValueOnce('/export-here');
    act(() => app!.platform.emitMenu('export-show'));
    await waitFor(() => expect(activity().some((text) => text.startsWith('Exported'))).toBe(true));
    expect(disk.has('/export-here/Wildcats vs Tigers Export/Wildcats vs Tigers.picta')).toBe(true);
  });

  it('says which media was missing instead of dropping it silently', async () => {
    app = await startApp();
    const disk = new MemoryDisk('posix').addFolder('/export-here');
    disk.add('/media/one.png').add('/media/bea.mp4');
    withDisk(disk);
    app.platform.mocks.chooseFolder.mockResolvedValueOnce('/export-here');
    act(() => app!.platform.emitMenu('export-show'));
    await waitFor(() => expect(activity().some((text) => text.includes('missing'))).toBe(true));
    expect(activity()).toContain(
      '2 media files were missing and not copied: two.png, three.mp4. The exported show still lists them.',
    );
    expect(activity().some((text) => text.startsWith('Exported the show to'))).toBe(true);
  });

  it('reports files that could not be copied', async () => {
    app = await startApp();
    const disk = new MemoryDisk('posix').addFolder('/export-here');
    for (const path of SAMPLE_FILES) disk.add(path);
    disk.failCopyOf.add('/media/two.png');
    withDisk(disk);
    app.platform.mocks.chooseFolder.mockResolvedValueOnce('/export-here');
    act(() => app!.platform.emitMenu('export-show'));
    await waitFor(() =>
      expect(activity().some((text) => text.includes('could not be copied'))).toBe(true),
    );
    expect(activity().find((text) => text.includes('could not be copied'))).toContain('two.png');
  });

  it('does nothing when the folder dialog is cancelled', async () => {
    app = await startApp();
    app.platform.mocks.chooseFolder.mockResolvedValueOnce(null);
    act(() => app!.platform.emitMenu('export-show'));
    await waitFor(() => expect(app!.platform.mocks.chooseFolder).toHaveBeenCalled());
    expect(app.platform.mocks.exportShow).not.toHaveBeenCalled();
    expect(activity().some((text) => text.includes('xport'))).toBe(false);
  });

  it('shows an error when the export cannot start', async () => {
    app = await startApp();
    app.platform.mocks.chooseFolder.mockResolvedValueOnce('/gone');
    app.platform.mocks.exportShow.mockResolvedValueOnce({
      ok: false,
      message: 'That folder no longer exists.',
    });
    act(() => app!.platform.emitMenu('export-show'));
    await waitFor(() =>
      expect(activity()).toContain('The show could not be exported That folder no longer exists.'),
    );
  });

  it('is offered in the show menu', async () => {
    app = await startApp();
    app.platform.mocks.chooseFolder.mockResolvedValue(null);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^Show:/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Export Show…' }));
    await waitFor(() => expect(app!.platform.mocks.chooseFolder).toHaveBeenCalledTimes(1));
  });

  it('is offered in the command palette', async () => {
    app = await startApp();
    app.platform.mocks.chooseFolder.mockResolvedValue(null);
    act(() => openPalette());
    const input = await screen.findByPlaceholderText(/Type a command/);
    await userEvent.setup().type(input, 'export');
    const item = await screen.findByRole('option', { name: /Export Show/ });
    fireEvent.click(item);
    await waitFor(() => expect(app!.platform.mocks.chooseFolder).toHaveBeenCalledTimes(1));
  });

  it('waits for output to stop', async () => {
    app = await startApp();
    await goLiveFromUi();
    act(() => app!.platform.emitMenu('export-show'));
    await waitFor(() => expect(activity()).toContain('Stop output before exporting the show.'));
    expect(app.platform.mocks.chooseFolder).not.toHaveBeenCalled();
  });
});
