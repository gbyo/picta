// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BasketballScoreState, ShowDocument } from '../../src/core/domain.js';
import { defaultScore } from '../../src/core/score.js';
import { getState } from '../../src/controller/state/store.js';
import { recordStat, renameSide } from '../../src/controller/actions/match.js';
import { renameTeam } from '../../src/controller/actions/team.js';
import { parseTeam } from '../../src/core/team-file.js';
import { goLiveFromUi, sampleShow, sampleTeam, startApp, type Started } from './harness.js';

let app: Started | null = null;
afterEach(() => {
  app?.dispose();
  app = null;
});

function basketballShow(): ShowDocument {
  const team = { ...sampleTeam(), sport: 'basketball' as const };
  return {
    ...sampleShow(),
    team: { kind: 'inline', data: team },
    event: { stats: {}, liveGroups: {}, score: defaultScore('basketball', team) },
  };
}

const score = () => getState().doc.show.data.event.score as BasketballScoreState;

describe('basketball game', () => {
  it('scores from the team panel and shows it on the live display', async () => {
    app = await startApp({ show: basketballShow() });
    await goLiveFromUi();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Wildcats +3' }));
    await user.click(screen.getByRole('button', { name: 'Next Period' }));
    expect(score()).toMatchObject({ homePoints: 3, period: 2 });
    expect(app.platform.output.callsTo('setScore').at(-1)!.args[0]).toMatchObject({
      sport: 'basketball',
      homePoints: 3,
      period: 2,
    });
  });

  it("undoes a player's basket and the team score together", async () => {
    app = await startApp({ show: basketballShow() });
    act(() => {
      recordStat('p2', 'points', 1);
      recordStat('p2', 'fouls', 1);
    });
    expect(score()).toMatchObject({ homePoints: 1, homeFouls: 1 });
    expect(getState().doc.show.data.event.stats['p2']).toMatchObject({ points: 1, fouls: 1 });
    fireEvent.keyDown(document.body, { key: 'z' });
    expect(score().homeFouls).toBe(0);
    expect(getState().doc.show.data.event.stats['p2']?.['fouls']).toBe(0);
    fireEvent.keyDown(document.body, { key: 'z' });
    expect(score().homePoints).toBe(0);
    expect(getState().doc.show.data.event.stats['p2']).toBeUndefined();
  });

  it('keeps the Quick Opponent in step with the scoreboard name', async () => {
    app = await startApp({ show: basketballShow() });
    act(() => renameSide('away', 'Eagles'));
    expect(getState().doc.show.data.opponent).toEqual({
      kind: 'quick',
      opponent: { name: 'Eagles', color: '#4b5563' },
    });
  });
});

describe('read-only legacy team', () => {
  it('refuses edits to a team of a dropped sport', async () => {
    const team = sampleTeam();
    const parsed = parseTeam(
      JSON.stringify({
        ...team,
        version: 1,
        sport: 'soccer',
        introOrder: undefined,
        players: team.players.map((player) => ({ ...player, media: {} })),
      }),
    );
    if (!parsed.ok) throw new Error(parsed.message);
    app = await startApp({
      show: { ...sampleShow(), team: { kind: 'inline', data: parsed.value } },
    });
    act(() => renameTeam('Renamed'));
    expect(getState().doc.show.data.team?.data?.name).toBe('Wildcats');
    expect(getState().doc.teamDirty).toBe(false);
  });
});
