import { usePicta } from '@/state/store';
import { useScore } from '@/hooks';
import { scoreInUse } from '@/state/derive';
import { VolleyballScoreboard } from './volleyball-scoreboard';
import { BasketballScoreboard } from './basketball-scoreboard';
import { StatsTable } from './stats-table';
import { ProductionPanel } from './production-panel';
import { LineupRunner } from './lineup-runner';

/**
 * The live Game workspace. The workspace itself is the surface: the score
 * across the top, then player statistics and production, separated by
 * alignment and single hairlines rather than cards.
 */
export function GameWorkspace() {
  const showScore = usePicta((state) => scoreInUse(state.doc.show.data));
  const score = useScore();
  const lineup = usePicta((state) => state.lineupRunning);
  if (lineup) return <LineupRunner />;
  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[1360px] flex-col px-4">
      {showScore &&
        (score.sport === 'basketball' ? (
          <BasketballScoreboard score={score} />
        ) : (
          <VolleyballScoreboard score={score} />
        ))}
      <div className="mt-2 flex min-h-0 flex-1 gap-6 border-t border-line pt-1 pb-2">
        <div className="min-w-0 flex-1">
          <StatsTable />
        </div>
        <div className="w-[clamp(240px,22vw,320px)] shrink-0 pt-1">
          <ProductionPanel />
        </div>
      </div>
    </div>
  );
}
