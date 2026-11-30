import { useState } from 'react';
import { ArrowLeftRight, Ellipsis, Flag, Pencil, Plus, RotateCcw, Undo2 } from 'lucide-react';
import type { ScoreSide, VolleyballScoreState } from '@core/domain.js';
import {
  isMatchPoint,
  matchSetLimit,
  matchWinner,
  previewEndSet,
  setPointSide,
  setPointTarget,
  sidePoints,
  sideSets,
  undoDescription,
} from '@core/score.js';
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
import { Hint, Keys } from '@/components/picta/hint';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import { endSet, rally, resetMatch, scoreAction, undoScoreAction } from '@/actions/match';
import { CorrectScoreDialog } from './correct-score';
import { TeamName } from './team-name';
import { ScoreFigure } from './score-figure';

function SetDots({ won, needed, color }: { won: number; needed: number; color: string }) {
  return (
    <span className="flex items-center gap-1" aria-hidden>
      {Array.from({ length: Math.max(needed, won) }, (_, index) => (
        <span
          key={index}
          className={cn(
            'size-2.5 rounded-full border',
            index < won ? 'border-transparent' : 'border-line-strong',
          )}
          style={index < won ? { background: color } : undefined}
        />
      ))}
    </span>
  );
}

function Side({
  side,
  score,
  final,
  shortcut,
}: {
  side: ScoreSide;
  score: VolleyballScoreState;
  final: boolean;
  shortcut: string;
}) {
  const team = score[side];
  const serving = score.serving === side;
  const sets = sideSets(score, side);
  const needed = Math.ceil(matchSetLimit(score) / 2);
  return (
    <section
      aria-label={`${team.name} (${side === 'home' ? 'left' : 'right'})`}
      className="flex min-w-0 flex-1 flex-col gap-2 px-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-2">
        <TeamName side={side} score={score} className="min-w-0 flex-1" />
        <Hint label={serving ? `${team.name} is serving` : `Give ${team.name} the serve`}>
          <button
            type="button"
            aria-pressed={serving}
            aria-label={`${team.name} serving`}
            disabled={final}
            onClick={() => scoreAction({ type: 'serve', side: serving ? null : side })}
            className={cn(
              'flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40',
              serving
                ? 'bg-fg text-canvas'
                : 'text-fg-faint hover:bg-raised-hover hover:text-fg-muted',
            )}
          >
            <span
              className={cn('size-2 rounded-full', serving ? 'bg-canvas' : 'border border-current')}
              aria-hidden
            />
            {serving ? 'SERVING' : 'Serve'}
          </button>
        </Hint>
      </div>
      <div className="flex items-center justify-between gap-3">
        <ScoreFigure label={`${team.name} points`} value={sidePoints(score, side)} />
        <span className="flex items-center gap-2" aria-label={`${team.name} sets won: ${sets}`}>
          <span className="text-[12px] text-fg-faint">Sets</span>
          <SetDots won={sets} needed={needed} color={team.primaryColor} />
        </span>
      </div>
      <Button
        className="h-14 w-full justify-between border-line-strong bg-raised-hover px-4 text-[16px] font-semibold active:bg-accent-soft tall:h-16"
        disabled={final}
        onClick={() => rally(side)}
        aria-label={`Point ${team.name}`}
      >
        <span className="flex items-center gap-2">
          <Plus className="size-5" />
          POINT
        </span>
        <Keys keys={[shortcut]} />
      </Button>
    </section>
  );
}

function MatchMenu({ score }: { score: VolleyballScoreState }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label="Match options" />}
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>Format</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={score.matchFormat}
          onValueChange={(value) =>
            scoreAction({
              type: 'match-format',
              value: value === 'best-of-3' ? 'best-of-3' : 'best-of-5',
            })
          }
        >
          <DropdownMenuRadioItem value="best-of-5">
            Best of 5 · first to 3 sets
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="best-of-3">
            Best of 3 · first to 2 sets
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => void resetMatch()}>
          <RotateCcw />
          Reset Score for a New Match…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The volleyball scoreboard controls: one large Point per team, the serve
 * follows the rally, Undo names what it reverses, and End Set says what it
 * is about to do. Corrections live behind Correct, not on tiny minus buttons.
 */
export function VolleyballScoreboard({ score }: { score: VolleyballScoreState }) {
  const history = usePicta((state) => state.scoreHistory);
  const [correcting, setCorrecting] = useState(false);
  const undoLabel = history.present === score ? undoDescription(history) : null;
  const winner = matchWinner(score);
  const preview = previewEndSet(score);
  const setPoint = setPointSide(score);
  const final = winner !== null;

  let status: React.ReactNode = `to ${setPointTarget(score)} · win by 2`;
  if (final)
    status = (
      <span className="font-semibold text-ok">
        Final · {score[winner].name} {sideSets(score, winner)}–
        {sideSets(score, winner === 'home' ? 'away' : 'home')}
      </span>
    );
  else if (setPoint)
    status = (
      <span className="font-semibold text-warn">
        {isMatchPoint(score) ? 'Match point' : 'Set point'} · {score[setPoint].name}
      </span>
    );

  return (
    <section
      aria-label="Match"
      className="flex shrink-0 items-stretch rounded-lg border border-line bg-surface"
    >
      <Side side="home" score={score} final={final} shortcut="Q" />
      <div className="relative flex w-56 shrink-0 flex-col items-stretch gap-1.5 border-x border-line px-3 py-3">
        <div className="absolute top-1.5 right-1.5">
          <MatchMenu score={score} />
        </div>
        <div className="flex items-start">
          <div className="min-w-0 flex-1 text-center">
            <p className="text-[20px] font-semibold text-fg">
              {final ? 'Match' : `Set ${score.setNumber}`}
            </p>
            <p className="truncate text-[12px] text-fg-muted">{status}</p>
          </div>
        </div>
        <Hint label={undoLabel ? `Undo: ${undoLabel}` : 'Nothing to undo'} keys={['Z']}>
          <Button
            size="lg"
            className="h-10 w-full justify-start"
            disabled={!undoLabel}
            onClick={undoScoreAction}
          >
            <Undo2 />
            <span className="truncate">{undoLabel ? `Undo ${undoLabel}` : 'Undo'}</span>
          </Button>
        </Hint>
        <div className="grid grid-cols-2 gap-1">
          <Hint label="Swap the teams' sides on the scoreboard">
            <Button onClick={() => scoreAction({ type: 'swap-sides' })}>
              <ArrowLeftRight />
              Swap
            </Button>
          </Hint>
          <Button onClick={() => setCorrecting(true)}>
            <Pencil />
            Correct
          </Button>
        </div>
        <div className="mt-auto">
          {final ? (
            <Button size="lg" className="h-10 w-full" onClick={() => void resetMatch()}>
              <RotateCcw />
              New Match…
            </Button>
          ) : preview.kind === 'ready' ? (
            <Hint
              label={
                preview.regulation
                  ? 'End the set now. Undo reverses it.'
                  : 'Not a standard finish. You will be asked to confirm.'
              }
            >
              <Button
                variant={preview.regulation ? 'primary' : 'default'}
                size="lg"
                className="h-10 w-full"
                onClick={() => void endSet()}
                aria-label={`End set ${score.setNumber}`}
              >
                <Flag />
                <span className="truncate">
                  End Set {score.setNumber}
                  {preview.regulation
                    ? ` · ${preview.winnerPoints}–${preview.loserPoints}${preview.endsMatch ? ' · Final' : ''}`
                    : '…'}
                </span>
              </Button>
            </Hint>
          ) : (
            <Button
              size="lg"
              className="h-10 w-full"
              disabled
              aria-label={`End set ${score.setNumber}`}
            >
              <Flag />
              End Set · tied
            </Button>
          )}
        </div>
      </div>
      <Side side="away" score={score} final={final} shortcut="P" />
      <CorrectScoreDialog open={correcting} onOpenChange={setCorrecting} score={score} />
    </section>
  );
}
