import type { ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { BasketballScoreState, ScoreSide, ScoreState } from '@core/domain.js';
import { matchSetLimit, sidePoints, sideSets } from '@core/score.js';
import { periodLabel } from '@core/basketball.js';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { basketballAction, newGame, recolorSide, resetMatch, scoreAction } from '@/actions/match';
import { ask } from '@/state/dialogs';
import { TeamName } from './team-name';

function Stepper({
  label,
  value,
  onDown,
  onUp,
  downDisabled,
  upDisabled,
  name,
}: {
  label: string;
  value: ReactNode;
  onDown(): void;
  onUp(): void;
  downDisabled?: boolean;
  upDisabled?: boolean;
  name: string;
}) {
  return (
    <div className="flex h-10 items-center gap-2">
      <span className="flex-1 text-[13px] text-fg-muted">{label}</span>
      <Button
        size="icon"
        className="size-9"
        aria-label={`${name} − 1`}
        disabled={downDisabled}
        onClick={onDown}
      >
        <Minus />
      </Button>
      <output
        className="w-12 text-center text-[20px] font-semibold text-fg tabular"
        aria-label={name}
      >
        {value}
      </output>
      <Button
        size="icon"
        className="size-9"
        aria-label={`${name} + 1`}
        disabled={upDisabled}
        onClick={onUp}
      >
        <Plus />
      </Button>
    </div>
  );
}

const fouls = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homeFouls : score.awayFouls;
const timeouts = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homeTimeouts : score.awayTimeouts;
const bbPoints = (score: BasketballScoreState, side: ScoreSide) =>
  side === 'home' ? score.homePoints : score.awayPoints;

function SideColumn({ side, score }: { side: ScoreSide; score: ScoreState }) {
  const team = score[side];
  return (
    <section aria-label={`Correct ${team.name}`} className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex items-center gap-2">
        <TeamName side={side} score={score} className="flex-1" />
        <input
          type="color"
          key={team.primaryColor}
          defaultValue={team.primaryColor}
          onBlur={(event) => recolorSide(side, event.currentTarget.value)}
          className="h-7 w-9 rounded-[4px] border border-line-strong bg-transparent p-0"
          aria-label={`${team.name} colour`}
        />
      </div>
      {score.sport === 'volleyball' ? (
        <>
          <Stepper
            label="Points"
            name={`${team.name} points`}
            value={sidePoints(score, side)}
            downDisabled={sidePoints(score, side) === 0}
            onDown={() => scoreAction({ type: 'point', side, delta: -1 })}
            onUp={() => scoreAction({ type: 'point', side, delta: 1 })}
          />
          <Stepper
            label="Sets won"
            name={`${team.name} sets`}
            value={sideSets(score, side)}
            downDisabled={sideSets(score, side) === 0}
            upDisabled={sideSets(score, side) >= Math.ceil(matchSetLimit(score) / 2)}
            onDown={() => scoreAction({ type: 'sets-won', side, value: sideSets(score, side) - 1 })}
            onUp={() => scoreAction({ type: 'sets-won', side, value: sideSets(score, side) + 1 })}
          />
        </>
      ) : (
        <>
          <Stepper
            label="Points"
            name={`${team.name} points`}
            value={bbPoints(score, side)}
            downDisabled={bbPoints(score, side) === 0}
            onDown={() => basketballAction({ type: 'points', side, delta: -1 })}
            onUp={() => basketballAction({ type: 'points', side, delta: 1 })}
          />
          <Stepper
            label="Team fouls"
            name={`${team.name} team fouls`}
            value={fouls(score, side)}
            downDisabled={fouls(score, side) === 0}
            onDown={() => basketballAction({ type: 'foul', side, delta: -1 })}
            onUp={() => basketballAction({ type: 'foul', side, delta: 1 })}
          />
          <Stepper
            label="Timeouts left"
            name={`${team.name} timeouts left`}
            value={timeouts(score, side)}
            downDisabled={timeouts(score, side) === 0}
            upDisabled={timeouts(score, side) >= score.timeoutsPerGame}
            onDown={() => basketballAction({ type: 'timeout', side, delta: -1 })}
            onUp={() => basketballAction({ type: 'timeout', side, delta: 1 })}
          />
        </>
      )}
    </section>
  );
}

function GameRow({ score }: { score: ScoreState }) {
  if (score.sport === 'volleyball')
    return (
      <div className="flex flex-col gap-1 border-t border-line pt-3">
        <Stepper
          label="Set number"
          name="Set number"
          value={score.setNumber}
          downDisabled={score.setNumber <= 1}
          upDisabled={score.setNumber >= matchSetLimit(score)}
          onDown={() => scoreAction({ type: 'set-number', value: score.setNumber - 1 })}
          onUp={() => scoreAction({ type: 'set-number', value: score.setNumber + 1 })}
        />
        <div className="flex h-10 items-center gap-2">
          <span className="flex-1 text-[13px] text-fg-muted">Serve</span>
          {(['home', null, 'away'] as const).map((side) => (
            <Button
              key={side ?? 'none'}
              aria-pressed={score.serving === side}
              aria-label={`Serve: ${side ? score[side].name : 'nobody'}`}
              className={cn('h-9', score.serving === side && 'border-accent bg-accent-soft')}
              onClick={() => scoreAction({ type: 'serve', side })}
            >
              {side ? score[side].name : 'Nobody'}
            </Button>
          ))}
        </div>
      </div>
    );
  return (
    <div className="flex flex-col gap-1 border-t border-line pt-3">
      <Stepper
        label="Period"
        name="Period"
        value={periodLabel(score)}
        downDisabled={score.period <= 1}
        onDown={() => basketballAction({ type: 'period', value: score.period - 1 })}
        onUp={() => basketballAction({ type: 'period', value: score.period + 1 })}
      />
    </div>
  );
}

function Choice({
  label,
  options,
}: {
  label: string;
  options: { label: string; active: boolean; onClick(): void }[];
}) {
  return (
    <div className="flex h-10 items-center gap-2">
      <span className="flex-1 text-[13px] text-fg-muted">{label}</span>
      {options.map((option) => (
        <Button
          key={option.label}
          aria-pressed={option.active}
          className={cn('h-9', option.active && 'border-accent bg-accent-soft')}
          onClick={option.onClick}
        >
          {option.label}
        </Button>
      ))}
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

function Settings({ score }: { score: ScoreState }) {
  if (score.sport === 'volleyball')
    return (
      <div className="flex flex-col gap-1 border-t border-line pt-3">
        <Choice
          label="Format"
          options={(['best-of-5', 'best-of-3'] as const).map((value) => ({
            label: value === 'best-of-5' ? 'Best of 5' : 'Best of 3',
            active: score.matchFormat === value,
            onClick: () => scoreAction({ type: 'match-format', value }),
          }))}
        />
      </div>
    );
  return (
    <div className="flex flex-col gap-1 border-t border-line pt-3">
      <Choice
        label="Periods"
        options={([4, 2] as const).map((value) => ({
          label: value === 4 ? 'Quarters' : 'Halves',
          active: score.regulationPeriods === value,
          onClick: () => basketballAction({ type: 'regulation-periods', value }),
        }))}
      />
      <Stepper
        label="Bonus at team fouls"
        name="Bonus fouls"
        value={score.bonusFouls}
        downDisabled={score.bonusFouls <= 1}
        onDown={() => basketballAction({ type: 'bonus-fouls', value: score.bonusFouls - 1 })}
        onUp={() => basketballAction({ type: 'bonus-fouls', value: score.bonusFouls + 1 })}
      />
      <Stepper
        label="Timeouts per game"
        name="Timeouts per game"
        value={score.timeoutsPerGame}
        downDisabled={score.timeoutsPerGame <= 0}
        onDown={() =>
          basketballAction({ type: 'timeouts-per-game', value: score.timeoutsPerGame - 1 })
        }
        onUp={() =>
          basketballAction({ type: 'timeouts-per-game', value: score.timeoutsPerGame + 1 })
        }
      />
    </div>
  );
}

/**
 * Deliberate corrections. The live controls only add; anything else (a point
 * given to the wrong side, a missed set, the wrong period) is fixed here, and
 * every change is still one Undo step.
 */
export function CorrectScoreDialog({
  open,
  onOpenChange,
  score,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  score: ScoreState;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(640px,calc(100%-32px))] gap-3 sm:max-w-none">
        <div>
          <DialogTitle className="text-[16px] font-semibold">Adjust the game</DialogTitle>
          <DialogDescription className="mt-1 text-[12px] text-fg-muted">
            Changes go to the scoreboard immediately. Each one can be undone.
          </DialogDescription>
        </div>
        <div className="flex gap-6">
          <SideColumn side="home" score={score} />
          <SideColumn side="away" score={score} />
        </div>
        <GameRow score={score} />
        <Settings score={score} />
        <div className="flex justify-between">
          <Button
            variant="ghost"
            className="text-danger hover:text-danger"
            onClick={() => {
              onOpenChange(false);
              void (score.sport === 'volleyball' ? resetMatch() : resetGame());
            }}
          >
            Reset score…
          </Button>
          <Button
            variant="ghost"
            className="mr-auto"
            onClick={() => {
              onOpenChange(false);
              void newGame();
            }}
          >
            New game…
          </Button>
          <Button size="lg" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
