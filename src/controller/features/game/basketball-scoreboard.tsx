import { useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Undo2 } from 'lucide-react';
import type { BasketballScoreState, ScoreSide } from '@core/domain.js';
import { inBonus, periodLabel } from '@core/basketball.js';
import { lastGameEntry } from '@core/game-log.js';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/picta/hint';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import { basketballAction, undoGameAction } from '@/actions/match';
import { CorrectScoreDialog } from './correct-score';
import { TeamName } from './team-name';
import {
  CorrectButton,
  GameToolbar,
  ScoreFigure,
  ScoreRow,
  correctingButton,
  scoringButton,
  toolButton,
} from './score-parts';

const points = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homePoints : score.awayPoints;
const fouls = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homeFouls : score.awayFouls;
const timeouts = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homeTimeouts : score.awayTimeouts;

/** "Fouls 3": reads as data, adds a team foul when pressed. */
function CountButton({
  label,
  value,
  name,
  hint,
  disabled,
  onClick,
}: {
  label: string;
  value: number;
  name: string;
  hint: string;
  disabled?: boolean;
  onClick(): void;
}) {
  return (
    <Hint label={hint}>
      <button
        type="button"
        aria-label={name}
        disabled={disabled}
        onClick={onClick}
        className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] text-fg-faint outline-none hover:bg-raised-hover hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-accent active:bg-accent-soft disabled:opacity-40"
      >
        {label}
        <span className="font-semibold text-fg tabular">{value}</span>
      </button>
    </Hint>
  );
}

function Team({ side, score }: { side: ScoreSide; score: BasketballScoreState }) {
  const correcting = usePicta((state) => state.correcting);
  const team = score[side];
  const left = timeouts(score, side);
  const teamFouls = fouls(score, side);
  return (
    <section
      aria-label={`${team.name} (${side === 'home' ? 'left' : 'right'})`}
      className="flex min-w-0 flex-col items-center"
    >
      <TeamName side={side} score={score} />
      <ScoreFigure label={`${team.name} points`} value={points(score, side)} />
      <div className="mt-1 flex h-7 items-center gap-3">
        <CountButton
          label="Fouls"
          value={teamFouls}
          name={correcting ? `Remove a team foul from ${team.name}` : `${team.name} team foul`}
          hint={correcting ? 'Remove a team foul' : 'Add a team foul'}
          disabled={correcting && teamFouls === 0}
          onClick={() => basketballAction({ type: 'foul', side, delta: correcting ? -1 : 1 })}
        />
        <CountButton
          label="Timeouts"
          value={left}
          name={correcting ? `Give ${team.name} a timeout back` : `${team.name} took a timeout`}
          hint={correcting ? 'Give a timeout back' : 'Use a timeout'}
          disabled={correcting ? left >= score.timeoutsPerGame : left === 0}
          onClick={() => basketballAction({ type: 'timeout', side, delta: correcting ? 1 : -1 })}
        />
        {inBonus(score, side) && (
          <span
            className="text-[13px] font-semibold text-warn"
            title={`${team.name} shoots bonus free throws`}
          >
            Bonus
          </span>
        )}
      </div>
    </section>
  );
}

function Baskets({ side, score }: { side: ScoreSide; score: BasketballScoreState }) {
  const correcting = usePicta((state) => state.correcting);
  const name = score[side].name;
  return (
    <div className="grid w-full grid-cols-3 gap-2">
      {([1, 2, 3] as const).map((value) =>
        correcting ? (
          <Button
            key={value}
            className={correctingButton}
            disabled={points(score, side) < value}
            aria-label={`Remove ${value} from ${name}`}
            onClick={() => basketballAction({ type: 'points', side, delta: -value })}
          >
            −{value}
          </Button>
        ) : (
          <Button
            key={value}
            className={cn(scoringButton, 'text-[18px]')}
            aria-label={`${name} +${value}`}
            onClick={() => basketballAction({ type: 'score', side, points: value })}
          >
            +{value}
          </Button>
        ),
      )}
    </div>
  );
}

function Possession({ score }: { score: BasketballScoreState }) {
  const arrow = (side: ScoreSide) => {
    const active = score.possession === side;
    const Icon = side === 'home' ? ChevronLeft : ChevronRight;
    return (
      <button
        type="button"
        aria-pressed={active}
        aria-label={`${score[side].name} possession`}
        title={active ? 'Clear the possession arrow' : `Possession arrow to ${score[side].name}`}
        onClick={() => basketballAction({ type: 'possession', side: active ? null : side })}
        className={cn(
          'flex size-8 items-center justify-center rounded-md outline-none hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-accent',
          active ? 'text-fg' : 'text-fg-faint/50',
        )}
      >
        <Icon className={cn('size-5', active && 'stroke-[3]')} />
      </button>
    );
  };
  return (
    <div role="group" aria-label="Possession arrow" className="flex items-center gap-1">
      {arrow('home')}
      <span className="text-[13px] text-fg-muted">Possession</span>
      {arrow('away')}
    </div>
  );
}

/**
 * Basketball: the score dominates, +1/+2/+3 per team, team fouls and
 * timeouts read as numbers that add when pressed. Player baskets and fouls
 * are entered in the stats table. There is no game clock.
 */
export function BasketballScoreboard({ score }: { score: BasketballScoreState }) {
  const log = usePicta((state) => state.gameLog);
  const [adjusting, setAdjusting] = useState(false);
  const undoLabel = lastGameEntry(log)?.label ?? null;
  const nextLabel = periodLabel({ ...score, period: score.period + 1 });
  return (
    <section aria-label="Game" className="flex shrink-0 flex-col gap-3 pt-1">
      <ScoreRow
        left={<Team side="home" score={score} />}
        center={
          <>
            <p className="text-[24px] font-semibold tracking-[0.04em] text-fg">
              {periodLabel(score)}
            </p>
            <Possession score={score} />
          </>
        }
        right={<Team side="away" score={score} />}
      />
      <ScoreRow
        left={<Baskets side="home" score={score} />}
        right={<Baskets side="away" score={score} />}
      />
      <GameToolbar onAdjust={() => setAdjusting(true)}>
        <Hint label={undoLabel ? `Undo ${undoLabel}` : 'Nothing to undo'} keys={['Z']}>
          <Button
            variant="ghost"
            className={toolButton}
            disabled={!undoLabel}
            onClick={undoGameAction}
            aria-label={undoLabel ? `Undo ${undoLabel}` : 'Undo'}
          >
            <Undo2 />
            Undo
            {undoLabel && <span className="max-w-56 truncate text-fg-faint">{undoLabel}</span>}
          </Button>
        </Hint>
        <Button
          variant="ghost"
          className={toolButton}
          onClick={() => basketballAction({ type: 'swap-sides' })}
        >
          Swap sides
        </Button>
        <CorrectButton />
        <Hint label="Team fouls start again at zero. Undo reverses it.">
          <Button
            variant="ghost"
            className={toolButton}
            aria-label="Next Period"
            onClick={() => basketballAction({ type: 'next-period' })}
          >
            Next period
            <ArrowRight />
            {nextLabel}
          </Button>
        </Hint>
      </GameToolbar>
      <CorrectScoreDialog open={adjusting} onOpenChange={setAdjusting} score={score} />
    </section>
  );
}
