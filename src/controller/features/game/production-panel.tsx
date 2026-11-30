import { useMemo, useState } from 'react';
import { Film, IdCard, Play, Search } from 'lucide-react';
import type { Player } from '@core/domain.js';
import { playerHasVideo } from '@core/player-cues.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Hint } from '@/components/picta/hint';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import {
  cueTargetFor,
  defaultLiveGroup,
  describeCueTarget,
  effectiveGroupIds,
  programScreen,
} from '@/state/derive';
import { useShowData, useTeam } from '@/hooks';
import { playGroupInOrder, playerLabel, presentSinglePlayer } from '@/actions/cues';

function LineupLauncher() {
  const team = useTeam();
  const live = usePicta((state) => state.output.phase === 'live');
  const busy = usePicta((state) => state.output.cue.state.active);
  if (!team) return null;
  const starters = team.introOrder
    .map((id) => team.players.find((player) => player.id === id))
    .filter((player): player is Player => player !== undefined);
  const summary = {
    players: starters.length,
    videos: starters.filter(playerHasVideo).length,
    opener: Boolean(team.opener),
    closer: Boolean(team.closer),
  };
  const empty = summary.players === 0;
  return (
    <section aria-label="Starting lineup" className="flex flex-col gap-1.5">
      <h3 className="text-[11px] font-semibold tracking-[0.08em] text-fg-faint">STARTING LINEUP</h3>
      <Hint
        label={
          empty
            ? 'Choose the starting lineup on the Team tab'
            : live
              ? 'Open the lineup runner'
              : 'Go live to run the lineup'
        }
      >
        <Button
          variant="cue"
          size="xl"
          className="h-12 w-full justify-start gap-3"
          disabled={!live || busy || empty}
          onClick={() =>
            void playGroupInOrder(
              { id: 'intro-order', name: 'Starting lineup', playerIds: team.introOrder },
              team.introOrder,
            )
          }
        >
          <Play className="size-4 fill-current" />
          <span className="flex min-w-0 flex-col items-start leading-tight">
            <span>Run starting lineup</span>
            <span className="truncate text-[11px] font-normal text-fg-muted">
              {empty
                ? 'No starters chosen'
                : `${summary.players} players · ${summary.videos} video${summary.videos === 1 ? '' : 's'}${summary.opener ? ' · opener' : ''}${summary.closer ? ' · closer' : ''}`}
            </span>
          </span>
        </Button>
      </Hint>
    </section>
  );
}

function PlayerCues() {
  const team = useTeam();
  const data = useShowData();
  const live = usePicta((state) => state.output.phase === 'live');
  const busy = false;
  const [query, setQuery] = useState('');
  const onCourt = useMemo(() => {
    const group = team ? defaultLiveGroup(team) : undefined;
    return new Set(group ? effectiveGroupIds(data, group) : []);
  }, [team, data]);
  const players = useMemo(() => {
    if (!team) return [];
    const value = query.trim().toLocaleLowerCase();
    const matches = (player: Player) =>
      !value ||
      player.number === value ||
      player.name.toLocaleLowerCase().includes(value) ||
      (player.position ?? '').toLocaleLowerCase() === value;
    const list = team.players.filter(matches);
    return [...list.filter((p) => onCourt.has(p.id)), ...list.filter((p) => !onCourt.has(p.id))];
  }, [team, query, onCourt]);
  if (!team) return null;
  return (
    <section aria-label="Player cards" className="flex min-h-0 flex-1 flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <h3 className="shrink-0 text-[11px] font-semibold tracking-[0.08em] text-fg-faint">
          PLAYER CARDS
        </h3>
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-fg-faint" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Number or name"
            aria-label="Find a player"
            className="h-8 pl-7"
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('');
            }}
          />
        </div>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <ul className="flex flex-col">
          {players.map((player) => (
            <li
              key={player.id}
              className={cn(
                'flex h-10 items-center gap-2 border-t border-line px-1 first:border-t-0',
                !onCourt.has(player.id) && 'text-fg-muted',
              )}
            >
              <span className="w-7 text-right text-[14px] font-semibold text-fg tabular">
                {player.number}
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px]">{player.name}</span>
              <Button
                size="sm"
                className="h-8"
                disabled={!live || busy}
                onClick={() => void presentSinglePlayer(player.id, 'card')}
                aria-label={`Show card for ${playerLabel(player)}`}
              >
                <IdCard />
                Card
              </Button>
              <Button
                size="sm"
                className="h-8"
                disabled={!live || busy || !playerHasVideo(player)}
                onClick={() => void presentSinglePlayer(player.id, 'video')}
                aria-label={`Play intro for ${playerLabel(player)}`}
              >
                <Film />
                Intro
              </Button>
            </li>
          ))}
        </ul>
      </ScrollArea>
    </section>
  );
}

function CueTargetNote() {
  const screen = usePicta((state) => programScreen(state));
  const live = usePicta((state) => state.output.phase === 'live');
  const full = cueTargetFor(screen) === 'full-board';
  return (
    <p className="shrink-0 text-[11px] leading-snug text-fg-faint">
      {live ? 'Cues play in the ' : 'Go live to run cues. They play in the '}
      {describeCueTarget(screen).toLowerCase()}
      {full ? ` because ${screen.name} has no media panel.` : ` of ${screen.name}.`}
    </p>
  );
}

/** Everything that temporarily takes over the program during a game. */
export function ProductionPanel() {
  return (
    <section aria-label="Production" className="flex h-full min-h-0 flex-col gap-3">
      <h2 className="text-[11px] font-semibold tracking-[0.08em] text-fg-faint">PRODUCTION</h2>
      <LineupLauncher />
      <PlayerCues />
      <CueTargetNote />
    </section>
  );
}
