import { describe, expect, it } from 'vitest';
import {
  defaultShowDocument,
  parseShow,
  serializeShow,
  inMemoryShowBody,
} from '../src/core/show-file.js';
import { defaultMediaSet } from '../src/core/media.js';
import { defaultVolleyballScore } from '../src/core/score.js';
import { createTeam, addPlayer, makePlayer } from '../src/core/teams.js';
import type { ShowDocument, Team } from '../src/core/domain.js';
import { newDocumentSession } from '../src/app/document-lifecycle.js';
import {
  createRecoverySnapshot,
  parseRecoverySnapshot,
  serializeRecoverySnapshot,
} from '../src/app/recovery.js';

function v3Show(team: Record<string, unknown>, score: object) {
  const base = defaultShowDocument();
  return JSON.stringify({
    version: 3,
    media: { kind: 'inline', data: defaultMediaSet('Inline') },
    team: { kind: 'inline', data: team },
    event: { stats: {}, liveGroups: {}, score },
    screens: base.screens,
    defaultScreenId: base.defaultScreenId,
  });
}

const v1Team = (sport: string) => ({
  version: 1,
  id: 'team',
  name: 'Wildcats',
  sport,
  colors: { primary: '#0f6b46', secondary: '#ffffff' },
  players: [{ id: 'p1', number: '3', name: 'Ana', media: {} }],
  groups: [],
});

describe('.picta v3 → v4', () => {
  it('keeps the team on its score side and turns the other side into a Quick Opponent', () => {
    const score = {
      ...defaultVolleyballScore(),
      home: { name: 'Eagles', primaryColor: '#9a1b2f' },
      away: { name: 'Wildcats', primaryColor: '#0f6b46' },
      homePoints: 7,
    };
    const parsed = parseShow(v3Show(v1Team('volleyball'), score));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.version).toBe(4);
    expect(parsed.value.teamSide).toBe('away');
    expect(parsed.value.opponent).toEqual({
      kind: 'quick',
      opponent: { name: 'Eagles', color: '#9a1b2f' },
    });
    expect(parsed.value.event.score).toMatchObject({ sport: 'volleyball', homePoints: 7 });
    const body = JSON.parse(serializeShow(parsed.value, '/shows/g.picta', 'posix'));
    expect(body.version).toBe(4);
    expect(body.home).toEqual({ kind: 'quick', name: 'Eagles', color: '#9a1b2f' });
    expect(body.away.kind).toBe('team');
    expect(body.team).toBeUndefined();
  });

  it('gives a basketball team a basketball score with the same names', () => {
    const parsed = parseShow(v3Show(v1Team('basketball'), defaultVolleyballScore()));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.event.score).toMatchObject({
      sport: 'basketball',
      period: 1,
      home: { name: 'Home' },
    });
  });

  it('keeps a dropped-sport team read-only inside a show', () => {
    const parsed = parseShow(v3Show(v1Team('football'), defaultVolleyballScore()));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.team?.data?.legacy).toEqual({ sport: 'football' });
    expect(parsed.value.event.score?.sport).toBe('volleyball');
    const body = JSON.parse(serializeShow(parsed.value, '/shows/g.picta', 'posix'));
    expect(body.home.team.data).toMatchObject({ version: 1, sport: 'football' });
  });
});

describe('.picta v4', () => {
  function withTeams(): ShowDocument {
    const base = defaultShowDocument();
    let away: Team = createTeam('Eagles', 'basketball', '#9a1b2f', '#ffffff', 'away-team');
    away = addPlayer(away, makePlayer('22', 'Opp', '', 'o1'));
    let home: Team = createTeam('Wildcats', 'basketball', '#0f6b46', '#ffffff', 'home-team');
    home = addPlayer(home, {
      ...makePlayer('3', 'Ana', '', 'p1'),
      media: { photo: { path: '/shows/photos/ana.png' } },
    });
    return {
      ...base,
      team: { kind: 'inline', data: home },
      teamSide: 'home',
      opponent: { kind: 'team', resource: { kind: 'inline', data: away } },
      event: {
        stats: { p1: { points: 2 }, o1: { fouls: 1 } },
        liveGroups: {},
        score: { ...defaultVolleyballScore(), sport: 'volleyball' },
      },
    };
  }

  it('round-trips two full teams and keeps statistics for both', () => {
    const show = withTeams();
    const parsed = parseShow(serializeShow(show, '/shows/g.picta', 'posix'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.teamSide).toBe('home');
    expect(parsed.value.opponent.kind).toBe('team');
    expect(parsed.value.event.stats).toEqual({ p1: { points: 2 }, o1: { fouls: 1 } });
    // The basketball team's score follows its sport.
    expect(parsed.value.event.score?.sport).toBe('basketball');
  });

  it('rejects statistics for a player on neither team, and a bad Quick Opponent', () => {
    const body = JSON.parse(serializeShow(withTeams(), '/shows/g.picta', 'posix'));
    body.event.stats.ghost = { points: 1 };
    expect(parseShow(JSON.stringify(body))).toMatchObject({ ok: false, kind: 'invalid-event' });
    const quick = JSON.parse(serializeShow(defaultShowDocument(), '/shows/g.picta', 'posix'));
    quick.away = { kind: 'quick', name: 'X', color: 'red' };
    expect(parseShow(JSON.stringify(quick))).toMatchObject({ ok: false, kind: 'invalid-opponent' });
  });

  it('recovers an unsaved show whose inline team has player photos', () => {
    const session = newDocumentSession(withTeams());
    session.show.dirty = true;
    const snapshot = createRecoverySnapshot(session, 1234);
    expect(inMemoryShowBody(snapshot.data)['home']).toBeDefined();
    const parsed = parseRecoverySnapshot(serializeRecoverySnapshot(snapshot));
    expect(parsed).not.toBeNull();
    expect(parsed?.data.team?.data?.players[0]?.media.photo?.path).toBe('/shows/photos/ana.png');
  });
});
