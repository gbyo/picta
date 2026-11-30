import { usePicta } from '@/state/store';
import { useScore } from '@/hooks';
import { scoreInUse } from '@/state/derive';
import { VolleyballScoreboard } from './volleyball-scoreboard';
import { BasketballScoreboard } from './basketball-scoreboard';
import { StatsTable } from './stats-table';
import { ProductionPanel } from './production-panel';

/**
 * The live Game workspace: the score across the top, player statistics and
 * production cues side by side underneath. Designed to fit 1280x720 without
 * scrolling; nothing here is setup.
 */
export function GameWorkspace() {
  const showScore = usePicta((state) => scoreInUse(state.doc.show.data));
  const score = useScore();
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3">
      {showScore &&
        (score.sport === 'basketball' ? (
          <BasketballScoreboard score={score} />
        ) : (
          <VolleyballScoreboard score={score} />
        ))}
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="min-w-0 flex-1">
          <StatsTable />
        </div>
        <div className="w-[clamp(280px,26vw,380px)] shrink-0 border-l border-line pl-4">
          <ProductionPanel />
        </div>
      </div>
    </div>
  );
}
