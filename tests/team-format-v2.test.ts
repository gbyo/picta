import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseTeam,
  resolveTeamPaths,
  serializeTeam,
  teamReadOnlyReason,
} from '../src/core/team-file.js';
import { teamSportDefinition } from '../src/core/sports.js';
import {
  createTeam,
  makePlayer,
  addPlayer,
  removePlayer,
  setIntroOrder,
} from '../src/core/teams.js';

const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, 'fixtures', 'teams', name), 'utf8');

describe('.pictateam v1 migration', () => {
  it('opens a v1 volleyball team as v2 with the starting lineup as the intro order', () => {
    const parsed = parseTeam(fixture('v1-volleyball.pictateam'));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.readOnly).toBeUndefined();
    expect(parsed.value.version).toBe(2);
    expect(parsed.value.sport).toBe('volleyball');
    expect(parsed.value.introOrder).toEqual(['p3', 'p1']);
    expect(parsed.value.legacy).toBeUndefined();
    const written = JSON.parse(serializeTeam(parsed.value, '/teams/w.pictateam', 'posix'));
    expect(written.version).toBe(2);
    expect(written.introOrder).toEqual(['p3', 'p1']);
    expect(written.players[0].media.photo).toBe('Photos/ana.png');
  });

  it('opens a v1 team of a dropped sport read-only and writes it back unchanged as v1', () => {
    const text = fixture('v1-soccer.pictateam');
    const parsed = parseTeam(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.readOnly).toMatch(/soccer team from an older Picta/);
    expect(teamReadOnlyReason(parsed.value)).toBe(parsed.readOnly);
    expect(parsed.value.legacy).toEqual({ sport: 'soccer' });
    expect(parsed.value.introOrder).toEqual([]);
    expect(teamSportDefinition(parsed.value).stats).toEqual([]);
    expect(JSON.parse(serializeTeam(parsed.value, '/teams/fc.pictateam', 'posix'))).toEqual(
      JSON.parse(text),
    );
  });

  it('keeps a v1 custom sport block verbatim', () => {
    const text = fixture('v1-custom.pictateam');
    const parsed = parseTeam(text);
    expect(parsed.ok && parsed.readOnly).toBeTruthy();
    if (!parsed.ok) return;
    expect(JSON.parse(serializeTeam(parsed.value, '/t/d.pictateam', 'posix'))).toEqual(
      JSON.parse(text),
    );
  });
});

describe('.pictateam v2', () => {
  it('round-trips short name, logo, intro order, opener and closer with relative paths', () => {
    let team = createTeam('Wildcats', 'basketball', '#0f6b46', '#ffffff', 'team-1');
    team = addPlayer(team, makePlayer('3', 'Ana', '', 'p1'));
    team = addPlayer(team, makePlayer('11', 'Bea', '', 'p2'));
    team = {
      ...setIntroOrder(team, ['p2', 'p1', 'p2', 'missing']),
      shortName: 'WILD',
      logo: { path: '/teams/art/logo.png' },
      opener: { path: '/teams/art/open.mp4' },
      closer: { path: '/teams/art/close.png' },
    };
    expect(team.introOrder).toEqual(['p2', 'p1']);
    const text = serializeTeam(team, '/teams/w.pictateam', 'posix');
    const body = JSON.parse(text);
    expect(body).toMatchObject({
      version: 2,
      shortName: 'WILD',
      sport: 'basketball',
      logo: 'art/logo.png',
      opener: 'art/open.mp4',
      closer: 'art/close.png',
      introOrder: ['p2', 'p1'],
    });
    const parsed = parseTeam(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(resolveTeamPaths(parsed.value, '/teams/w.pictateam', 'posix')).toEqual(team);
  });

  it('rejects a v2 file with a dropped sport or a bad intro order', () => {
    const base = JSON.parse(
      serializeTeam(
        createTeam('T', 'volleyball', '#111111', '#ffffff', 't'),
        '/t.pictateam',
        'posix',
      ),
    );
    expect(parseTeam(JSON.stringify({ ...base, sport: 'soccer' }))).toMatchObject({
      ok: false,
      kind: 'invalid-sport',
    });
    expect(parseTeam(JSON.stringify({ ...base, introOrder: ['ghost'] }))).toMatchObject({
      ok: false,
    });
    expect(parseTeam(JSON.stringify({ ...base, logo: 'logo.mp4' }))).toMatchObject({ ok: false });
  });

  it('drops a removed player from the intro order', () => {
    let team = createTeam('T', 'volleyball', '#111111', '#ffffff', 't');
    team = addPlayer(team, makePlayer('1', 'A', '', 'a'));
    team = setIntroOrder(team, ['a']);
    expect(removePlayer(team, 'a').introOrder).toEqual([]);
  });
});
