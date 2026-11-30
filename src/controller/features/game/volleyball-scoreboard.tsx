import { useState } from 'react';
import { Minus, Plus, Undo2 } from 'lucide-react';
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
import { Hint } from '@/components/picta/hint';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import { endSet, rally, resetMatch, scoreAction, undoScoreAction } from '@/actions/match';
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

function SetDots({ won, needed }: { won: number; needed: number }) {
  return (
    <span className="flex items-center gap-1" aria-hidden>
      {Array.from({ length: Math.max(needed, won) }, (_, index) => (
        <span
          key={index}
          className={cn('size-2 rounded-full', index < won ? 'bg-fg' : 'bg-line-strong')}
        />
      ))}
    </span>
  );
}

function Team({
  side,
  score,
  final,
}: {
  side: ScoreSide;
  score: VolleyballScoreState;
  final: boolean;
}) {
  const team = score[side];
  const serving = score.serving === side;
  const sets = sideSets(score, side);
  return (
    <section
      aria-label={`${team.name} (${side === 'home' ? 'left' : 'right'})`}
      className="flex min-w-0 flex-col items-center"
    >
      <TeamName side={side} score={score} />
      <ScoreFigure label={`${team.name} points`} value={sidePoints(score, side)} />
      <div className="mt-1 flex h-7 items-center gap-4 text-[13px]">
        <button
          type="button"
          aria-pressed={serving}
          aria-label={`${team.name} serving`}
          disabled={final}
          title={serving ? `${team.name} is serving` : `Give ${team.name} the serve`}
          onClick={() => scoreAction({ type: 'serve', side: serving ? null : side })}
          className={cn(
            'flex h-7 items-center gap-1.5 rounded-md px-1.5 outline-none hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40',
            serving ? 'font-semibold text-fg' : 'text-fg-faint',
          )}
        >
          <span
            className={cn('size-2 rounded-full', serving ? 'bg-fg' : 'border border-current')}
            aria-hidden
          />
          {serving ? 'Serving' : 'Serve'}
        </button>
        <span
          className="flex items-center gap-2 text-fg-faint"
          aria-label={`${team.name} sets won: ${sets}`}
        >
          Sets
          <SetDots won={sets} needed={Math.ceil(matchSetLimit(score) / 2)} />
        </span>
      </div>
    </section>
  );
}

function PointButton({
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
  const correcting = usePicta((state) => state.correcting);
  const name = score[side].name;
  if (correcting)
    return (
      <Button
        className={cn('w-full', correctingButton)}
        disabled={sidePoints(score, side) === 0}
        onClick={() => scoreAction({ type: 'point', side, delta: -1 })}
        aria-label={`Remove a point from ${name}`}
      >
        <Minus className="size-5" />
        Point
      </Button>
    );
  return (
    <Button
      className={cn('w-full', scoringButton)}
      disabled={final}
      onClick={() => rally(side)}
      aria-label={`Point ${name}`}
    >
      <Plus className="size-5" />
      Point
      <span className="absolute right-4 text-[12px] font-medium text-fg-faint">{shortcut}</span>
    </Button>
  );
}

/**
 * Volleyball: the score dominates, one large Point per team (Q/P), and the
 * secondary actions sit in one quiet line. The serve follows the rally.
 */
export function VolleyballScoreboard({ score }: { score: VolleyballScoreState }) {
  const history = usePicta((state) => state.scoreHistory);
  const [adjusting, setAdjusting] = useState(false);
  const undoLabel = history.present === score ? undoDescription(history) : null;
  const winner = matchWinner(score);
  const preview = previewEndSet(score);
  const setPoint = setPointSide(score);
  const final = winner !== null;
  const ready = preview.kind === 'ready';

  let status: React.ReactNode = `to ${setPointTarget(score)}`;
  if (final)
    status = (
      <span className="text-ok">
        Final · {score[winner].name} {sideSets(score, winner)}–
        {sideSets(score, winner === 'home' ? 'away' : 'home')}
      </span>
    );
  else if (setPoint)
    status = (
      <span className="text-warn">
        {isMatchPoint(score) ? 'Match point' : 'Set point'} · {score[setPoint].name}
      </span>
    );

  return (
    <section aria-label="Match" className="flex shrink-0 flex-col gap-3 pt-1">
      <ScoreRow
        left={<Team side="home" score={score} final={final} />}
        center={
          <>
            <p className="text-[24px] font-semibold tracking-[0.04em] text-fg">
              {final ? 'FINAL' : `SET ${score.setNumber}`}
            </p>
            <p className="max-w-full truncate text-[13px] text-fg-muted">{status}</p>
          </>
        }
        right={<Team side="away" score={score} final={final} />}
      />
      <ScoreRow
        left={<PointButton side="home" score={score} final={final} shortcut="Q" />}
        right={<PointButton side="away" score={score} final={final} shortcut="P" />}
      />
      <GameToolbar onAdjust={() => setAdjusting(true)}>
        <Hint label={undoLabel ? `Undo ${undoLabel}` : 'Nothing to undo'} keys={['Z']}>
          <Button
            variant="ghost"
            className={toolButton}
            disabled={!undoLabel}
            onClick={undoScoreAction}
            aria-label={undoLabel ? `Undo ${undoLabel}` : 'Undo'}
          >
            <Undo2 />
            Undo
            {undoLabel && <span className="max-w-48 truncate text-fg-faint">{undoLabel}</span>}
          </Button>
        </Hint>
        <Button
          variant="ghost"
          className={toolButton}
          onClick={() => scoreAction({ type: 'swap-sides' })}
        >
          Swap sides
        </Button>
        <CorrectButton />
        {final ? (
          <Button variant="ghost" className={toolButton} onClick={() => void resetMatch()}>
            New match…
          </Button>
        ) : (
          <Hint
            label={
              ready
                ? preview.regulation
                  ? 'Record the set now. Undo reverses it.'
                  : 'Not a standard finish. You will be asked to confirm.'
                : 'The set is tied'
            }
          >
            <Button
              variant="ghost"
              className={cn(
                toolButton,
                ready && preview.regulation && 'text-accent hover:text-accent',
              )}
              disabled={!ready}
              onClick={() => void endSet()}
              aria-label={`End set ${score.setNumber}`}
            >
              End set
              {ready && preview.regulation && (
                <span className="tabular">
                  {preview.winnerPoints}–{preview.loserPoints}
                  {preview.endsMatch ? ' · final' : ''}
                </span>
              )}
            </Button>
          </Hint>
        )}
      </GameToolbar>
      <CorrectScoreDialog open={adjusting} onOpenChange={setAdjusting} score={score} />
    </section>
  );
}
