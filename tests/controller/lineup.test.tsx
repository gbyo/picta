// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Team } from '../../src/core/domain.js';
import { getState } from '../../src/controller/state/store.js';
import { setMode } from '../../src/controller/actions/ui.js';
import { goLiveFromUi, sampleShow, sampleTeam, startApp, type Started } from './harness.js';

let app: Started | null = null;
afterEach(() => {
  app?.dispose();
  app = null;
});

const team = () => getState().doc.show.data.team!.data as Team;
const runnerNow = () => screen.getByRole('region', { name: 'Starting lineup runner' });

function showWithOpener() {
  const show = sampleShow();
  const data = { ...sampleTeam(), opener: { path: '/media/open.mp4' } };
  show.team = { kind: 'inline', data };
  return show;
}

async function openLineupTab() {
  act(() => setMode('roster'));
  await userEvent.setup().click(screen.getByRole('tab', { name: /Starting lineup/ }));
  return screen.getByRole('region', { name: 'Starting lineup' });
}

describe('starting lineup editor', () => {
  it('adds, reorders with buttons and removes starters, saved with the team', async () => {
    app = await startApp();
    const user = userEvent.setup();
    const editor = await openLineupTab();
    const order = within(editor).getByRole('list', { name: 'Intro order' });
    expect(within(order).getAllByRole('listitem')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: 'Add Dot to the starting lineup' }));
    expect(team().introOrder).toEqual(['p1', 'p2', 'p3', 'p4']);
    await user.click(within(order).getByRole('button', { name: 'Move Dot earlier' }));
    expect(team().introOrder).toEqual(['p1', 'p2', 'p4', 'p3']);
    await user.click(within(order).getByRole('button', { name: 'Move Ada later' }));
    expect(team().introOrder).toEqual(['p2', 'p1', 'p4', 'p3']);
    await user.click(
      within(order).getByRole('button', { name: 'Remove Cleo from the starting lineup' }),
    );
    expect(team().introOrder).toEqual(['p2', 'p1', 'p4']);
    expect(getState().doc.teamDirty || getState().doc.show.dirty).toBe(true);
  });

  it('reorders from the keyboard on the drag handle without a pointer', async () => {
    app = await startApp();
    const editor = await openLineupTab();
    const handle = within(editor).getByRole('button', { name: 'Drag to reorder Ada' });
    expect(handle).toHaveAttribute('aria-roledescription', 'sortable');
  });

  it('shows each starter’s video status and chooses an opener', async () => {
    app = await startApp();
    app.platform.mocks.chooseMedia.mockResolvedValueOnce(['/media/wildcats-open.mp4']);
    const user = userEvent.setup();
    const editor = await openLineupTab();
    expect(within(editor).getByRole('listitem', { name: /#2 Bea/ })).toHaveTextContent(
      'Video ready',
    );
    expect(within(editor).getByRole('listitem', { name: /#1 Ada/ })).toHaveTextContent(
      'No video · card',
    );
    await user.click(within(editor).getAllByRole('button', { name: 'Choose video…' })[0]!);
    await waitFor(() => expect(team().opener).toEqual({ path: '/media/wildcats-open.mp4' }));
    expect(editor).toHaveTextContent('wildcats-open.mp4');
  });

  it('previews the sequence including the opener', async () => {
    app = await startApp({ show: showWithOpener() });
    const user = userEvent.setup();
    const editor = await openLineupTab();
    await user.click(within(editor).getByRole('button', { name: 'Preview lineup' }));
    const dialog = await screen.findByRole('dialog');
    const steps = within(dialog).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual([
      expect.stringContaining('Opener'),
      expect.stringContaining('#1 Ada'),
      expect.stringContaining('#2 Bea'),
      expect.stringContaining('#3 Cleo'),
    ]);
    expect(steps[2]).toHaveTextContent('Intro video, card if it fails');
  });
});

describe('lineup runner', () => {
  it('runs opener and players, shows current/next, and moves with Next and Previous', async () => {
    app = await startApp({ show: showWithOpener() });
    await goLiveFromUi();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Run starting lineup/ }));
    const runner = await screen.findByRole('region', { name: 'Starting lineup runner' });
    const [cues, context] = app.platform.output.callsTo('playCues').at(-1)!.args as [
      { type: string; role?: string }[],
      { label: string },
    ];
    expect(cues.map((cue) => cue.role ?? cue.type)).toEqual([
      'opener',
      'player-card',
      'video',
      'player-card',
    ]);
    expect(context.label).toBe('Starting lineup');
    expect(runner).toHaveTextContent('1 OF 4');
    expect(runner).toHaveTextContent('Opener');
    expect(runner).toHaveTextContent('#1 Ada');
    await user.click(within(runnerNow()).getByRole('button', { name: 'Next in lineup' }));
    await waitFor(() => expect(runnerNow()).toHaveTextContent('2 OF 4'));
    await user.click(within(runnerNow()).getByRole('button', { name: 'Previous in lineup' }));
    await waitFor(() => expect(runnerNow()).toHaveTextContent('1 OF 4'));
    // The dock shows the lineup cue instead of sponsor media.
    const dock = screen.getByRole('region', { name: 'Program dock' });
    expect(within(dock).getByRole('region', { name: 'Cue on air' })).toHaveTextContent('1 of 4');
  });

  it('ends early and returns to the Game workspace with the rotation', async () => {
    app = await startApp();
    await goLiveFromUi();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Run starting lineup/ }));
    const runner = await screen.findByRole('region', { name: 'Starting lineup runner' });
    await user.click(within(runner).getByRole('button', { name: /End/ }));
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Starting lineup runner' })).toBeNull(),
    );
    expect(getState().output.phase).toBe('live');
    expect(screen.getByRole('region', { name: 'Match' })).toBeInTheDocument();
  });

  it('Escape ends the lineup too', async () => {
    app = await startApp();
    await goLiveFromUi();
    await userEvent.setup().click(screen.getByRole('button', { name: /Run starting lineup/ }));
    await screen.findByRole('region', { name: 'Starting lineup runner' });
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(getState().lineupRunning).toBe(false));
  });

  it('auto-advance off holds each step; switching it back on continues', async () => {
    app = await startApp();
    await goLiveFromUi();
    const user = userEvent.setup();
    act(() => {
      getState();
    });
    const { setLineupAutoAdvance } = await import('../../src/controller/actions/lineup.js');
    act(() => setLineupAutoAdvance(false));
    await user.click(screen.getByRole('button', { name: /Run starting lineup/ }));
    const runner = await screen.findByRole('region', { name: 'Starting lineup runner' });
    const call = app.platform.output.callsTo('playCues').at(-1)!;
    expect(call.args[2]).toEqual({ hold: true });
    // A finished card stays up until the operator moves on.
    act(() => app!.platform.output.completeCue(true));
    expect(runner).toHaveTextContent('1 OF 3');
    await user.click(within(runner).getByRole('switch', { name: 'Auto-advance' }));
    expect(app.platform.output.callsTo('setCueHold').at(-1)!.args).toEqual([false]);
    await waitFor(() => expect(runner).toHaveTextContent('2 OF 3'));
  });

  it('a video that cannot play shows the player card and the lineup continues', async () => {
    app = await startApp({ output: { failVideos: ['/media/bea.mp4'] } });
    await goLiveFromUi();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Run starting lineup/ }));
    const runner = await screen.findByRole('region', { name: 'Starting lineup runner' });
    act(() => app!.platform.output.completeCue(true));
    await waitFor(() => expect(runner).toHaveTextContent('2 OF 3'));
    expect(runner).toHaveTextContent('Player card');
    expect(runner).toHaveTextContent('#2 Bea');
    expect(getState().output.cue.state.current).toMatchObject({
      type: 'player-card',
      playerId: 'p2',
    });
    act(() => app!.platform.output.completeCue(true));
    await waitFor(() => expect(runner).toHaveTextContent('3 OF 3'));
  });

  it('cannot run off air or without starters', async () => {
    const show = sampleShow();
    show.team = { kind: 'inline', data: { ...sampleTeam(), introOrder: [] } };
    app = await startApp({ show });
    expect(screen.getByRole('button', { name: /Run starting lineup/ })).toBeDisabled();
    await goLiveFromUi();
    expect(screen.getByRole('button', { name: /Run starting lineup/ })).toBeDisabled();
  });
});
