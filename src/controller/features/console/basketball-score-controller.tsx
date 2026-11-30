import {
  ArrowLeftRight,
  ChevronRight,
  Ellipsis,
  Minus,
  Plus,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import type { BasketballScoreState, ScoreSide } from '@core/domain.js';
import { inBonus, isOvertime, periodLabel } from '@core/basketball.js';
import { lastGameEntry } from '@core/game-log.js';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Hint } from '@/components/picta/hint';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import { ask } from '@/state/dialogs';
import { basketballAction, undoGameAction } from '@/actions/match';
import { InlineName, TeamColorItems } from './score-controller';

const points = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homePoints : score.awayPoints;
const fouls = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homeFouls : score.awayFouls;
const timeouts = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homeTimeouts : score.awayTimeouts;

function TeamBlock({ side, score }: { side: ScoreSide; score: BasketballScoreState }) {
  const team = score[side];
  const possession = score.possession === side;
  const bonus = inBonus(score, side);
  return (
    <section
      aria-label={`${team.name} (${side === 'home' ? 'left' : 'right'})`}
      className="relative flex min-w-0 flex-1 flex-col gap-2 overflow-hidden rounded-lg border border-line bg-raised p-3 pl-4"
    >
      <span
        className="absolute inset-y-0 left-0 w-1"
        style={{ background: team.primaryColor }}
        aria-hidden
      />
      <div className="flex min-w-0 items-center gap-2">
        <InlineName side={side} score={score} />
        {bonus && (
          <span className="shrink-0 rounded-[3px] bg-warn-soft px-1.5 py-0.5 text-[11px] font-bold tracking-[0.08em] text-warn">
            BONUS
          </span>
        )}
        <Hint
          label={possession ? 'Clear the possession arrow' : `Possession arrow to ${team.name}`}
        >
          <button
            type="button"
            aria-pressed={possession}
            aria-label={`${team.name} possession`}
            onClick={() => basketballAction({ type: 'possession', side: possession ? null : side })}
            className={cn(
              'ml-auto flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent',
              possession
                ? 'bg-[#ffe36b] text-black'
                : 'text-fg-faint hover:bg-raised-hover hover:text-fg-muted',
            )}
          >
            {possession ? 'POSSESSION' : 'Possession'}
          </button>
        </Hint>
      </div>
      <div className="flex items-end justify-between gap-2">
        <output
          aria-label={`${team.name} points`}
          className="text-[clamp(44px,7vw,76px)] leading-[0.85] font-bold tracking-[-0.04em] text-fg tabular"
        >
          {points(score, side)}
        </output>
        <div className="flex flex-col items-end gap-1 pb-1 text-[12px]">
          <Counter
            label="Fouls"
            name={`${team.name} team fouls`}
            value={fouls(score, side)}
            onDown={() => basketballAction({ type: 'foul', side, delta: -1 })}
            onUp={() => basketballAction({ type: 'foul', side, delta: 1 })}
          />
          <Counter
            label="Timeouts"
            name={`${team.name} timeouts left`}
            value={timeouts(score, side)}
            downLabel={`${team.name} took a timeout`}
            upLabel={`Give ${team.name} a timeout back`}
            onDown={() => basketballAction({ type: 'timeout', side, delta: -1 })}
            onUp={() => basketballAction({ type: 'timeout', side, delta: 1 })}
          />
        </div>
      </div>
      <div className="grid grid-cols-[auto_1fr_1fr_1fr] gap-1.5">
        <Hint label={`Take a point away from ${team.name} (correction)`}>
          <Button
            variant="ghost"
            size="icon"
            className="h-11"
            aria-label={`Remove a point from ${team.name}`}
            disabled={points(score, side) === 0}
            onClick={() => basketballAction({ type: 'points', side, delta: -1 })}
          >
            <Minus />
          </Button>
        </Hint>
        {([1, 2, 3] as const).map((value) => (
          <Button
            key={value}
            className="h-11 bg-raised-hover text-[14px] font-semibold hover:brightness-125"
            aria-label={`${team.name} +${value}`}
            onClick={() => basketballAction({ type: 'score', side, points: value })}
          >
            +{value}
          </Button>
        ))}
      </div>
    </section>
  );
}

function Counter({
  label,
  name,
  value,
  downLabel,
  upLabel,
  onDown,
  onUp,
}: {
  label: string;
  name: string;
  value: number;
  downLabel?: string;
  upLabel?: string;
  onDown(): void;
  onUp(): void;
}) {
  return (
    <span className="flex items-center gap-1">
      <span className="text-fg-faint">{label}</span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={downLabel ?? `${name} − 1`}
        disabled={value === 0}
        onClick={onDown}
      >
        <Minus />
      </Button>
      <span className="w-4 text-center font-semibold text-fg tabular" aria-label={name}>
        {value}
      </span>
      <Button variant="ghost" size="icon-sm" aria-label={upLabel ?? `${name} + 1`} onClick={onUp}>
        <Plus />
      </Button>
    </span>
  );
}

/**
 * Basketball scoring. Team buttons score without a player; player baskets
 * and fouls are entered in the statistics deck, which moves the team score
 * in the same undo step.
 */
export function BasketballScoreController({ score }: { score: BasketballScoreState }) {
  const log = usePicta((state) => state.gameLog);
  const undoLabel = lastGameEntry(log)?.label ?? null;
  return (
    <section aria-label="Game" className="flex flex-col gap-2">
      <div className="flex h-8 items-center gap-2">
        <h2 className="label-caps">Game</h2>
        <span className="text-[12px] text-fg-muted">
          {periodLabel(score)}
          {isOvertime(score) ? ' · overtime' : ''} · bonus at {score.bonusFouls} team fouls
        </span>
        <div className="ml-auto flex items-center gap-1">
          <GameMenu score={score} />
        </div>
      </div>
      <div className="flex gap-2">
        <TeamBlock side="home" score={score} />
        <TeamBlock side="away" score={score} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Hint label={undoLabel ? `Undo: ${undoLabel}` : 'Nothing to undo'} keys={['Z']}>
          <Button disabled={!undoLabel} onClick={undoGameAction} className="max-w-[46%]">
            <Undo2 />
            <span className="truncate">{undoLabel ? `Undo · ${undoLabel}` : 'Undo'}</span>
          </Button>
        </Hint>
        <Hint label="Swap the teams' sides on the scoreboard">
          <Button variant="ghost" onClick={() => basketballAction({ type: 'swap-sides' })}>
            <ArrowLeftRight />
            Swap sides
          </Button>
        </Hint>
        <div className="ml-auto">
          <Hint label="Next period. Team fouls start again at zero; Undo reverses it.">
            <Button variant="primary" onClick={() => basketballAction({ type: 'next-period' })}>
              <ChevronRight />
              Next Period
            </Button>
          </Hint>
        </div>
      </div>
    </section>
  );
}

async function resetGame(): Promise<void> {
  const confirmed = await ask.confirm({
    title: 'Start a new game?',
    body: 'Points, period, fouls, timeouts and possession are reset. Team names and colours stay. You can still Undo afterwards.',
    confirmLabel: 'Reset Score',
    tone: 'danger',
  });
  if (confirmed) basketballAction({ type: 'reset' });
}

function GameMenu({ score }: { score: BasketballScoreState }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label="Game options" />}
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Periods</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={String(score.regulationPeriods)}
          onValueChange={(value) =>
            basketballAction({ type: 'regulation-periods', value: value === '2' ? 2 : 4 })
          }
        >
          <DropdownMenuRadioItem value="4">Four quarters</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="2">Two halves</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Corrections</DropdownMenuLabel>
        <DropdownMenuItem
          disabled={score.period <= 1}
          onClick={() => basketballAction({ type: 'period', value: score.period - 1 })}
        >
          Period − 1 (now {periodLabel(score)})
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => basketballAction({ type: 'bonus-fouls', value: score.bonusFouls + 1 })}
        >
          Bonus at {score.bonusFouls + 1} fouls
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={score.bonusFouls <= 1}
          onClick={() => basketballAction({ type: 'bonus-fouls', value: score.bonusFouls - 1 })}
        >
          Bonus at {score.bonusFouls - 1} fouls
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() =>
            basketballAction({ type: 'timeouts-per-game', value: score.timeoutsPerGame + 1 })
          }
        >
          {score.timeoutsPerGame + 1} timeouts per game
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={score.timeoutsPerGame <= 0}
          onClick={() =>
            basketballAction({ type: 'timeouts-per-game', value: score.timeoutsPerGame - 1 })
          }
        >
          {score.timeoutsPerGame - 1} timeouts per game
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <TeamColorItems score={score} />
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => void resetGame()}>
          <RotateCcw />
          Reset Score for a New Game…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
