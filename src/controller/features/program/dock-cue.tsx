import { ChevronLeft, ChevronRight, Square } from 'lucide-react';
import type { Cue } from '@core/domain.js';
import { basename } from '@core/paths.js';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/picta/hint';
import { usePicta, usePictaShallow } from '@/state/store';
import { endCue, nextCue, playerLabel, previousCue } from '@/actions/cues';
import { formatElapsed, useNow } from '@/use-now';

export function cueTitle(cue: Cue, style: 'posix' | 'win32' = 'posix'): string {
  switch (cue.type) {
    case 'player-card':
      return playerLabel(cue);
    case 'video':
    case 'image':
      return cue.label ?? basename(cue.path, style).replace(/\.[^.]+$/, '');
    case 'group':
      return cue.groupName;
  }
}

export function cueKind(cue: Cue): string {
  switch (cue.type) {
    case 'player-card':
      return 'Player card';
    case 'video':
      return cue.playerId ? 'Intro video' : 'Video';
    case 'image':
      return 'Image';
    case 'group':
      return 'Group';
  }
}

function CueClock({ since, holdMs }: { since: number; holdMs: number | null }) {
  const now = useNow(250);
  const elapsed = Math.max(0, now - since);
  return (
    <span className="flex items-center gap-2">
      <span className="tabular">{formatElapsed(elapsed)}</span>
      {holdMs !== null && (
        <span className="h-[3px] w-16 overflow-hidden rounded-full bg-cue/20">
          <span
            className="block h-full rounded-full bg-cue"
            style={{ width: `${Math.min(1, elapsed / Math.max(250, holdMs)) * 100}%` }}
          />
        </span>
      )}
    </span>
  );
}

/**
 * While a cue covers the program the dock says so, in cue violet, and the
 * rotation's NOW/NEXT step aside so stale sponsor names never look live.
 */
export function DockCue() {
  const { state, context, since } = usePictaShallow((s) => ({
    state: s.output.cue.state,
    context: s.output.cue.context,
    since: s.output.cue.since,
  }));
  const style = usePicta((s) => s.pathStyle);
  const heldItem = usePicta((s) => {
    const items = s.doc.show.data.media.data?.items ?? [];
    return items.find((item) => item.id === s.output.media.itemId) ?? null;
  });
  const cue = state.current;
  if (!cue) return null;
  const ordered = context?.kind === 'ordered-group';
  const holdMs = cue.type === 'player-card' || cue.type === 'image' ? cue.holdMs : null;
  const target = cue.target === 'full-board' ? 'Full screen' : 'Media panel';
  const next = state.index + 1 < state.total;

  return (
    <section
      aria-label="Cue on air"
      aria-live="polite"
      className="flex min-w-0 flex-1 items-center gap-4 rounded-[5px] border border-cue/50 bg-cue-soft px-3"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.08em] text-cue">
          <span className="size-1.5 rounded-full bg-cue" aria-hidden />
          CUE
          {ordered ? ` · ${context.label.toUpperCase()} ${state.index + 1} OF ${state.total}` : ''}
        </span>
        <span className="truncate text-[16px] font-semibold text-fg">{cueTitle(cue, style)}</span>
        <span className="flex min-w-0 items-center gap-2 text-[11px] text-fg-muted">
          <span className="truncate">
            {cueKind(cue)} · {target}
          </span>
          <CueClock since={since} holdMs={holdMs} />
          {heldItem && (
            <span className="truncate text-fg-faint">
              · Rotation held at {basename(heldItem.path, style).replace(/\.[^.]+$/, '')}
            </span>
          )}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {ordered && (
          <Button
            size="lg"
            className="h-10"
            aria-label="Previous in lineup"
            disabled={state.index <= 0}
            onClick={previousCue}
          >
            <ChevronLeft />
            Previous
          </Button>
        )}
        <Hint label="End the cue and return to the rotation. Output stays live." keys={['Esc']}>
          <Button variant="cue" size="lg" className="h-10 px-4" onClick={endCue}>
            <Square className="size-3 fill-current" />
            {ordered ? 'End Lineup' : 'End Cue'}
          </Button>
        </Hint>
        {ordered && (
          <Button size="lg" className="h-10" aria-label="Next in lineup" onClick={nextCue}>
            {next ? 'Next' : 'Finish'}
            <ChevronRight />
          </Button>
        )}
      </div>
    </section>
  );
}
