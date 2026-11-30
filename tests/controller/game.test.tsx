// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  BasketballScoreState,
  ShowDocument,
  VolleyballScoreState,
} from '../../src/core/domain.js';
import { defaultScore } from '../../src/core/score.js';
import { getState } from '../../src/controller/state/store.js';
import { sampleShow, sampleTeam, startApp, type Started } from './harness.js';

let app: Started | null = null;
afterEach(() => {
  app?.dispose();
  app = null;
});

function basketballShow(): ShowDocument {
  const team = { ...sampleTeam(), sport: 'basketball' as const };
  team.groups = team.groups.map((group) =>
    group.id === 'on-court' ? { ...group, playerIds: ['p1', 'p2', 'p3', 'p4', 'p5'] } : group,
  );
  return {
    ...sampleShow(),
    team: { kind: 'inline', data: team },
    event: { stats: {}, liveGroups: {}, score: defaultScore('basketball', team) },
  };
}

const vb = () => getState().doc.show.data.event.score as VolleyballScoreState;
const bb = () => getState().doc.show.data.event.score as BasketballScoreState;

describe('volleyball game', () => {
  it('scores from the large Point buttons and the keyboard, and flags set point', async () => {
    const show = sampleShow();
    show.event.score = { ...(show.event.score as VolleyballScoreState), homePoints: 23 };
    app = await startApp({ show });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Point Wildcats' }));
    expect(vb()).toMatchObject({ homePoints: 24, serving: 'home' });
    expect(screen.getByText(/Set point · Wildcats/)).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'p' });
    expect(vb()).toMatchObject({ awayPoints: 1, serving: 'away' });
  });

  it('corrects points, sets and serve in the Correct dialog, each undoable', async () => {
    app = await startApp();
    const user = userEvent.setup();
    const match = screen.getByRole('region', { name: 'Match' });
    await user.click(within(match).getByRole('button', { name: 'Correct' }));
    await user.click(within(match).getByRole('button', { name: 'Adjust…' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Wildcats points + 1' }));
    await user.click(within(dialog).getByRole('button', { name: 'Wildcats sets + 1' }));
    await user.click(within(dialog).getByRole('button', { name: 'Serve: Opponent' }));
    expect(vb()).toMatchObject({ homePoints: 1, homeSets: 1, serving: 'away' });
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await user.click(within(match).getByRole('button', { name: 'Done' }));
    fireEvent.keyDown(document.body, { key: 'z' });
    expect(vb().serving).toBe(null);
  });

  it('offers no minus buttons until correction mode, then Point removes one', async () => {
    const show = sampleShow();
    show.event.score = { ...(show.event.score as VolleyballScoreState), homePoints: 3 };
    app = await startApp({ show });
    const user = userEvent.setup();
    const match = screen.getByRole('region', { name: 'Match' });
    expect(within(match).queryByRole('button', { name: /Remove a point/ })).toBeNull();
    await user.click(within(match).getByRole('button', { name: 'Correct' }));
    expect(within(match).getByText(/Correcting · presses remove one/)).toBeInTheDocument();
    await user.click(within(match).getByRole('button', { name: 'Remove a point from Wildcats' }));
    expect(vb().homePoints).toBe(2);
    await user.click(within(match).getByRole('button', { name: 'Done' }));
    expect(within(match).getByRole('button', { name: 'Point Wildcats' })).toBeEnabled();
  });

  it('Correct mode turns stat buttons into removals', async () => {
    app = await startApp();
    const user = userEvent.setup();
    const stats = screen.getByRole('region', { name: 'Stats' });
    const row = within(stats).getByRole('row', { name: '#1 Ada' });
    await user.click(within(row).getByRole('button', { name: /^Add Digs/ }));
    await user.click(within(row).getByRole('button', { name: /^Add Digs/ }));
    await user.click(screen.getByRole('button', { name: 'Correct' }));
    await user.click(within(row).getByRole('button', { name: /^Remove Digs/ }));
    expect(getState().doc.show.data.event.stats['p1']).toMatchObject({ digs: 1 });
    expect(within(row).getByRole('button', { name: /^Remove Kills/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(within(row).getByRole('button', { name: /^Add Digs/ })).toBeEnabled();
  });
});

describe('basketball game', () => {
  it("a player's basket and foul move the team score and team fouls together", async () => {
    app = await startApp({ show: basketballShow() });
    const user = userEvent.setup();
    const row = screen.getByRole('row', { name: '#2 Bea' });
    await user.click(within(row).getByRole('button', { name: /^Add 3-point basket for #2 Bea/ }));
    await user.click(within(row).getByRole('button', { name: /^Add Fouls for #2 Bea/ }));
    expect(bb()).toMatchObject({ homePoints: 3, homeFouls: 1 });
    expect(getState().doc.show.data.event.stats['p2']).toMatchObject({ points: 3, fouls: 1 });
    expect(row).toHaveTextContent('3');
    fireEvent.keyDown(document.body, { key: 'z' });
    fireEvent.keyDown(document.body, { key: 'z' });
    expect(bb()).toMatchObject({ homePoints: 0, homeFouls: 0 });
  });

  it('Correct mode removes a basket from player and team', async () => {
    app = await startApp({ show: basketballShow() });
    const user = userEvent.setup();
    const stats = screen.getByRole('region', { name: 'Stats' });
    const row = within(stats).getByRole('row', { name: '#1 Ada' });
    await user.click(within(row).getByRole('button', { name: /^Add 2-point basket/ }));
    await user.click(screen.getByRole('button', { name: 'Correct' }));
    expect(within(row).getByRole('button', { name: /^Remove 3-point basket/ })).toBeDisabled();
    await user.click(within(row).getByRole('button', { name: /^Remove 2-point basket/ }));
    expect(bb().homePoints).toBe(0);
    expect(getState().doc.show.data.event.stats['p1']?.['points'] ?? 0).toBe(0);
  });

  it('team controls: score without a player, team foul, timeout, possession, next period', async () => {
    app = await startApp({ show: basketballShow() });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Opponent +2' }));
    await user.click(screen.getByRole('button', { name: 'Opponent team foul' }));
    await user.click(screen.getByRole('button', { name: 'Wildcats took a timeout' }));
    await user.click(screen.getByRole('button', { name: 'Opponent possession' }));
    expect(bb()).toMatchObject({
      awayPoints: 2,
      awayFouls: 1,
      homeTimeouts: bb().timeoutsPerGame - 1,
      possession: 'away',
    });
    expect(screen.getByRole('button', { name: 'Opponent possession' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Next Period' }));
    expect(bb()).toMatchObject({ period: 2, awayFouls: 0 });
  });

  it('corrects fouls and timeouts deliberately in the Correct dialog', async () => {
    app = await startApp({ show: basketballShow() });
    const user = userEvent.setup();
    const game = screen.getByRole('region', { name: 'Game' });
    await user.click(within(game).getByRole('button', { name: 'Correct' }));
    await user.click(within(game).getByRole('button', { name: 'Adjust…' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Wildcats team fouls + 1' }));
    await user.click(within(dialog).getByRole('button', { name: 'Period + 1' }));
    expect(
      within(dialog).getByRole('button', { name: 'Wildcats timeouts left + 1' }),
    ).toBeDisabled();
    expect(bb()).toMatchObject({ homeFouls: 1, period: 2 });
  });

  it('has no game clock', async () => {
    app = await startApp({ show: basketballShow() });
    expect(screen.queryByText(/clock/i)).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
  });
});
