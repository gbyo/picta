import { ChevronLeft, ChevronRight, Square } from 'lucide-react';
import type { Cue } from '@core/domain.js';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Hint } from '@/components/picta/hint';
import { cn } from '@/lib/utils';
import { usePicta, usePictaShallow } from '@/state/store';
import { endCue, nextCue, previousCue } from '@/actions/cues';
import { setLineupAutoAdvance } from '@/actions/lineup';
import { formatElapsed, useNow } from '@/use-now';

function kindOf(cue: Cue | null): string {
  if (!cue) return '';
  if (cue.type === 'video') {
    if (cue.role) return 'Video';
    return 'Intro video';
  }
  if (cue.type === 'player-card') return 'Player card';
  return '';
}

function Elapsed({ since }: { since: number }) {
  const now = useNow(500);
  return <span className="tabular">{formatElapsed(Math.max(0, now - since))}</span>;
}

/**
 * The starting lineup on air: a focused view of where the introduction is,
 * who came before and who is next, and the three controls that matter.
 */
export function LineupRunner() {
  const { state, since, titles, autoAdvance } = usePictaShallow((s) => ({
    state: s.output.cue.state,
    since: s.output.cue.since,
    titles: s.lineupTitles,
    autoAdvance: s.lineupAutoAdvance,
  }));
  const active = usePicta((s) => s.output.cue.state.active);
  const index = Math.max(0, state.index);
  const total = titles.length || state.total;
  const current = titles[index] ?? '';
  const previous = index > 0 ? titles[index - 1] : null;
  const next = index + 1 < total ? titles[index + 1] : null;

  return (
    <section
      aria-label="Starting lineup runner"
      className="mx-auto flex h-full w-full max-w-[1040px] flex-col px-6 py-5"
    >
      <header className="flex items-baseline justify-between">
        <h2 className="text-[13px] font-semibold tracking-[0.08em] text-cue">STARTING LINEUP</h2>
        <span className="text-[13px] font-semibold text-fg-muted tabular">
          {active ? `${index + 1} OF ${total}` : 'FINISHED'}
        </span>
      </header>

      <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
        <p className="text-[13px] text-fg-muted">
          {kindOf(state.current)}
          {active && (
            <>
              {' · '}
              <Elapsed since={since} />
            </>
          )}
        </p>
        <p
          aria-live="polite"
          className="max-w-full truncate text-[clamp(32px,6vh,56px)] leading-tight font-semibold tracking-[-0.01em] text-fg"
        >
          {current}
        </p>
      </div>

      <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-6 pb-4">
        <div className="min-w-0">
          <p className="text-[12px] text-fg-faint">Previous</p>
          <p className="truncate text-[14px] text-fg-muted">{previous ?? '—'}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="xl"
            className="h-12 px-5"
            disabled={!active || index === 0}
            onClick={previousCue}
            aria-label="Previous in lineup"
          >
            <ChevronLeft />
            Previous
          </Button>
          <Hint label="End the lineup and return to the rotation" keys={['Esc']}>
            <Button
              variant="cue"
              size="xl"
              className="h-12 px-6"
              disabled={!active}
              onClick={endCue}
            >
              <Square className="size-3.5 fill-current" />
              End
            </Button>
          </Hint>
          <Button
            size="xl"
            className="h-12 px-5"
            disabled={!active}
            onClick={nextCue}
            aria-label="Next in lineup"
          >
            {next ? 'Next' : 'Finish'}
            <ChevronRight />
          </Button>
        </div>
        <div className="min-w-0 text-right">
          <p className="text-[12px] text-fg-faint">Next</p>
          <p className="truncate text-[14px] text-fg">{next ?? 'Back to the rotation'}</p>
        </div>
      </div>

      <footer className="flex items-center gap-4 border-t border-line pt-3">
        <ol aria-label="Lineup steps" className="flex min-w-0 flex-1 gap-1 overflow-hidden">
          {titles.map((title, position) => (
            <li
              key={`${position}-${title}`}
              aria-current={position === index && active ? 'step' : undefined}
              className={cn(
                'min-w-0 flex-1 truncate border-t-2 pt-1.5 text-[12px]',
                position === index && active
                  ? 'border-cue text-fg'
                  : position < index
                    ? 'border-fg-faint/40 text-fg-faint'
                    : 'border-line-strong text-fg-muted',
              )}
              title={title}
            >
              {title}
            </li>
          ))}
        </ol>
        <label className="flex shrink-0 items-center gap-2 text-[13px] text-fg-muted">
          Auto-advance
          <Switch
            checked={autoAdvance}
            onCheckedChange={(value) => setLineupAutoAdvance(value === true)}
            aria-label="Auto-advance"
          />
        </label>
      </footer>
    </section>
  );
}
