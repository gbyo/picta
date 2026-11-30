import { useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Play, Plus, X } from 'lucide-react';
import type { MediaRef, Player } from '@core/domain.js';
import { basename } from '@core/paths.js';
import {
  defaultStarterCount,
  lineupPlayers,
  lineupSteps,
  lineupSummary,
} from '@core/lineup-run.js';
import { teamReadOnlyReason } from '@core/team-file.js';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Hint } from '@/components/picta/hint';
import { SortableArea, useSortableItem } from '@/components/picta/sortable';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import { useTeam } from '@/hooks';
import {
  addStarter,
  chooseLineupVideo,
  moveStarter,
  moveStarterTo,
  removeStarter,
  runLineup,
  setLineupVideo,
} from '@/actions/lineup';

function videoStatus(player: Player): { text: string; tone: string } {
  const video = player.media.introVideo;
  if (!video) return { text: 'No video · card', tone: 'text-fg-faint' };
  if (video.missing) return { text: 'Video missing · card', tone: 'text-warn' };
  return { text: 'Video ready', tone: 'text-fg-muted' };
}

function StarterRow({
  player,
  index,
  count,
  readOnly,
}: {
  player: Player;
  index: number;
  count: number;
  readOnly: boolean;
}) {
  const item = useSortableItem(player.id, readOnly);
  const status = videoStatus(player);
  return (
    <li
      ref={item.ref}
      style={item.style}
      aria-label={`${index + 1}. #${player.number} ${player.name}`}
      className={cn(
        'group flex h-11 items-center gap-2 border-t border-line bg-canvas pr-1 first:border-t-0',
        item.dragging && 'rounded-md bg-raised shadow-pop',
      )}
    >
      <button
        type="button"
        ref={item.handleRef}
        {...item.attributes}
        {...item.listeners}
        disabled={readOnly}
        aria-label={`Drag to reorder ${player.name}`}
        className="flex h-full w-6 shrink-0 items-center justify-center text-fg-faint outline-none hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-30"
      >
        <GripVertical className="size-4" />
      </button>
      <span className="w-4 shrink-0 text-right text-[12px] text-fg-faint tabular">{index + 1}</span>
      <span className="w-8 shrink-0 text-right text-[14px] font-semibold text-fg tabular">
        {player.number}
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{player.name}</span>
      <span className={cn('shrink-0 text-[12px]', status.tone)}>{status.text}</span>
      <span className="flex shrink-0 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
        <Button
          variant="ghost"
          size="icon"
          disabled={readOnly || index === 0}
          aria-label={`Move ${player.name} earlier`}
          onClick={() => moveStarter(player.id, -1)}
        >
          <ArrowUp />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          disabled={readOnly || index === count - 1}
          aria-label={`Move ${player.name} later`}
          onClick={() => moveStarter(player.id, 1)}
        >
          <ArrowDown />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          disabled={readOnly}
          aria-label={`Remove ${player.name} from the starting lineup`}
          onClick={() => removeStarter(player.id)}
        >
          <X />
        </Button>
      </span>
    </li>
  );
}

function VideoSlot({
  which,
  media,
  readOnly,
}: {
  which: 'opener' | 'closer';
  media: MediaRef | undefined;
  readOnly: boolean;
}) {
  const style = usePicta((state) => state.pathStyle);
  const label = which === 'opener' ? 'Opener' : 'Closer';
  return (
    <div className="flex h-10 items-center gap-3 text-[13px]">
      <span className="w-16 shrink-0 text-fg-muted">{label}</span>
      {media ? (
        <>
          <span
            className={cn('min-w-0 truncate', media.missing ? 'text-warn' : 'text-fg')}
            title={media.path}
          >
            {basename(media.path, style)}
            {media.missing && ' · missing, will be skipped'}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={readOnly}
            onClick={() => void chooseLineupVideo(which)}
          >
            Change…
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={readOnly}
            aria-label={`Remove the ${label.toLowerCase()}`}
            onClick={() => setLineupVideo(which, null)}
          >
            Remove
          </Button>
        </>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 text-fg-muted"
          disabled={readOnly}
          onClick={() => void chooseLineupVideo(which)}
        >
          Choose video…
        </Button>
      )}
    </div>
  );
}

function PreviewDialog({ open, onOpenChange }: { open: boolean; onOpenChange(v: boolean): void }) {
  const team = useTeam();
  const style = usePicta((state) => state.pathStyle);
  if (!team) return null;
  const steps = lineupSteps(team);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(520px,calc(100%-32px))] gap-3 sm:max-w-none">
        <div>
          <DialogTitle className="text-[16px] font-semibold">Starting lineup</DialogTitle>
          <DialogDescription className="mt-1 text-[12px] text-fg-muted">
            What the audience will see, in order. A video that cannot play shows the player's card
            instead.
          </DialogDescription>
        </div>
        <ol className="flex flex-col">
          {steps.map((step, index) => (
            <li
              key={index}
              className="flex h-9 items-center gap-3 border-t border-line text-[13px] first:border-t-0"
            >
              <span className="w-4 text-right text-[12px] text-fg-faint tabular">{index + 1}</span>
              {step.kind === 'player' ? (
                <>
                  <span className="min-w-0 flex-1 truncate text-fg">
                    #{step.player.number} {step.player.name}
                  </span>
                  <span className="text-[12px] text-fg-muted">
                    {step.presentation === 'video'
                      ? 'Intro video, card if it fails'
                      : 'Player card'}
                  </span>
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate text-fg">
                    {step.kind === 'opener' ? 'Opener' : 'Closer'}
                  </span>
                  <span className="truncate text-[12px] text-fg-muted">
                    {basename(step.media.path, style)}
                  </span>
                </>
              )}
            </li>
          ))}
        </ol>
        <div className="flex justify-end">
          <Button onClick={() => onOpenChange(false)}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The starting lineup: who is introduced, in what order, and the opener and
 * closer around them. Saved with the team, so it is set up once a season.
 * Reorder by dragging the handle, with the arrow buttons, or with the keyboard
 * (Space on the handle, arrows, Space).
 */
export function LineupPane() {
  const team = useTeam();
  const live = usePicta((state) => state.output.phase === 'live');
  const running = usePicta((state) => state.lineupRunning);
  const [previewing, setPreviewing] = useState(false);
  if (!team) return null;
  const readOnly = teamReadOnlyReason(team) !== null;
  const starters = lineupPlayers(team);
  const bench = team.players.filter((player) => !team.introOrder.includes(player.id));
  const summary = lineupSummary(team);
  const usual = defaultStarterCount(team.sport);

  return (
    <div className="flex h-full min-h-0 gap-8 px-4 py-3">
      <section aria-label="Starting lineup" className="flex min-h-0 max-w-2xl flex-1 flex-col">
        <div className="flex items-center gap-3 pb-2">
          <p className="text-[13px] text-fg-muted">
            {starters.length} starter{starters.length === 1 ? '' : 's'}
            {starters.length !== usual && (
              <span className="text-fg-faint">
                {' '}
                · {team.sport} usually introduces {usual}
              </span>
            )}
          </p>
          <div className="ml-auto flex gap-1">
            <Button
              variant="ghost"
              disabled={starters.length === 0}
              onClick={() => setPreviewing(true)}
            >
              Preview lineup
            </Button>
            <Hint
              label={live ? 'Introduce the starters on the output' : 'Go live to run the lineup'}
            >
              <Button
                disabled={!live || running || starters.length === 0}
                onClick={() => void runLineup()}
              >
                <Play className="size-3 fill-current" />
                Run lineup
              </Button>
            </Hint>
          </div>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="border-y border-line">
            <VideoSlot which="opener" media={team.opener} readOnly={readOnly} />
          </div>
          {starters.length === 0 ? (
            <p className="py-6 text-[13px] text-fg-muted">
              Add the starters from the roster, in the order the announcer introduces them.
            </p>
          ) : (
            <SortableArea
              ids={starters.map((player) => player.id)}
              onMove={(id, overId) => moveStarterTo(id, overId)}
              disabled={readOnly}
            >
              <ol aria-label="Intro order">
                {starters.map((player, index) => (
                  <StarterRow
                    key={player.id}
                    player={player}
                    index={index}
                    count={starters.length}
                    readOnly={readOnly}
                  />
                ))}
              </ol>
            </SortableArea>
          )}
          <div className="border-y border-line">
            <VideoSlot which="closer" media={team.closer} readOnly={readOnly} />
          </div>
        </ScrollArea>
        {summary.missingVideos > 0 && (
          <p className="pt-2 text-[12px] text-warn">
            {summary.missingVideos} intro video{summary.missingVideos === 1 ? ' is' : 's are'}{' '}
            missing. Those players get their card.
          </p>
        )}
      </section>

      <section aria-label="Roster" className="flex min-h-0 w-72 shrink-0 flex-col">
        <p className="pb-2 text-[13px] text-fg-muted">Roster</p>
        <ScrollArea className="min-h-0 flex-1">
          <ul className="flex flex-col">
            {bench.map((player) => (
              <li
                key={player.id}
                className="flex h-9 items-center gap-2 border-t border-line first:border-t-0"
              >
                <span className="w-7 text-right text-[13px] font-semibold text-fg-muted tabular">
                  {player.number}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] text-fg">{player.name}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={readOnly}
                  aria-label={`Add ${player.name} to the starting lineup`}
                  onClick={() => addStarter(player.id)}
                >
                  <Plus />
                  Add
                </Button>
              </li>
            ))}
          </ul>
        </ScrollArea>
      </section>
      <PreviewDialog open={previewing} onOpenChange={setPreviewing} />
    </div>
  );
}
