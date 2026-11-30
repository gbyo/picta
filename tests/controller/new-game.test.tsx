// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { VolleyballScoreState } from '../../src/core/domain.js';
import { getState } from '../../src/controller/state/store.js';
import { newGame } from '../../src/controller/actions/match.js';
import { sampleShow, startApp, type Started } from './harness.js';

let app: Started | null = null;
afterEach(() => {
  app?.dispose();
  app = null;
});

function findToast(text: RegExp): Promise<HTMLElement> {
  return waitFor(() => {
    const toast = [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]')].find((item) =>
      text.test(item.textContent ?? ''),
    );
    if (!toast) throw new Error(`No toast matching ${text}`);
    return toast;
  });
}

describe('new game', () => {
  it('starts against a new opponent on the chosen side, and Undo restores the old game', async () => {
    const show = sampleShow();
    show.event.score = {
      ...(show.event.score as VolleyballScoreState),
      homeSets: 2,
      homePoints: 9,
    };
    show.event.stats = { p1: { kills: 4 } };
    app = await startApp({ show });
    const user = userEvent.setup();
    let started: Promise<boolean> = Promise.resolve(false);
    act(() => {
      started = newGame();
    });
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByLabelText('Opponent');
    await user.clear(name);
    await user.type(name, 'Hornets');
    await user.click(within(dialog).getByRole('radio', { name: 'Away · right' }));
    await user.click(within(dialog).getByRole('button', { name: 'Start New Game' }));
    await expect(started).resolves.toBe(true);

    const data = getState().doc.show.data;
    expect(data.teamSide).toBe('away');
    expect(data.opponent).toMatchObject({ kind: 'quick', opponent: { name: 'Hornets' } });
    expect(data.event.stats).toEqual({});
    expect(data.event.score).toMatchObject({
      homePoints: 0,
      homeSets: 0,
      home: { name: 'Hornets' },
      away: { name: 'Wildcats' },
    });
    expect(getState().doc.show.dirty).toBe(true);

    const toast = await findToast(/New game against Hornets/);
    await user.click(within(toast).getByRole('button', { name: 'Undo' }));
    const restored = getState().doc.show.data;
    expect(restored.teamSide).toBe('home');
    expect(restored.event.stats).toEqual({ p1: { kills: 4 } });
    expect(restored.event.score).toMatchObject({ homeSets: 2, homePoints: 9 });
  });

  it('changes nothing when cancelled or left without a name', async () => {
    app = await startApp();
    const before = getState().doc.show.data;
    const user = userEvent.setup();
    let started: Promise<boolean> = Promise.resolve(true);
    act(() => {
      started = newGame();
    });
    const dialog = await screen.findByRole('dialog');
    await user.clear(within(dialog).getByLabelText('Opponent'));
    await user.click(within(dialog).getByRole('button', { name: 'Start New Game' }));
    expect(within(dialog).getByText(/Enter the opponent/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await expect(started).resolves.toBe(false);
    expect(getState().doc.show.data).toBe(before);
  });
});
