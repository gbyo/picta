import { useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import type { Player } from '@core/domain.js';
import { playerHasVideo } from '@core/player-cues.js';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/picta/hint';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import {
  defaultLiveGroup,
  describeCueTarget,
  effectiveGroupIds,
  programScreen,
} from '@/state/derive';
import { useShowData, useTeam } from '@/hooks';
import { playGroupInOrder, playerLabel, presentSinglePlayer } from '@/actions/cues';

function LineupAction() {
  const team = useTeam();
  const live = usePicta((state) => state.output.phase === 'live');
  const busy = usePicta((state) => state.output.cue.state.active);
  const target = usePicta((state) => describeCueTarget(programScreen(state)).toLowerCase());
  if (!team) return null;
  const empty = team.introOrder.length === 0;
  return (
    <Hint
      label={
        empty
          ? 'Choose the starting lineup on the Team tab'
          : live
            ? `Introduce ${team.introOrder.length} starters in the ${target}`
            : 'Go live to run the lineup'
      }
    >
      <Button
        variant="ghost"
        className="h-9 w-full justify-start gap-2 px-2 text-[13px] font-medium text-fg"
        disabled={!live || busy || empty}
        onClick={() =>
          void playGroupInOrder(
            { id: 'intro-order', name: 'Starting lineup', playerIds: team.introOrder },
            team.introOrder,
          )
        }
      >
        <Play className="size-3.5 fill-current" />
        Run starting lineup
      </Button>
    </Hint>
  );
}

/**
 * Production: the lineup, and the roster as a calm list. A player's card and
 * intro actions appear on the row you point at, focus or select, in the same
 * place every time.
 */
export function ProductionPanel() {
  const team = useTeam();
  const data = useShowData();
  const live = usePicta((state) => state.output.phase === 'live');
  const [selected, setSelected] = useState<string | null>(null);
  const onCourt = useMemo(() => {
    const group = team ? defaultLiveGroup(team) : undefined;
    return new Set(group ? effectiveGroupIds(data, group) : []);
  }, [team, data]);
  const players = useMemo(() => {
    if (!team) return [];
    return [
      ...team.players.filter((p) => onCourt.has(p.id)),
      ...team.players.filter((p) => !onCourt.has(p.id)),
    ];
  }, [team, onCourt]);
  if (!team) return null;

  return (
    <section aria-label="Production" className="flex h-full min-h-0 flex-col gap-1">
      <LineupAction />
      <div className="mx-2 my-1 h-px bg-line" aria-hidden />
      <ScrollArea className="min-h-0 flex-1">
        <ul aria-label="Players" className="flex flex-col">
          {players.map((player: Player) => {
            const isSelected = selected === player.id;
            return (
              <li
                key={player.id}
                className={cn(
                  'group flex h-9 items-center gap-1 rounded-md pr-1',
                  isSelected ? 'bg-raised' : 'hover:bg-raised/60',
                )}
              >
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelected(isSelected ? null : player.id)}
                  className="flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="w-6 shrink-0 text-right text-[13px] font-semibold text-fg-muted tabular">
                    {player.number}
                  </span>
                  <span
                    className={cn(
                      'min-w-0 truncate text-[13px]',
                      onCourt.has(player.id) ? 'text-fg' : 'text-fg-muted',
                    )}
                  >
                    {player.name}
                  </span>
                </button>
                <span
                  className={cn(
                    'flex shrink-0 gap-0.5',
                    !isSelected &&
                      'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
                  )}
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7"
                    disabled={!live}
                    onClick={() => void presentSinglePlayer(player.id, 'card')}
                    aria-label={`Show card for ${playerLabel(player)}`}
                  >
                    Card
                  </Button>
                  {playerHasVideo(player) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7"
                      disabled={!live}
                      onClick={() => void presentSinglePlayer(player.id, 'video')}
                      aria-label={`Play intro for ${playerLabel(player)}`}
                    >
                      Intro
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      </ScrollArea>
    </section>
  );
}
