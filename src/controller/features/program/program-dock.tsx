import { useMemo } from 'react';
import { ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, Zap } from 'lucide-react';
import type { Cue, MediaItem } from '@core/domain.js';
import { basename, type PathStyle } from '@core/paths.js';
import { mediaDurationSeconds } from '@core/media.js';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Hint } from '@/components/picta/hint';
import { ScreenRender } from '@/components/picta/screen-render';
import { cn } from '@/lib/utils';
import { usePicta, usePictaShallow } from '@/state/store';
import { media2Panel, mediaPanel } from '@/state/derive';
import {
  useDisplayAspect,
  useMediaSet,
  useMediaSet2,
  useProgramMedia2Item,
  useProgramMediaItem,
  useProgramScreen,
  useScreenContent,
} from '@/hooks';
import {
  jumpToMedia,
  jumpToMedia2,
  nextMedia,
  nextMedia2,
  previousMedia,
  previousMedia2,
  selectScreen,
} from '@/actions/output';
import { editScreen } from '@/actions/screens';
import { showMediaNow } from '@/actions/media';
import { endCue, nextCue, playerLabel, previousCue } from '@/actions/cues';
import { formatElapsed, useNow } from '@/use-now';

/** "riverside-dental.jpg" reads as "Riverside Dental" in the dock. */
export function mediaTitle(path: string, style: PathStyle = 'posix'): string {
  const stem = basename(path, style).replace(/\.[^.]+$/, '');
  if (/\s/.test(stem) || !/[-_]/.test(stem)) return stem;
  return stem
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function cueTitle(cue: Cue, style: PathStyle = 'posix'): string {
  switch (cue.type) {
    case 'player-card':
      return playerLabel(cue);
    case 'video':
      if (cue.role) return cue.role === 'opener' ? 'Lineup opener' : 'Lineup closer';
      if (cue.fallback) return playerLabel(cue.fallback);
      return cue.label ?? mediaTitle(cue.path, style);
    case 'image':
      return cue.label ?? mediaTitle(cue.path, style);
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

function Monitor() {
  const phase = usePicta((state) => state.output.phase);
  const screen = useProgramScreen();
  const aspect = useDisplayAspect();
  const mediaItem = useProgramMediaItem();
  const media2Item = useProgramMedia2Item();
  const content = useScreenContent(screen, mediaItem, media2Item);
  const cue = usePicta((state) =>
    state.output.phase === 'live' ? state.output.cue.state.current : null,
  );
  const live = phase === 'live';
  return (
    <section aria-label={live ? 'Program' : 'Preview'} className="flex h-full items-center gap-2">
      <span
        className={cn(
          'shrink-0 text-[11px] font-semibold tracking-[0.08em]',
          live ? 'text-live' : 'text-fg-faint',
        )}
      >
        {live ? 'PROGRAM' : 'PREVIEW'}
      </span>
      <div
        className={cn(
          'h-full overflow-hidden rounded-[3px]',
          live ? 'ring-2 ring-live' : 'ring-1 ring-line-strong',
        )}
        style={{ aspectRatio: String(aspect) }}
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
    </section>
  );
}

/** The live Layout's name; opening it lists every Layout. Number keys switch directly. */
function LayoutMenu() {
  const { screens, liveId, armedId, phase } = usePictaShallow((state) => ({
    screens: state.doc.show.data.screens,
    liveId: state.output.liveScreenId,
    armedId: state.armedScreenId,
    phase: state.output.phase,
  }));
  const live = phase === 'live';
  const locked = phase === 'preparing' || phase === 'stopping';
  const currentId = live ? liveId : armedId;
  const current = screens.find((screen) => screen.id === currentId);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={locked}
        aria-label={`Layout: ${current?.name ?? 'none'}${live ? ', on air' : ''}`}
        className="flex h-8 max-w-56 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-fg outline-none hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-accent aria-expanded:bg-raised-hover"
      >
        <span className="truncate">{current?.name ?? 'No Layout'}</span>
        <ChevronDown className="size-3.5 shrink-0 text-fg-faint" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60" aria-label="Layouts">
        {screens.map((screen, index) => (
          <DropdownMenuItem
            key={screen.id}
            aria-checked={screen.id === currentId}
            onClick={() => selectScreen(screen.id)}
          >
            <span className="flex w-4 justify-center">
              {screen.id === currentId && (
                <Check className={cn('size-3.5', live ? 'text-live' : 'text-accent')} />
              )}
            </span>
            {screen.name}
            {index < 9 && <DropdownMenuShortcut>{index + 1}</DropdownMenuShortcut>}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => editScreen(currentId)}>Edit Layouts…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Remaining({ since, durationMs }: { since: number; durationMs: number }) {
  const now = useNow(250);
  const progress = Math.min(1, Math.max(0, (now - since) / durationMs));
  return (
    <span className="absolute inset-x-2 bottom-0.5 h-px bg-line" aria-hidden>
      <span className="block h-full bg-fg-muted" style={{ width: `${progress * 100}%` }} />
    </span>
  );
}

/** Current → next, and the full rotation behind a click for Go to and Show now. */
function MediaStatus() {
  const set = useMediaSet();
  const style = usePicta((state) => state.pathStyle);
  const { itemId, since, skipped, phase } = usePictaShallow((state) => ({
    itemId: state.output.media.itemId,
    since: state.output.media.since,
    skipped: state.output.skippedItemIds,
    phase: state.output.phase,
  }));
  const live = phase === 'live';
  const screen = useProgramScreen();
  const hasMediaPanel = Boolean(mediaPanel(screen));
  const skippedSet = useMemo(() => new Set(skipped), [skipped]);
  const playable = useMemo(
    () => set.items.filter((item) => !item.missing && !skippedSet.has(item.id)),
    [set.items, skippedSet],
  );
  const current = live
    ? (set.items.find((item) => item.id === itemId) ?? null)
    : (playable[0] ?? null);
  const index = current ? playable.findIndex((item) => item.id === current.id) : -1;
  const next =
    playable.length > 1 && index >= 0 ? (playable[(index + 1) % playable.length] ?? null) : null;
  const canStep = live && hasMediaPanel && playable.length > 0;
  const title = (item: MediaItem) => mediaTitle(item.path, style);

  return (
    <section aria-label="Media transport" className="flex min-w-0 flex-1 items-center gap-1">
      <Popover>
        <PopoverTrigger
          disabled={set.items.length === 0}
          aria-label="Rundown"
          className="relative flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-[13px] outline-none hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-accent aria-expanded:bg-raised-hover"
        >
          {set.items.length === 0 ? (
            <span className="text-fg-faint">No media</span>
          ) : !hasMediaPanel ? (
            <span className="truncate text-fg-muted">Media held · {screen.name} has no media</span>
          ) : (
            <>
              {live && <span className="size-1.5 shrink-0 rounded-full bg-live" aria-hidden />}
              <span className="truncate font-medium text-fg" data-slot="current">
                {current ? title(current) : '—'}
              </span>
              {next && (
                <>
                  <ArrowRight className="size-3.5 shrink-0 text-fg-faint" aria-label="then" />
                  <span className="truncate text-fg-muted" data-slot="next">
                    {title(next)}
                  </span>
                </>
              )}
              {live && current?.type === 'image' && since > 0 && (
                <Remaining since={since} durationMs={mediaDurationSeconds(current, set) * 1000} />
              )}
            </>
          )}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 gap-0 p-1">
          <ScrollArea className="max-h-80">
            <ol aria-label="Rundown" className="flex flex-col">
              {set.items.map((item, position) => {
                const isCurrent = live && item.id === itemId;
                const unavailable = item.missing || skippedSet.has(item.id);
                return (
                  <li
                    key={item.id}
                    className={cn(
                      'group flex h-8 items-center gap-2 rounded-[4px] pr-1 pl-2 text-[13px]',
                      isCurrent ? 'text-fg' : 'text-fg-muted',
                    )}
                  >
                    <span className="w-4 shrink-0 text-right text-[11px] text-fg-faint tabular">
                      {position + 1}
                    </span>
                    <span
                      className={cn('size-1.5 shrink-0 rounded-full', isCurrent && 'bg-live')}
                      aria-hidden
                    />
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate',
                        unavailable && 'text-fg-faint line-through',
                      )}
                    >
                      {title(item)}
                    </span>
                    {unavailable ? (
                      <span className="text-[12px] text-danger">
                        {item.missing ? 'Missing' : "Can't play"}
                      </span>
                    ) : live ? (
                      <span className="flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={!hasMediaPanel || isCurrent}
                          onClick={() => jumpToMedia(item.id)}
                          aria-label={`Go to ${title(item)}`}
                        >
                          Go to
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void showMediaNow(item)}
                          aria-label={`Show ${title(item)} now`}
                        >
                          <Zap />
                          Show now
                        </Button>
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </ScrollArea>
        </PopoverContent>
      </Popover>
      <Hint label="Previous media" keys={['←']}>
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label="Previous media"
          disabled={!canStep}
          onClick={previousMedia}
        >
          <ChevronLeft />
        </Button>
      </Hint>
      <Hint label="Next media" keys={['→']}>
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label="Next media"
          disabled={!canStep}
          onClick={nextMedia}
        >
          <ChevronRight />
        </Button>
      </Hint>
    </section>
  );
}

/**
 * What Media 2 is playing, with its own Previous and Next, when the program
 * Layout has a Media 2 panel. Keyboard shortcuts stay on Media 1.
 */
function Media2Status() {
  const set = useMediaSet2();
  const style = usePicta((state) => state.pathStyle);
  const { itemId, since, skipped, phase } = usePictaShallow((state) => ({
    itemId: state.output.media2.itemId,
    since: state.output.media2.since,
    skipped: state.output.skippedMedia2ItemIds,
    phase: state.output.phase,
  }));
  const live = phase === 'live';
  const skippedSet = useMemo(() => new Set(skipped), [skipped]);
  const playable = useMemo(
    () => set.items.filter((item) => !item.missing && !skippedSet.has(item.id)),
    [set.items, skippedSet],
  );
  const current = live
    ? (set.items.find((item) => item.id === itemId) ?? null)
    : (playable[0] ?? null);
  const canStep = live && playable.length > 0;
  const title = (item: MediaItem) => mediaTitle(item.path, style);
  return (
    <section aria-label="Media 2 transport" className="flex min-w-0 shrink items-center gap-1">
      <span className="shrink-0 rounded-[3px] bg-raised px-1 text-[11px] font-semibold text-fg-muted">
        M2
      </span>
      <Popover>
        <PopoverTrigger
          disabled={set.items.length === 0}
          aria-label="Media 2 rundown"
          className="relative flex h-8 min-w-0 max-w-48 items-center gap-2 rounded-md px-2 text-[13px] outline-none hover:bg-raised-hover focus-visible:ring-2 focus-visible:ring-accent aria-expanded:bg-raised-hover"
        >
          {set.items.length === 0 ? (
            <span className="text-fg-faint">No Media 2</span>
          ) : (
            <>
              {live && current && (
                <span className="size-1.5 shrink-0 rounded-full bg-live" aria-hidden />
              )}
              <span className="truncate font-medium text-fg" data-slot="media2-current">
                {current ? title(current) : live ? 'Stopped' : '—'}
              </span>
              {live && current?.type === 'image' && since > 0 && (
                <Remaining since={since} durationMs={mediaDurationSeconds(current, set) * 1000} />
              )}
            </>
          )}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 gap-0 p-1">
          <ScrollArea className="max-h-72">
            <ol aria-label="Media 2 rundown" className="flex flex-col">
              {set.items.map((item, position) => {
                const isCurrent = live && item.id === itemId;
                const unavailable = item.missing || skippedSet.has(item.id);
                return (
                  <li
                    key={item.id}
                    className={cn(
                      'group flex h-8 items-center gap-2 rounded-[4px] pr-1 pl-2 text-[13px]',
                      isCurrent ? 'text-fg' : 'text-fg-muted',
                    )}
                  >
                    <span className="w-4 shrink-0 text-right text-[11px] text-fg-faint tabular">
                      {position + 1}
                    </span>
                    <span
                      className={cn('size-1.5 shrink-0 rounded-full', isCurrent && 'bg-live')}
                      aria-hidden
                    />
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate',
                        unavailable && 'text-fg-faint line-through',
                      )}
                    >
                      {title(item)}
                    </span>
                    {unavailable ? (
                      <span className="text-[12px] text-danger">
                        {item.missing ? 'Missing' : "Can't play"}
                      </span>
                    ) : live ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                        disabled={isCurrent}
                        onClick={() => jumpToMedia2(item.id)}
                        aria-label={`Go to ${title(item)} in Media 2`}
                      >
                        Go to
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </ScrollArea>
        </PopoverContent>
      </Popover>
      <Hint label="Previous in Media 2">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Previous in Media 2"
          disabled={!canStep}
          onClick={previousMedia2}
        >
          <ChevronLeft />
        </Button>
      </Hint>
      <Hint label="Next in Media 2">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Next in Media 2"
          disabled={!canStep}
          onClick={nextMedia2}
        >
          <ChevronRight />
        </Button>
      </Hint>
    </section>
  );
}

function CueClock({ since }: { since: number }) {
  const now = useNow(500);
  return <span className="tabular">{formatElapsed(Math.max(0, now - since))}</span>;
}

/** While a cue covers the program it replaces the media status entirely. */
function CueStatus() {
  const { state, context, since } = usePictaShallow((s) => ({
    state: s.output.cue.state,
    context: s.output.cue.context,
    since: s.output.cue.since,
  }));
  const style = usePicta((s) => s.pathStyle);
  const cue = state.current;
  if (!cue) return null;
  const ordered = context?.kind === 'ordered-group';
  const next = state.index + 1 < state.total;
  return (
    <section
      aria-label="Cue on air"
      aria-live="polite"
      className="flex min-w-0 flex-1 items-center gap-3"
    >
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold tracking-[0.08em] text-cue">
        <span className="size-1.5 rounded-full bg-cue" aria-hidden />
        CUE
      </span>
      <span className="min-w-0 truncate text-[14px] font-semibold text-fg">
        {cueTitle(cue, style)}
      </span>
      <span className="shrink-0 text-[12px] text-fg-muted">
        {cueKind(cue)}
        {ordered ? ` · ${state.index + 1} of ${state.total}` : ''} · <CueClock since={since} />
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {ordered && (
          <Button
            variant="ghost"
            aria-label="Previous in lineup"
            disabled={state.index <= 0}
            onClick={previousCue}
          >
            <ChevronLeft />
            Previous
          </Button>
        )}
        <Hint label="End the cue and return to the rotation. Output stays live." keys={['Esc']}>
          <Button variant="cue" className="h-8 px-3" onClick={endCue}>
            {ordered ? 'End lineup' : 'End cue'}
          </Button>
        </Hint>
        {ordered && (
          <Button variant="ghost" aria-label="Next in lineup" onClick={nextCue}>
            {next ? 'Next' : 'Finish'}
            <ChevronRight />
          </Button>
        )}
      </span>
    </section>
  );
}

/**
 * One quiet line under the top bar in every workspace: what the audience
 * sees, which Layout is up, and what plays now and next, or the cue that is
 * covering the rotation.
 */
export function ProgramDock() {
  const cueActive = usePicta(
    (state) => state.output.phase === 'live' && state.output.cue.state.active,
  );
  const screen = useProgramScreen();
  const hasMedia2 = Boolean(media2Panel(screen));
  return (
    <section
      aria-label="Program dock"
      className={cn(
        'flex h-14 shrink-0 items-center gap-3 border-b border-line px-3 py-1.5 tall:h-[68px]',
        cueActive && 'bg-cue-soft',
      )}
    >
      <Monitor />
      <LayoutMenu />
      <span className="h-5 w-px shrink-0 bg-line" aria-hidden />
      {cueActive ? <CueStatus /> : <MediaStatus />}
      {hasMedia2 && (
        <>
          <span className="h-5 w-px shrink-0 bg-line" aria-hidden />
          <Media2Status />
        </>
      )}
    </section>
  );
}
