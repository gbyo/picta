import { useMemo, useState } from 'react';
import { ArrowLeftRight, ChevronDown, Ellipsis, Film, IdCard, Undo2, Users } from 'lucide-react';
import type { Player, PlayerGroup, RawPlayerStats } from '@core/domain.js';
import { emptyRawStats, volleyballDerivedStats, type SportDefinition } from '@core/sports.js';
import { lastStatEntry } from '@core/stat-log.js';
import { playerHasVideo } from '@core/player-cues.js';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Hint } from '@/components/picta/hint';
import { EmptyState } from '@/components/picta/section';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import { defaultLiveGroup, effectiveGroupIds } from '@/state/derive';
import { useDefinition, useShowData, useTeam } from '@/hooks';
import {
  playerScore,
  recordStat,
  resetLiveMembership,
  setLiveMembership,
  substitute,
  undoLastStat,
} from '@/actions/match';
import { playerLabel, presentSinglePlayer } from '@/actions/cues';

/** One clickable column of the table. */
interface Column {
  id: string;
  label: string;
  name: string;
  kind: 'stat' | 'basket';
  points?: 1 | 2 | 3;
}

function columnsFor(definition: SportDefinition): Column[] {
  if (definition.id === 'basketball')
    return [
      ...([1, 2, 3] as const).map<Column>((points) => ({
        id: `basket-${points}`,
        label: `+${points}`,
        name: points === 1 ? 'Free throw' : `${points}-point basket`,
        kind: 'basket',
        points,
      })),
      ...definition.stats
        .filter((stat) => stat.id !== 'points')
        .map<Column>((stat) => ({
          id: stat.id,
          label: stat.id === 'fouls' ? 'PF' : stat.shortLabel,
          name: stat.label,
          kind: 'stat',
        })),
    ];
  return definition.stats.map((stat) => ({
    id: stat.id,
    label: stat.shortLabel,
    name: stat.label,
    kind: 'stat',
  }));
}

function press(player: Player, column: Column, correcting: boolean): void {
  if (column.kind === 'basket') {
    const points = column.points ?? 1;
    playerScore(player.id, (correcting ? -points : points) as 1 | 2 | 3 | -1 | -2 | -3);
  } else recordStat(player.id, column.id, correcting ? -1 : 1);
}

function points(definition: SportDefinition, stats: RawPlayerStats): number {
  return definition.id === 'basketball'
    ? (stats['points'] ?? 0)
    : volleyballDerivedStats(stats).points;
}

function foulTone(definition: SportDefinition, column: Column, value: number): string {
  if (definition.id !== 'basketball' || column.id !== 'fouls') return '';
  return value >= 5 ? 'text-danger' : value >= 4 ? 'text-warn' : '';
}

/** A value that is also a control: invisible as a button until hovered, focused or pressed. */
const cell =
  'flex h-8 w-full items-center justify-center rounded-[4px] text-[14px] tabular outline-none transition-colors duration-75 hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-accent active:bg-accent-soft disabled:pointer-events-none disabled:opacity-30';

function PlayerRow({
  player,
  columns,
  definition,
  stats,
  group,
  bench,
  live,
  correcting,
  benched,
}: {
  player: Player;
  columns: Column[];
  definition: SportDefinition;
  stats: RawPlayerStats;
  group: PlayerGroup;
  bench: Player[];
  live: boolean;
  correcting: boolean;
  benched: boolean;
}) {
  return (
    <tr
      aria-label={playerLabel(player)}
      className={cn('group border-t border-line', benched && 'text-fg-muted')}
    >
      <th scope="row" className="h-10 pr-3 text-left font-normal">
        <span className="flex min-w-0 items-baseline gap-2.5">
          <span className="w-6 shrink-0 text-right text-[14px] font-semibold tabular">
            {player.number}
          </span>
          <span className={cn('min-w-0 truncate text-[13px]', !benched && 'text-fg')}>
            {player.name}
          </span>
        </span>
      </th>
      <td className="pr-3 text-right text-[14px] font-semibold text-fg tabular">
        {points(definition, stats)}
      </td>
      {columns.map((column) => {
        const value = column.kind === 'stat' ? (stats[column.id] ?? 0) : null;
        const disabled =
          correcting &&
          (column.kind === 'basket' ? (stats['points'] ?? 0) < (column.points ?? 1) : value === 0);
        return (
          <td key={column.id} className="px-px">
            <button
              type="button"
              disabled={disabled}
              onClick={() => press(player, column, correcting)}
              aria-label={`${correcting ? 'Remove' : 'Add'} ${column.name} for ${playerLabel(player)}${value === null ? '' : `, now ${value}`}`}
              className={cn(
                cell,
                correcting
                  ? 'text-warn hover:bg-warn-soft'
                  : column.kind === 'basket'
                    ? 'text-[13px] font-medium text-fg-faint group-hover:text-fg-muted hover:text-fg'
                    : value === 0
                      ? 'text-fg-faint/70'
                      : cn('text-fg', foulTone(definition, column, value ?? 0)),
              )}
            >
              {column.kind === 'basket' ? (correcting ? `−${column.points}` : column.label) : value}
            </button>
          </td>
        );
      })}
      <td className="pl-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100"
                aria-label={`${player.name} options`}
              />
            }
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem
              disabled={!live}
              onClick={() => void presentSinglePlayer(player.id, 'card')}
            >
              <IdCard />
              Show Player Card
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!live || !playerHasVideo(player)}
              onClick={() => void presentSinglePlayer(player.id, 'video')}
            >
              <Film />
              Play Intro Video
            </DropdownMenuItem>
            {!live && <DropdownMenuLabel>Go live to present players</DropdownMenuLabel>}
            <DropdownMenuSeparator />
            {benched ? (
              <DropdownMenuItem onClick={() => setLiveMembership(group.id, player.id, true)}>
                Put on court
              </DropdownMenuItem>
            ) : (
              <>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger disabled={bench.length === 0}>
                    <ArrowLeftRight />
                    Substitute…
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-52">
                    {bench.map((other) => (
                      <DropdownMenuItem
                        key={other.id}
                        onClick={() => substitute(group.id, player.id, other.id)}
                      >
                        {playerLabel(other)}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuItem onClick={() => setLiveMembership(group.id, player.id, false)}>
                  Take off court
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  );
}

function OnCourt({
  group,
  members,
  showBench,
  onShowBench,
}: {
  group: PlayerGroup;
  members: Set<string>;
  showBench: boolean;
  onShowBench(value: boolean): void;
}) {
  const team = useTeam();
  const overridden = usePicta((state) => group.id in state.doc.show.data.event.liveGroups);
  if (!team) return null;
  const full = group.maxPlayers !== undefined && members.size >= group.maxPlayers;
  return (
    <Popover>
      <PopoverTrigger
        className="-ml-1 flex h-7 items-center gap-1 rounded-md px-1 text-[12px] font-normal text-fg-faint outline-none hover:bg-raised-hover hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-accent"
        aria-label="On court"
      >
        On court {members.size}
        {group.maxPlayers !== undefined ? `/${group.maxPlayers}` : ''}
        <ChevronDown className="size-3" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-2 p-3">
        <div className="flex items-center justify-between">
          <p className="text-[13px] font-medium text-fg">On court tonight</p>
          <Button
            variant="ghost"
            size="sm"
            disabled={!overridden}
            onClick={() => resetLiveMembership(group.id)}
          >
            Use saved players
          </Button>
        </div>
        <ScrollArea className="max-h-72">
          <ul className="flex flex-col">
            {team.players.map((player) => {
              const checked = members.has(player.id);
              return (
                <li key={player.id}>
                  <label
                    className={cn(
                      'flex h-8 items-center gap-2 rounded-[4px] px-1.5 text-[13px] hover:bg-raised-hover',
                      !checked && full && 'opacity-50',
                    )}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={!checked && full}
                      onCheckedChange={(value) =>
                        setLiveMembership(group.id, player.id, value === true)
                      }
                    />
                    <span className="w-6 text-right text-fg-muted tabular">{player.number}</span>
                    <span className="truncate text-fg">{player.name}</span>
                    <span className="ml-auto text-[12px] text-fg-faint">{player.position}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </ScrollArea>
        <label className="flex items-center justify-between border-t border-line pt-2 text-[13px] text-fg">
          Show the bench in the table
          <Switch checked={showBench} onCheckedChange={(value) => onShowBench(value === true)} />
        </label>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Player statistics as a table: data first, controls second. Each value is
 * pressable (it adds one), but looks like a number until hovered, focused or
 * pressed. In correction mode the same presses remove one.
 */
export function StatsTable() {
  const team = useTeam();
  const definition = useDefinition();
  const data = useShowData();
  const live = usePicta((state) => state.output.phase === 'live');
  const correcting = usePicta((state) => state.correcting);
  const statLog = usePicta((state) => state.statLog);
  const [showBench, setShowBench] = useState(false);

  const group = useMemo(() => (team ? defaultLiveGroup(team) : undefined), [team]);
  const memberIds = useMemo(() => (group ? effectiveGroupIds(data, group) : []), [data, group]);
  const members = useMemo(
    () =>
      memberIds
        .map((id) => team?.players.find((player) => player.id === id))
        .filter((player): player is Player => player !== undefined),
    [memberIds, team],
  );
  const memberSet = useMemo(() => new Set(memberIds), [memberIds]);
  const bench = useMemo(
    () => team?.players.filter((player) => !memberSet.has(player.id)) ?? [],
    [team, memberSet],
  );
  const columns = useMemo(() => (definition ? columnsFor(definition) : []), [definition]);

  if (!team || !definition)
    return (
      <EmptyState icon={<Users />} title="No team in this show">
        Open or create a team on the Team tab to keep player statistics.
      </EmptyState>
    );
  if (definition.stats.length === 0 || !group)
    return (
      <EmptyState icon={<Users />} title="No statistics for this team">
        Picta keeps statistics for volleyball and basketball teams.
      </EmptyState>
    );

  // Basketball shares one undo history with the score; volleyball stats have their own.
  let undoLabel: string | null = null;
  if (definition.id === 'volleyball') {
    const last = lastStatEntry(statLog);
    const lastPlayer = last ? team.players.find((player) => player.id === last.playerId) : null;
    const lastStat = last ? definition.stats.find((stat) => stat.id === last.statId) : null;
    if (last && lastPlayer && lastStat)
      undoLabel = `${playerLabel(lastPlayer)} ${lastStat.shortLabel} ${last.kind === 'add' ? '+1' : last.kind === 'subtract' ? '−1' : 'edit'}`;
  }
  const stats = data.event.stats;
  const rows = showBench ? [...members, ...bench] : members;

  return (
    <section aria-label="Stats" className="flex h-full min-h-0 flex-col">
      {members.length === 0 && !showBench ? (
        <EmptyState title="Nobody is on court">
          <OnCourt
            group={group}
            members={memberSet}
            showBench={showBench}
            onShowBench={setShowBench}
          />
        </EmptyState>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <table className="w-full table-fixed border-collapse">
            <colgroup>
              <col className="w-[32%]" />
              <col className="w-12" />
              {columns.map((column) => (
                <col key={column.id} />
              ))}
              <col className="w-9" />
            </colgroup>
            <thead>
              <tr className="h-8 text-[11px] font-medium tracking-[0.04em] text-fg-faint">
                <th className="text-left font-normal">
                  <OnCourt
                    group={group}
                    members={memberSet}
                    showBench={showBench}
                    onShowBench={setShowBench}
                  />
                </th>
                <th className="pr-3 text-right font-medium">PTS</th>
                {columns.map((column) => (
                  <th key={column.id} className="text-center font-medium" title={column.name}>
                    {column.kind === 'basket' ? '' : column.label}
                  </th>
                ))}
                <th className="text-right">
                  {definition.id === 'volleyball' && (
                    <Hint
                      label={undoLabel ? `Undo the last stat: ${undoLabel}` : 'No stat to undo'}
                      keys={['⇧', 'Z']}
                    >
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={!undoLabel}
                        onClick={undoLastStat}
                        aria-label={undoLabel ? `Undo ${undoLabel}` : 'Undo stat'}
                      >
                        <Undo2 />
                      </Button>
                    </Hint>
                  )}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((player) => (
                <PlayerRow
                  key={player.id}
                  player={player}
                  columns={columns}
                  definition={definition}
                  stats={stats[player.id] ?? emptyRawStats(definition)}
                  group={group}
                  bench={bench}
                  live={live}
                  correcting={correcting}
                  benched={!memberSet.has(player.id)}
                />
              ))}
            </tbody>
          </table>
        </ScrollArea>
      )}
    </section>
  );
}
