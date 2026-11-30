import { useMemo } from 'react';
import { ChevronLeft, ChevronRight, ListVideo, Zap } from 'lucide-react';
import type { MediaItem, MediaSet } from '@core/domain.js';
import { basename } from '@core/paths.js';
import { mediaDurationSeconds } from '@core/media.js';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/picta/hint';
import { MediaThumb } from '@/components/picta/media-thumb';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { usePicta, usePictaShallow } from '@/state/store';
import { mediaPanel } from '@/state/derive';
import { useMediaSet, useProgramScreen } from '@/hooks';
import { jumpToMedia, nextMedia, previousMedia } from '@/actions/output';
import { showMediaNow } from '@/actions/media';
import { useNow } from '@/use-now';

function Remaining({ since, durationMs }: { since: number; durationMs: number }) {
  const now = useNow(250);
  const progress = Math.min(1, Math.max(0, (now - since) / durationMs));
  const remaining = Math.max(0, Math.ceil((durationMs - (now - since)) / 1000));
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="h-[3px] w-16 overflow-hidden rounded-full bg-sunken">
        <span
          className="block h-full rounded-full bg-fg-muted"
          style={{ width: `${progress * 100}%` }}
        />
      </span>
      <span className="text-fg-faint tabular">{remaining}s</span>
    </span>
  );
}

/** One NOW or NEXT slot: thumbnail, name, and a quiet line of detail. */
function Slot({
  label,
  item,
  set,
  name,
  live,
  detail,
}: {
  label: string;
  item: MediaItem | null;
  set: MediaSet;
  name: (item: MediaItem) => string;
  live: boolean;
  detail?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 basis-0 items-center gap-2.5 max-w-[340px]">
      {item ? (
        <MediaThumb item={item} sizing={set.imageSizing} className="h-12 tall:h-16" />
      ) : (
        <div className="aspect-video h-12 shrink-0 rounded-[3px] bg-sunken tall:h-16" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn(
            'flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.08em]',
            live ? 'text-live' : 'text-fg-faint',
          )}
        >
          {live && <span className="size-1.5 rounded-full bg-live" aria-hidden />}
          {label}
        </span>
        <span
          className="truncate text-[13px] font-medium text-fg"
          title={item ? name(item) : undefined}
        >
          {item ? name(item) : '—'}
        </span>
        <span className="flex h-4 min-w-0 items-center text-[11px] text-fg-faint">{detail}</span>
      </div>
    </div>
  );
}

/** The full rotation, for jumping or showing one item now as a cue. */
function Rundown({
  set,
  currentId,
  skipped,
  live,
  canJump,
  name,
}: {
  set: MediaSet;
  currentId: string | null;
  skipped: Set<string>;
  live: boolean;
  canJump: boolean;
  name: (item: MediaItem) => string;
}) {
  return (
    <Popover>
      <Hint label="Rotation order: go to an item or show one now">
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="icon-lg"
              aria-label="Rundown"
              disabled={!set.items.length}
            />
          }
        >
          <ListVideo />
        </PopoverTrigger>
      </Hint>
      <PopoverContent align="end" className="w-80 gap-0 p-0">
        <p className="border-b border-line px-3 py-2 text-[11px] font-semibold tracking-[0.08em] text-fg-faint">
          {set.name.toUpperCase()} · {set.items.length}
        </p>
        <ScrollArea className="max-h-80">
          <ol aria-label="Rundown" className="flex flex-col p-1">
            {set.items.map((item, index) => {
              const isCurrent = item.id === currentId;
              const unavailable = item.missing || skipped.has(item.id);
              return (
                <li
                  key={item.id}
                  className={cn(
                    'flex h-8 items-center gap-2 rounded-[4px] pr-1 pl-2 text-[12px]',
                    isCurrent && live ? 'bg-live-soft text-fg' : 'text-fg-muted',
                  )}
                >
                  <span className="w-4 shrink-0 text-right text-[11px] text-fg-faint tabular">
                    {index + 1}
                  </span>
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate',
                      unavailable && 'text-fg-faint line-through',
                    )}
                  >
                    {name(item)}
                  </span>
                  {unavailable ? (
                    <span className="text-[11px] text-danger">
                      {item.missing ? 'Missing' : "Can't play"}
                    </span>
                  ) : live ? (
                    <span className="flex gap-0.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!canJump || isCurrent}
                        onClick={() => jumpToMedia(item.id)}
                        aria-label={`Go to ${name(item)}`}
                      >
                        Go to
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-cue hover:text-cue"
                        onClick={() => void showMediaNow(item)}
                        aria-label={`Show ${name(item)} now`}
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
  );
}

/**
 * NOW and NEXT for the sponsor rotation. Off air it says what Go Live will
 * open with; on a Layout without a media panel it says the rotation is held.
 */
export function DockMedia() {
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
  const name = (item: MediaItem) => basename(item.path, style).replace(/\.[^.]+$/, '');

  const current = live
    ? (set.items.find((item) => item.id === itemId) ?? null)
    : (playable[0] ?? null);
  const index = current ? playable.findIndex((item) => item.id === current.id) : -1;
  const next =
    playable.length > 1 && index >= 0 ? (playable[(index + 1) % playable.length] ?? null) : null;
  const canStep = live && hasMediaPanel && playable.length > 0;

  let nowDetail: React.ReactNode = null;
  if (!hasMediaPanel) nowDetail = `Held · ${screen.name} has no media`;
  else if (live && current?.type === 'image' && since > 0)
    nowDetail = <Remaining since={since} durationMs={mediaDurationSeconds(current, set) * 1000} />;
  else if (current?.type === 'video') nowDetail = 'Video · plays to the end';
  else if (current) nowDetail = `Image · ${mediaDurationSeconds(current, set)}s`;
  const position = index >= 0 ? `${index + 1} of ${playable.length}` : '';

  return (
    <section aria-label="Media transport" className="flex min-w-0 flex-1 items-center gap-3">
      {set.items.length === 0 ? (
        <p className="flex-1 text-[12px] text-fg-faint">No sponsor media in this show.</p>
      ) : (
        <>
          <Slot
            label={live ? 'NOW' : 'FIRST'}
            item={current}
            set={set}
            name={name}
            live={live && hasMediaPanel}
            detail={nowDetail}
          />
          <Slot label="NEXT" item={next} set={set} name={name} live={false} detail={position} />
        </>
      )}
      <div className="flex shrink-0 items-center gap-1">
        <Hint label="Previous media" keys={['←']}>
          <Button
            size="icon"
            className="size-10"
            aria-label="Previous media"
            disabled={!canStep}
            onClick={previousMedia}
          >
            <ChevronLeft className="size-5" />
          </Button>
        </Hint>
        <Hint label="Next media" keys={['→']}>
          <Button
            size="icon"
            className="size-10"
            aria-label="Next media"
            disabled={!canStep}
            onClick={nextMedia}
          >
            <ChevronRight className="size-5" />
          </Button>
        </Hint>
        <Rundown
          set={set}
          currentId={live ? itemId : null}
          skipped={skippedSet}
          live={live}
          canJump={hasMediaPanel}
          name={name}
        />
      </div>
    </section>
  );
}
