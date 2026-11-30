// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act } from '@testing-library/react';
import { getState } from '../../src/controller/state/store.js';
import { setTeamLogo, setTeamShortName } from '../../src/controller/actions/team.js';
import { startApp, type Started } from './harness.js';

let app: Started | null = null;
afterEach(() => {
  app?.dispose();
  app = null;
});

const team = () => getState().doc.show.data.team!.data!;

describe('team identity', () => {
  it('sets, trims, bounds and clears the short name', async () => {
    app = await startApp();
    act(() => setTeamShortName('  WILDCATS-VARSITY  '));
    expect(team().shortName).toBe('WILDCATS-VAR');
    expect(getState().doc.teamDirty).toBe(true);
    act(() => setTeamShortName(''));
    expect('shortName' in team()).toBe(false);
  });

  it('sets and removes the logo', async () => {
    app = await startApp();
    act(() => setTeamLogo({ path: '/art/logo.png' }));
    expect(team().logo).toEqual({ path: '/art/logo.png' });
    act(() => setTeamLogo(null));
    expect('logo' in team()).toBe(false);
  });
});
