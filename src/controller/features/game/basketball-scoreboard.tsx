import { useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ChevronRight,
  Ellipsis,
  Pencil,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import type { BasketballScoreState, ScoreSide } from '@core/domain.js';
import { inBonus, periodLabel } from '@core/basketball.js';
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
import { CorrectScoreDialog } from './correct-score';
import { TeamName } from './team-name';
import { ScoreFigure } from './score-figure';

const points = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homePoints : score.awayPoints;
const fouls = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homeFouls : score.awayFouls;
const timeouts = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homeTimeouts : score.awayTimeouts;

function Count({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: string | undefined;
}) {
  return (
    <span className="flex flex-col items-end leading-none">
      <span className={cn('text-[20px] font-semibold text-fg tabular', tone)}>{value}</span>
      <span className="mt-1 text-[11px] text-fg-faint">{label}</span>
    </span>
  );
}

function Side({ side, score }: { side: ScoreSide; score: BasketballScoreState }) {
  const team = score[side];
  const bonus = inBonus(score, side);
  const left = timeouts(score, side);
  return (
    <section
      aria-label={`${team.name} (${side === 'home' ? 'left' : 'right'})`}
      className="flex min-w-0 flex-1 flex-col gap-2 px-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-2">
        <TeamName side={side} score={score} className="min-w-0 flex-1" />
        {bonus && (
          <span
            className="shrink-0 rounded-[3px] border border-warn/50 px-1.5 py-0.5 text-[11px] font-semibold tracking-[0.08em] text-warn"
            title={`${team.name} shoots bonus free throws`}
          >
            BONUS
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <ScoreFigure label={`${team.name} points`} value={points(score, side)} />
        <span className="flex gap-4">
          <span aria-label={`${team.name} team fouls: ${fouls(score, side)}`}>
            <Count label="Fouls" value={fouls(score, side)} />
          </span>
          <span aria-label={`${team.name} timeouts left: ${left}`}>
            <Count label="Timeouts" value={left} tone={left === 0 ? 'text-fg-faint' : undefined} />
          </span>
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {([1, 2, 3] as const).map((value) => (
          <Button
            key={value}
            className="h-12 border-line-strong bg-raised-hover text-[18px] font-semibold active:bg-accent-soft tall:h-14"
            aria-label={`${team.name} +${value}`}
            onClick={() => basketballAction({ type: 'score', side, points: value })}
          >
            +{value}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Button
          className="h-9"
          aria-label={`${team.name} team foul`}
          onClick={() => basketballAction({ type: 'foul', side, delta: 1 })}
        >
          + Team foul
        </Button>
        <Button
          className="h-9"
          aria-label={`${team.name} took a timeout`}
          disabled={left === 0}
          onClick={() => basketballAction({ type: 'timeout', side, delta: -1 })}
        >
          Timeout
        </Button>
      </div>
    </section>
  );
}

function Possession({ score }: { score: BasketballScoreState }) {
  return (
    <div
      role="group"
      aria-label="Possession arrow"
      className="flex items-center justify-center gap-1"
    >
      <span className="w-10 shrink-0 text-[11px] font-semibold tracking-[0.06em] text-fg-faint">
        POSS
      </span>
      {(['home', 'away'] as const).map((side) => {
        const active = score.possession === side;
        const Icon = side === 'home' ? ArrowLeft : ArrowRight;
        return (
          <Hint
            key={side}
            label={
              active ? 'Clear the possession arrow' : `Possession arrow to ${score[side].name}`
            }
          >
            <button
              type="button"
              aria-pressed={active}
              aria-label={`${score[side].name} possession`}
              onClick={() => basketballAction({ type: 'possession', side: active ? null : side })}
              className={cn(
                'flex h-9 flex-1 items-center justify-center rounded-md border outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent',
                active
                  ? 'border-fg bg-fg text-canvas'
                  : 'border-line-strong text-fg-faint hover:bg-raised-hover hover:text-fg',
              )}
            >
              <Icon className="size-4" />
            </button>
          </Hint>
        );
      })}
    </div>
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
        <DropdownMenuLabel>Bonus at {score.bonusFouls} team fouls</DropdownMenuLabel>
        <DropdownMenuItem
          onClick={() => basketballAction({ type: 'bonus-fouls', value: score.bonusFouls + 1 })}
        >
          Bonus at {score.bonusFouls + 1}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={score.bonusFouls <= 1}
          onClick={() => basketballAction({ type: 'bonus-fouls', value: score.bonusFouls - 1 })}
        >
          Bonus at {score.bonusFouls - 1}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{score.timeoutsPerGame} timeouts per game</DropdownMenuLabel>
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
        <DropdownMenuItem variant="destructive" onClick={() => void resetGame()}>
          <RotateCcw />
          Reset Score for a New Game…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Basketball team controls. Team buttons score without a player; a player's
 * basket or foul is entered in the stats table and moves the team score in
 * the same undo step. There is no game clock: the operator follows the
 * official one.
 */
export function BasketballScoreboard({ score }: { score: BasketballScoreState }) {
  const log = usePicta((state) => state.gameLog);
  const [correcting, setCorrecting] = useState(false);
  const undoLabel = lastGameEntry(log)?.label ?? null;
  const nextLabel = periodLabel({ ...score, period: score.period + 1 });
  return (
    <section
      aria-label="Game"
      className="flex shrink-0 items-stretch rounded-lg border border-line bg-surface"
    >
      <Side side="home" score={score} />
      <div className="relative flex w-56 shrink-0 flex-col gap-1.5 border-x border-line px-3 py-3">
        <div className="absolute top-1.5 right-1.5">
          <GameMenu score={score} />
        </div>
        <div className="text-center">
          <p className="text-[20px] font-semibold text-fg">{periodLabel(score)}</p>
          <p className="text-[12px] text-fg-muted">Bonus at {score.bonusFouls} fouls</p>
        </div>
        <Possession score={score} />
        <Hint label={undoLabel ? `Undo: ${undoLabel}` : 'Nothing to undo'} keys={['Z']}>
          <Button
            size="lg"
            className="h-10 w-full justify-start"
            disabled={!undoLabel}
            onClick={undoGameAction}
          >
            <Undo2 />
            <span className="truncate">{undoLabel ? `Undo ${undoLabel}` : 'Undo'}</span>
          </Button>
        </Hint>
        <div className="grid grid-cols-2 gap-1">
          <Hint label="Swap the teams' sides on the scoreboard">
            <Button onClick={() => basketballAction({ type: 'swap-sides' })}>
              <ArrowLeftRight />
              Swap
            </Button>
          </Hint>
          <Button onClick={() => setCorrecting(true)}>
            <Pencil />
            Correct
          </Button>
        </div>
        <Hint label="Team fouls start again at zero. Undo reverses it.">
          <Button
            variant="primary"
            size="lg"
            className="mt-auto h-10 w-full"
            aria-label="Next Period"
            onClick={() => basketballAction({ type: 'next-period' })}
          >
            Next · {nextLabel}
            <ChevronRight />
          </Button>
        </Hint>
      </div>
      <Side side="away" score={score} />
      <CorrectScoreDialog open={correcting} onOpenChange={setCorrecting} score={score} />
    </section>
  );
}
