import { usePicta } from '@/state/store';
import { cn } from '@/lib/utils';
import { ScreenRender } from '@/components/picta/screen-render';
import { useDisplayAspect, useProgramMediaItem, useProgramScreen, useScreenContent } from '@/hooks';
import { DockLayouts } from './dock-layouts';
import { DockMedia } from './dock-media';
import { DockCue } from './dock-cue';

/**
 * The small picture of the audience display. Live, it carries a thin red
 * tally; off air it is labelled PREVIEW because nothing is on air yet.
 */
function DockMonitor() {
  const phase = usePicta((state) => state.output.phase);
  const screen = useProgramScreen();
  const aspect = useDisplayAspect();
  const mediaItem = useProgramMediaItem();
  const content = useScreenContent(screen, mediaItem);
  const cue = usePicta((state) =>
    state.output.phase === 'live' ? state.output.cue.state.current : null,
  );
  const live = phase === 'live';
  return (
    <section
      aria-label={live ? 'Program' : 'Preview'}
      className="relative h-full shrink-0"
      style={{ aspectRatio: String(aspect) }}
    >
      <div
        className={cn(
          'relative h-full overflow-hidden rounded-[4px] ring-1',
          live ? 'ring-2 ring-live' : phase === 'preparing' ? 'ring-warn' : 'ring-line-strong',
        )}
      >
        <ScreenRender
          screen={screen}
          aspect={aspect}
          {...content}
          cue={cue}
          cuePanelId={screen.cueTargetPanelId}
          className="h-full w-full"
        />
      </div>
      <span
        className={cn(
          'absolute top-1 left-1 rounded-[3px] px-1 py-px text-[11px] leading-[14px] font-semibold tracking-[0.08em]',
          live ? 'bg-live text-live-fg' : 'bg-black/75 text-white/80',
        )}
      >
        {live ? 'PROGRAM' : 'PREVIEW'}
      </span>
    </section>
  );
}

/**
 * The Program Dock sits under the top bar in every workspace and answers, at
 * a glance: what the audience sees, which Layout is up, what is playing now,
 * what plays next, and whether a cue is covering the rotation.
 */
export function ProgramDock() {
  const cueActive = usePicta(
    (state) => state.output.phase === 'live' && state.output.cue.state.active,
  );
  return (
    <section
      aria-label="Program dock"
      className="flex h-[104px] shrink-0 items-stretch gap-4 border-b border-line bg-surface px-3 py-2 tall:h-[132px]"
    >
      <DockMonitor />
      <DockLayouts />
      <div className="w-px shrink-0 bg-line" aria-hidden />
      {cueActive ? <DockCue /> : <DockMedia />}
    </section>
  );
}
