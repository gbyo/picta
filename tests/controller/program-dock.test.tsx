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
  it('off air: labels the preview and says what Go Live starts with', async () => {
    app = await startApp();
    const region = dock();
    expect(within(region).getByRole('region', { name: 'Preview' })).toHaveTextContent('PREVIEW');
    expect(within(region).getByText(/goes live$/)).toBeInTheDocument();
    const transport = within(region).getByRole('region', { name: 'Media transport' });
    expect(within(transport).getByText('FIRST')).toBeInTheDocument();
    expect(within(transport).getByRole('button', { name: 'Next media' })).toBeDisabled();
  });

  it('live: shows PROGRAM, the Layout on air, and switches Layouts by number', async () => {
    app = await startApp();
    await goLiveFromUi();
    const region = dock();
    expect(within(region).getByRole('region', { name: 'Program' })).toHaveTextContent('PROGRAM');
    const layouts = within(region).getByRole('group', { name: 'Live Layout' });
    const buttons = within(layouts).getAllByRole('button');
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true');
    expect(buttons[0]!.getAttribute('aria-label')).toMatch(/on air$/);
    fireEvent.keyDown(document.body, { key: '2' });
    await waitFor(() => expect(buttons[1]).toHaveAttribute('aria-pressed', 'true'));
    expect(getState().output.liveScreenId).toBe(getState().doc.show.data.screens[1]!.id);
    await userEvent.setup().click(buttons[0]!);
    expect(getState().output.liveScreenId).toBe(getState().doc.show.data.screens[0]!.id);
  });

  it('a cue replaces NOW/NEXT so no stale sponsor looks live', async () => {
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
    await userEvent.setup().click(within(cue).getByRole('button', { name: /End Cue/ }));
    await waitFor(() =>
      expect(within(dock()).getByRole('region', { name: 'Media transport' })).toBeInTheDocument(),
    );
  });

  it('readiness is a compact chip: Ready when nothing is wrong', async () => {
    app = await startApp();
    expect(await screen.findByRole('button', { name: 'Ready' })).toBeInTheDocument();
  });
});
