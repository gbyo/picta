import { useMemo, useState } from 'react';
import { ArrowLeftRight, Ellipsis, Film, IdCard, Pencil, Undo2, Users } from 'lucide-react';
import type { Player, PlayerGroup, RawPlayerStats } from '@core/domain.js';
import { emptyRawStats, volleyballDerivedStats, type SportDefinition } from '@core/sports.js';
import { lastStatEntry } from '@core/stat-log.js';
import { lastGameEntry } from '@core/game-log.js';
import { playerHasVideo } from '@core/player-cues.js';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
  /** Header text. */
  label: string;
  /** Full name for the accessible label. */
  name: string;
  /** What a press does: +1 to a stat, or a basket worth n points. */
  kind: 'stat' | 'basket';
  points?: 1 | 2 | 3;
  /** Show the running value inside the button. */
  showsValue: boolean;
}

function columnsFor(definition: SportDefinition): Column[] {
  if (definition.id === 'basketball') {
    const baskets: Column[] = ([1, 2, 3] as const).map((points) => ({
      id: `basket-${points}`,
      label: `+${points}`,
      name: points === 1 ? 'Free throw' : `${points}-point basket`,
      kind: 'basket',
      points,
      showsValue: false,
    }));
    const rest = definition.stats
      .filter((stat) => stat.id !== 'points')
      .map<Column>((stat) => ({
        id: stat.id,
        label: stat.id === 'fouls' ? 'FOUL' : stat.shortLabel,
        name: stat.label,
        kind: 'stat',
        showsValue: true,
      }));
    return [...baskets, ...rest];
  }
  return definition.stats.map((stat) => ({
    id: stat.id,
    label: stat.shortLabel,
    name: stat.label,
    kind: 'stat',
    showsValue: true,
  }));
}

function press(player: Player, column: Column, correcting: boolean): void {
  if (column.kind === 'basket') {
    const points = column.points ?? 1;
    playerScore(player.id, (correcting ? -points : points) as 1 | 2 | 3 | -1 | -2 | -3);
  } else recordStat(player.id, column.id, correcting ? -1 : 1);
}

function Summary({ definition, stats }: { definition: SportDefinition; stats: RawPlayerStats }) {
  if (definition.id === 'basketball')
    return (
      <span className="w-10 shrink-0 text-right text-[16px] font-semibold text-fg tabular">
        {stats['points'] ?? 0}
      </span>
    );
  const derived = volleyballDerivedStats(stats);
  return (
    <span className="w-10 shrink-0 text-right text-[14px] font-semibold text-fg tabular">
      {derived.points}
    </span>
  );
}

function foulTone(definition: SportDefinition, column: Column, value: number): string | undefined {
  if (definition.id !== 'basketball' || column.id !== 'fouls') return undefined;
  if (value >= 5) return 'text-danger';
  if (value >= 4) return 'text-warn';
  return undefined;
}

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
      className={cn('border-t border-line', benched && 'opacity-70')}
    >
      <th scope="row" className="py-1 pr-2 text-left font-normal">
        <span className="flex min-w-0 items-center gap-2">
          <span className="w-7 shrink-0 text-right text-[16px] font-semibold text-fg tabular">
            {player.number}
          </span>
          <span className="min-w-0 truncate text-[13px] font-medium text-fg">{player.name}</span>
          {player.position && (
            <span className="shrink-0 text-[11px] text-fg-faint">{player.position}</span>
          )}
        </span>
      </th>
      <td className="py-1 pr-2">
        <Summary definition={definition} stats={stats} />
      </td>
      {columns.map((column) => {
        const value = column.kind === 'stat' ? (stats[column.id] ?? 0) : null;
        const disabled =
          correcting &&
          (value === 0 ||
            (column.kind === 'basket' && (stats['points'] ?? 0) < (column.points ?? 1)));
        return (
          <td key={column.id} className="px-0.5 py-1">
            <button
              type="button"
              disabled={disabled}
              onClick={() => press(player, column, correcting)}
              aria-label={`${correcting ? 'Remove' : 'Add'} ${column.name} for ${playerLabel(player)}${value === null ? '' : `, now ${value}`}`}
              className={cn(
                'flex h-9 w-full min-w-10 items-center justify-center rounded-[5px] border text-[14px] font-semibold tabular outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-30 tall:h-10',
                correcting
                  ? 'border-warn/40 bg-warn-soft text-warn hover:bg-warn/20'
                  : column.kind === 'basket'
                    ? 'border-line-strong bg-raised-hover text-fg hover:brightness-125 active:bg-accent-soft'
                    : 'border-line bg-raised text-fg hover:border-line-strong hover:bg-raised-hover active:bg-accent-soft',
              )}
            >
              {column.kind === 'basket' ? (
                correcting ? (
                  `−${column.points}`
                ) : (
                  column.label
                )
              ) : correcting ? (
                <span>−{value}</span>
              ) : (
                <span
                  className={cn(
                    value === 0 && 'text-fg-faint',
                    foulTone(definition, column, value ?? 0),
                  )}
                >
                  {value}
                </span>
              )}
            </button>
          </td>
        );
      })}
      <td className="py-1 pl-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon" aria-label={`${player.name} options`} />}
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

function OnCourtEditor({ group, members }: { group: PlayerGroup; members: Set<string> }) {
  const team = useTeam();
  const overridden = usePicta((state) => group.id in state.doc.show.data.event.liveGroups);
  if (!team) return null;
  const full = group.maxPlayers !== undefined && members.size >= group.maxPlayers;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <p className="text-[13px] font-medium text-fg">
          On court
          <span className="ml-1.5 text-fg-faint tabular">
            {members.size}
            {group.maxPlayers !== undefined ? ` / ${group.maxPlayers}` : ''}
          </span>
        </p>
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
                  <span className="ml-auto text-[11px] text-fg-faint">{player.position}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </ScrollArea>
      <p className="text-[11px] leading-snug text-fg-faint">
        Tonight only. Saved with the show, never with the team.
      </p>
    </div>
  );
}

/**
 * Player statistics for the players on the floor: one row per player, one
 * button per stat. Every press adds; Correct switches the same buttons to
 * remove, so mistakes are fixed deliberately rather than with tiny minus
 * buttons everywhere. Undo is still the fast path.
 */
export function StatsTable() {
  const team = useTeam();
  const definition = useDefinition();
  const data = useShowData();
  const live = usePicta((state) => state.output.phase === 'live');
  const statLog = usePicta((state) => state.statLog);
  const gameLog = usePicta((state) => state.gameLog);
  const [showBench, setShowBench] = useState(false);
  const [correcting, setCorrecting] = useState(false);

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

  let undoLabel: string | null = null;
  if (definition.id === 'basketball') undoLabel = lastGameEntry(gameLog)?.label ?? null;
  else {
    const last = lastStatEntry(statLog);
    const lastPlayer = last ? team.players.find((player) => player.id === last.playerId) : null;
    const lastStat = last ? definition.stats.find((stat) => stat.id === last.statId) : null;
    if (last && lastPlayer && lastStat)
      undoLabel = `${playerLabel(lastPlayer)} ${lastStat.shortLabel} ${last.kind === 'add' ? '+1' : last.kind === 'subtract' ? '−1' : 'edit'}`;
  }
  const stats = data.event.stats;
  const rows = showBench ? [...members, ...bench] : members;

  return (
    <section aria-label="Stats" className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex h-8 shrink-0 items-center gap-1.5">
        <h2 className="text-[11px] font-semibold tracking-[0.08em] text-fg-faint">PLAYER STATS</h2>
        <Popover>
          <PopoverTrigger render={<Button variant="ghost" className="ml-1" />}>
            <Users />
            On court
            <span className="text-fg-faint tabular">
              {members.length}
              {group.maxPlayers !== undefined ? `/${group.maxPlayers}` : ''}
            </span>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 gap-2 p-3">
            <OnCourtEditor group={group} members={memberSet} />
          </PopoverContent>
        </Popover>
        <Button
          variant="ghost"
          aria-pressed={showBench}
          disabled={bench.length === 0}
          onClick={() => setShowBench((value) => !value)}
        >
          {showBench ? 'Hide bench' : `Bench ${bench.length}`}
        </Button>
        <div className="ml-auto flex items-center gap-1.5">
          <Hint label="Switch the stat buttons to remove one, for fixing a mistake" side="bottom">
            <Button
              aria-pressed={correcting}
              className={cn(correcting && 'border-warn/60 bg-warn-soft text-warn')}
              onClick={() => setCorrecting((value) => !value)}
            >
              <Pencil />
              {correcting ? 'Done correcting' : 'Correct'}
            </Button>
          </Hint>
          <Hint
            label={undoLabel ? `Undo the last stat: ${undoLabel}` : 'No stat to undo'}
            keys={definition.id === 'basketball' ? ['Z'] : ['⇧', 'Z']}
            side="bottom"
          >
            <Button disabled={!undoLabel} onClick={undoLastStat}>
              <Undo2 />
              <span className="max-w-56 truncate">
                {undoLabel ? `Undo ${undoLabel}` : 'Undo stat'}
              </span>
            </Button>
          </Hint>
        </div>
      </div>
      {correcting && (
        <p
          role="status"
          className="shrink-0 rounded-md bg-warn-soft px-3 py-1.5 text-[12px] text-warn"
        >
          Correcting: each press removes one. Press Done correcting when finished.
        </p>
      )}
      {members.length === 0 && !showBench ? (
        <EmptyState title="Nobody is on court">
          Use On court to choose tonight's players.
        </EmptyState>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <table className="w-full table-fixed border-collapse">
            <colgroup>
              <col className="w-[34%]" />
              <col className="w-12" />
              {columns.map((column) => (
                <col key={column.id} />
              ))}
              <col className="w-10" />
            </colgroup>
            <thead>
              <tr className="text-[11px] font-semibold tracking-[0.06em] text-fg-faint">
                <th className="pb-1 text-left font-semibold">PLAYER</th>
                <th className="pr-2 pb-1 text-right font-semibold">
                  {definition.id === 'basketball' ? 'PTS' : 'PTS'}
                </th>
                {columns.map((column) => (
                  <th
                    key={column.id}
                    className="pb-1 text-center font-semibold"
                    title={column.name}
                  >
                    {column.kind === 'basket' ? '' : column.label}
                  </th>
                ))}
                <th />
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
