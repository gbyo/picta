// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LibraryEntry } from '../../src/core/library.js';
import { getState } from '../../src/controller/state/store.js';
import { openLauncher } from '../../src/controller/actions/launcher.js';
import { goLiveFromUi, sampleShow, startApp, type Started } from './harness.js';

let app: Started | null = null;
afterEach(() => {
  app?.dispose();
  app = null;
});

const entry = (path: string, name: string, patch: Partial<LibraryEntry> = {}): LibraryEntry => ({
  path,
  name,
  sport: 'volleyball',
  colors: { primary: '#1b4b36', secondary: '#ffffff' },
  players: 12,
  media: 4,
  pinned: false,
  addedAt: 0,
  lastOpenedAt: null,
  ...patch,
});

describe('team launcher', () => {
  it('lists the teams and opens one', async () => {
    app = await startApp({
      prefs: {
        library: [
          entry('/teams/Wildcats.picta', 'Wildcats'),
          entry('/teams/Hoops.picta', 'Hoops', { sport: 'basketball', media: 5, media2: 2 }),
        ],
      },
    });
    const opened = sampleShow();
    app.platform.files.openShow = async (path) => ({
      ok: true,
      filePath: path,
      data: opened,
      missingCount: 0,
      missingResources: [],
      migratedFromV1: false,
    });
    const user = userEvent.setup();
    act(() => openLauncher());
    const launcher = await screen.findByRole('dialog', { name: 'Teams' });
    const list = within(launcher).getByRole('list', { name: 'Teams' });
    expect(within(list).getByText('Wildcats')).toBeInTheDocument();
    expect(within(list).getByText(/5 \+ 2 media/)).toBeInTheDocument();

    await user.click(within(launcher).getByRole('radio', { name: /Basketball/ }));
    expect(within(list).queryByText('Wildcats')).not.toBeInTheDocument();
    await user.click(within(launcher).getByRole('radio', { name: /All/ }));

    await user.click(within(list).getByRole('button', { name: 'Open Wildcats' }));
    await waitFor(() => expect(getState().launcherOpen).toBe(false));
    expect(getState().doc.show.filePath).toBe('/teams/Wildcats.picta');
    // Opening refreshed the entry from the show itself and stamped it.
    const refreshed = getState().prefs.library.find(
      (item) => item.path === '/teams/Wildcats.picta',
    );
    expect(refreshed?.name).toBe(opened.team!.data!.name);
    expect(refreshed?.lastOpenedAt).not.toBeNull();
  });

  it('flags a team whose file is gone and lets it be removed', async () => {
    app = await startApp({ prefs: { library: [entry('/gone/Old.picta', 'Old Team')] } });
    app.platform.mocks.pathsExist.mockImplementation(async (paths: string[]) =>
      paths.map(() => false),
    );
    const user = userEvent.setup();
    act(() => openLauncher());
    const launcher = await screen.findByRole('dialog', { name: 'Teams' });
    expect(await within(launcher).findByText('File not found')).toBeInTheDocument();
    expect(within(launcher).getByRole('button', { name: 'Open Old Team' })).toBeDisabled();
    await user.click(within(launcher).getByRole('button', { name: 'More for Old Team' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove from Teams' }));
    expect(getState().prefs.library).toEqual([]);
    expect(within(launcher).getByText('No teams')).toBeInTheDocument();
  });

  it('creates a team with roster and media, saves it and adds it to the launcher', async () => {
    app = await startApp({ show: sampleShow({ team: false }) });
    app.platform.mocks.chooseShowToSave.mockResolvedValue('/teams/Eagles.picta');
    app.platform.mocks.chooseMedia.mockResolvedValue(['/ads/bank.png', '/ads/reel.mp4']);
    const user = userEvent.setup();
    act(() => openLauncher());
    const launcher = await screen.findByRole('dialog', { name: 'Teams' });
    await user.click(within(launcher).getByRole('button', { name: 'New Team' }));

    const creator = await screen.findByRole('dialog', { name: 'New Team' });
    await user.click(within(creator).getByRole('button', { name: 'Next' }));
    expect(within(creator).getByText('Enter a team name.')).toBeInTheDocument();

    await user.type(within(creator).getByLabelText('Team name'), 'Eagles Varsity');
    expect(within(creator).getByLabelText('Short name')).toHaveValue('EV');
    await user.click(within(creator).getByRole('radio', { name: /Basketball/ }));
    await user.clear(within(creator).getByLabelText('Season'));
    await user.type(within(creator).getByLabelText('Season'), '2025–26');
    await user.click(within(creator).getByRole('button', { name: 'Next' }));

    await user.click(within(creator).getByLabelText('Roster text'));
    await user.paste('3 Jordan Ellis G\n24 Hannah Brooks C');
    expect(within(creator).getByText('2 players')).toBeInTheDocument();
    await user.click(within(creator).getByRole('button', { name: 'Next' }));

    await user.click(within(creator).getByRole('button', { name: /Add Images & Videos/ }));
    expect(await within(creator).findByText('reel.mp4')).toBeInTheDocument();
    await user.click(within(creator).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(app!.platform.mocks.saveShow).toHaveBeenCalled());
    expect(app.platform.mocks.chooseShowToSave).toHaveBeenCalledWith(
      null,
      'Eagles Varsity 2025–26.picta',
    );
    const state = getState();
    expect(state.launcherOpen).toBe(false);
    expect(state.mode).toBe('roster');
    expect(state.doc.show.filePath).toBe('/teams/Eagles.picta');
    const team = state.doc.show.data.team!.data!;
    expect(team).toMatchObject({
      name: 'Eagles Varsity',
      shortName: 'EV',
      season: '2025–26',
      sport: 'basketball',
    });
    expect(team.players).toHaveLength(2);
    expect(state.doc.show.data.event.score?.sport).toBe('basketball');
    const media = state.doc.show.data.media;
    expect(media.kind === 'inline' && media.data.items.map((item) => item.path)).toEqual([
      '/ads/bank.png',
      '/ads/reel.mp4',
    ]);
    expect(state.prefs.library[0]).toMatchObject({
      path: '/teams/Eagles.picta',
      name: 'Eagles Varsity',
      season: '2025–26',
      sport: 'basketball',
      players: 2,
      media: 2,
    });
  });

  it('cannot be opened on air', async () => {
    app = await startApp();
    await goLiveFromUi();
    act(() => openLauncher());
    expect(getState().launcherOpen).toBe(false);
    expect(screen.getByRole('button', { name: 'Teams' })).toBeDisabled();
  });

  it('opens from the native File menu and closes with Escape', async () => {
    app = await startApp();
    const user = userEvent.setup();
    act(() => app!.platform.emitMenu('launcher'));
    expect(await screen.findByRole('dialog', { name: 'Teams' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(getState().launcherOpen).toBe(false);
  });

  it('starts a new season for the open team', async () => {
    const show = sampleShow();
    show.team!.data!.season = '2025';
    app = await startApp({ show });
    app.platform.mocks.chooseShowToSave.mockResolvedValue('/teams/Wildcats 2026.picta');
    const user = userEvent.setup();
    act(() => app!.platform.emitMenu('new-season'));
    const dialog = await screen.findByRole('alertdialog').catch(() => screen.findByRole('dialog'));
    const field = within(dialog).getByLabelText('Season');
    expect(field).toHaveValue('2026');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(app!.platform.mocks.saveShow).toHaveBeenCalled());
    const team = getState().doc.show.data.team!.data!;
    expect(team.season).toBe('2026');
    expect(team.players.length).toBe(show.team!.data!.players.length);
    expect(getState().doc.show.filePath).toBe('/teams/Wildcats 2026.picta');
    expect(getState().prefs.library[0]).toMatchObject({ season: '2026' });
  });
});
