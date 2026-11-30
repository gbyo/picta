import { CircleAlert, CircleCheck, Download, History, Info, OctagonX, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/picta/hint';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { setState, usePicta, type ActivityLevel } from '@/state/store';
import { dismissUpdate } from '@/boot';
import { rt } from '@/runtime';

const LEVEL_ICON: Record<ActivityLevel, typeof Info> = {
  info: Info,
  success: CircleCheck,
  warning: CircleAlert,
  error: OctagonX,
};

const LEVEL_TONE: Record<ActivityLevel, string> = {
  info: 'text-fg-faint',
  success: 'text-ok',
  warning: 'text-warn',
  error: 'text-danger',
};

function time(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * What happened this session, on demand. Transient events are toasts; this is
 * the history behind them. A dot marks warnings the operator has not opened.
 */
export function ActivityButton() {
  const activity = usePicta((state) => state.activity);
  const seen = usePicta((state) => state.activitySeen);
  const unseen = activity.filter(
    (entry) => entry.id > seen && (entry.level === 'warning' || entry.level === 'error'),
  );
  const markSeen = () => setState({ activitySeen: activity.at(-1)?.id ?? 0 });
  return (
    <Popover onOpenChange={(open) => open && markSeen()}>
      <Hint label="Activity" side="bottom">
        <PopoverTrigger
          render={<Button variant="ghost" size="icon-lg" aria-label="Activity log" />}
        >
          <History />
          {unseen.length > 0 && (
            <span
              className={cn(
                'absolute top-1.5 right-1.5 size-1.5 rounded-full',
                unseen.some((entry) => entry.level === 'error') ? 'bg-danger' : 'bg-warn',
              )}
              aria-hidden
            />
          )}
        </PopoverTrigger>
      </Hint>
      <PopoverContent align="end" className="w-[420px] gap-0 p-0">
        <p className="border-b border-line px-3 py-2 text-[13px] font-semibold text-fg">Activity</p>
        <ScrollArea className="max-h-80">
          {activity.length === 0 ? (
            <p className="px-3 py-4 text-[12px] text-fg-faint">Nothing has happened yet.</p>
          ) : (
            <ol className="flex flex-col-reverse py-1">
              {activity.map((entry) => {
                const EntryIcon = LEVEL_ICON[entry.level];
                return (
                  <li key={entry.id} className="flex gap-2 px-3 py-1.5 text-[12px]">
                    <EntryIcon
                      className={cn('mt-0.5 size-3.5 shrink-0', LEVEL_TONE[entry.level])}
                    />
                    <span className="min-w-0 flex-1 text-fg">{entry.text}</span>
                    <span className="shrink-0 text-[11px] text-fg-faint tabular">
                      {time(entry.at)}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}

/** A new release, offered quietly in the top bar until dismissed. */
export function UpdateButton() {
  const update = usePicta((state) => state.update);
  if (!update) return null;
  return (
    <span className="flex items-center rounded-md bg-accent-soft text-accent">
      <Button
        variant="ghost"
        className="h-7 text-accent hover:text-accent"
        onClick={() =>
          void rt()
            .platform.updates.openReleases()
            .catch(() => undefined)
        }
      >
        <Download />
        Picta {update.latestVersion}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-accent hover:text-accent"
        aria-label="Dismiss update notice"
        onClick={dismissUpdate}
      >
        <X />
      </Button>
    </span>
  );
}
