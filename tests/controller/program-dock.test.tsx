// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getState } from '../../src/controller/state/store.js';
import { presentSinglePlayer } from '../../src/controller/actions/cues.js';
import { notify } from '../../src/controller/actions/notify.js';
import { goLiveFromUi, startApp, type Started } from './harness.js';

let app: Started | null = null;
afterEach(() => {
  app?.dispose();
  app = null;
});

const dock = () => screen.getByRole('region', { name: 'Program dock' });

describe('shell', () => {
  it('has no Program rail and no permanent status bar', async () => {
    app = await startApp();
    expect(screen.queryByRole('complementary', { name: 'Program' })).toBeNull();
    expect(screen.queryByRole('contentinfo')).toBeNull();
    expect(screen.queryByText('All changes saved')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Workspaces' })).toHaveTextContent(
      'GameMediaTeamLayouts',
    );
  });

  it('keeps activity history in a popover and marks unseen warnings', async () => {
    app = await startApp();
    act(() => notify.warning('Something needs a look.'));
    const button = screen.getByRole('button', { name: 'Activity log' });
    expect(button.querySelector('.bg-warn')).not.toBeNull();
    await userEvent.setup().click(button);
    const popup = await screen.findByText('Activity');
    expect(popup.parentElement).toHaveTextContent('Something needs a look.');
    expect(button.querySelector('.bg-warn')).toBeNull();
  });
});

describe('program dock', () => {
  it('off air: one quiet line with the preview, the Layout and current → next', async () => {
    app = await startApp();
    const region = dock();
    expect(within(region).getByRole('region', { name: 'Preview' })).toHaveTextContent('PREVIEW');
    expect(
      within(region).getByRole('button', { name: /^Layout: Media \+ Score$/ }),
    ).toBeInTheDocument();
    const transport = within(region).getByRole('region', { name: 'Media transport' });
    const rundown = within(transport).getByRole('button', { name: 'Rundown' });
    expect(rundown.querySelector('[data-slot="current"]')).toHaveTextContent('one');
    expect(rundown.querySelector('[data-slot="next"]')).toHaveTextContent('two');
    expect(within(transport).getByRole('button', { name: 'Next media' })).toBeDisabled();
    expect(within(region).queryByText('FIRST')).toBeNull();
    expect(within(region).queryByText('LAYOUT')).toBeNull();
  });

  it('live: shows PROGRAM and switches Layouts from the menu or by number', async () => {
    app = await startApp();
    await goLiveFromUi();
    const region = dock();
    expect(within(region).getByRole('region', { name: 'Program' })).toHaveTextContent('PROGRAM');
    expect(
      within(region).getByRole('button', { name: 'Layout: Media + Score, on air' }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: '2' });
    expect(getState().output.liveScreenId).toBe(getState().doc.show.data.screens[1]!.id);
    const user = userEvent.setup();
    await user.click(within(region).getByRole('button', { name: /^Layout:/ }));
    const items = await screen.findAllByRole('menuitem');
    expect(items[1]).toHaveAttribute('aria-checked', 'true');
    await user.click(items[0]!);
    expect(getState().output.liveScreenId).toBe(getState().doc.show.data.screens[0]!.id);
  });

  it('a cue replaces the media status so no stale sponsor looks live', async () => {
    app = await startApp();
    await goLiveFromUi();
    expect(within(dock()).getByRole('region', { name: 'Media transport' })).toBeInTheDocument();
    act(() => {
      void presentSinglePlayer('p1', 'card');
    });
    const cue = await within(dock()).findByRole('region', { name: 'Cue on air' });
    expect(cue).toHaveTextContent('CUE');
    expect(cue).toHaveTextContent('#1 Ada');
    expect(cue).toHaveTextContent('Player card');
    expect(within(dock()).queryByRole('region', { name: 'Media transport' })).toBeNull();
    await userEvent.setup().click(within(cue).getByRole('button', { name: /End cue/ }));
    await waitFor(() =>
      expect(within(dock()).getByRole('region', { name: 'Media transport' })).toBeInTheDocument(),
    );
  });

  it('readiness is a compact chip: Ready when nothing is wrong', async () => {
    app = await startApp();
    expect(await screen.findByRole('button', { name: 'Ready' })).toBeInTheDocument();
  });

  it('titles media from file names', async () => {
    const { mediaTitle } = await import('../../src/controller/features/program/program-dock.js');
    expect(mediaTitle('/m/riverside-dental.jpg')).toBe('Riverside Dental');
    expect(mediaTitle('/m/Booster Club.png')).toBe('Booster Club');
    expect(mediaTitle('/m/one.png')).toBe('one');
  });
});
