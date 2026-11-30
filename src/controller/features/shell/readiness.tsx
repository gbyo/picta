import { useMemo } from 'react';
import { CircleAlert, CircleCheck, Info, Loader2, OctagonX, Radio, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { setState, usePicta, usePictaShallow } from '@/state/store';
import { readiness, type ReadinessItem } from '@/state/derive';
import { chooseDisplay, goLive, refreshPreflight } from '@/actions/output';
import { setMode } from '@/actions/ui';

const ICONS = { ok: CircleCheck, warn: CircleAlert, block: OctagonX, info: Info };
const TONES = { ok: 'text-ok', warn: 'text-warn', block: 'text-danger', info: 'text-fg-faint' };

export function useReadiness(): ReadinessItem[] {
  // Only what readiness depends on, so media positions and cue updates do not
  // re-render it.
  const inputs = usePictaShallow((s) => ({
    doc: s.doc,
    armedScreenId: s.armedScreenId,
    displays: s.displays,
    selectedDisplayId: s.selectedDisplayId,
    controllerDisplayId: s.controllerDisplayId,
    displayAmbiguous: s.displayAmbiguous,
    preflight: s.preflight,
    pathStyle: s.pathStyle,
  }));
  return useMemo(() => readiness(inputs), [inputs]);
}

function DisplayChoices() {
  const { displays, controllerId } = usePictaShallow((s) => ({
    displays: s.displays,
    controllerId: s.controllerDisplayId,
  }));
  if (displays.length === 0)
    return <p className="text-[11px] text-fg-faint">No displays are connected.</p>;
  return (
    <div className="flex flex-wrap gap-1">
      {displays.map((display) => (
        <Button key={display.id} size="sm" onClick={() => chooseDisplay(display.id)}>
          Display {display.index}
          <span className="text-fg-faint tabular">
            {display.width}×{display.height}
            {display.id === controllerId ? ' · this screen' : ''}
          </span>
        </Button>
      ))}
    </div>
  );
}

function Row({ item, close }: { item: ReadinessItem; close(): void }) {
  const Icon = ICONS[item.level];
  const target =
    item.id === 'media' || item.id === 'lineup'
      ? 'media'
      : item.id === 'team'
        ? 'roster'
        : item.id === 'screen'
          ? 'screens'
          : null;
  const actionable = target !== null && item.level !== 'ok' && item.level !== 'info';
  return (
    <li className="flex gap-2.5 px-3 py-2">
      <Icon className={cn('mt-0.5 size-4 shrink-0', TONES[item.level])} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-[13px] text-fg">{item.label}</p>
        <p className="text-[12px] leading-snug text-fg-muted">{item.detail}</p>
        {item.id === 'display' && item.level === 'block' && <DisplayChoices />}
        {actionable && (
          <Button
            variant="link"
            className="self-start text-[12px]"
            onClick={() => {
              setMode(item.id === 'lineup' ? 'roster' : (target ?? 'console'));
              close();
            }}
          >
            {item.id === 'team' || item.id === 'lineup'
              ? 'Open Team'
              : item.id === 'screen'
                ? 'Open Layouts'
                : 'Open Media'}
          </Button>
        )}
      </div>
    </li>
  );
}

/**
 * Readiness stays out of the way: a quiet "Ready" or an issue count in the
 * top bar. Opening it lists what Go Live would run into, and Go Live opens it
 * itself when something blocks the start.
 */
export function ReadinessChip() {
  const items = useReadiness();
  const open = usePicta((s) => s.readinessOpen);
  const phase = usePicta((s) => s.output.phase);
  const running = usePicta((s) => s.preflight.running);
  const hasMedia = usePicta((s) => (s.doc.show.data.media.data?.items.length ?? 0) > 0);
  const issues = items.filter((item) => item.level === 'warn' || item.level === 'block');
  const blocked = items.some((item) => item.level === 'block');
  const setOpen = (value: boolean) => setState({ readinessOpen: value });
  const off = phase === 'off';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            className={cn(
              'h-8 gap-1.5 px-2 text-[12px]',
              issues.length === 0 ? 'text-fg-muted' : blocked ? 'text-danger' : 'text-warn',
            )}
            aria-label={
              issues.length === 0
                ? 'Ready'
                : `${issues.length} issue${issues.length === 1 ? '' : 's'}`
            }
          />
        }
      >
        <span
          className={cn(
            'size-2 rounded-full',
            issues.length === 0 ? 'bg-ok' : blocked ? 'bg-danger' : 'bg-warn',
          )}
          aria-hidden
        />
        {issues.length === 0 ? 'Ready' : `${issues.length} issue${issues.length === 1 ? '' : 's'}`}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[360px] gap-0 p-0">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2">
          <p className="flex-1 text-[13px] font-semibold text-fg">
            {blocked && off
              ? "Can't go live yet"
              : issues.length === 0
                ? 'Ready to go live'
                : 'Before going live'}
          </p>
          {hasMedia && (
            <Button
              variant="ghost"
              size="sm"
              disabled={running}
              onClick={() => void refreshPreflight()}
            >
              {running ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Check media
            </Button>
          )}
        </div>
        <ul className="flex flex-col py-1">
          {items.map((item) => (
            <Row key={item.id} item={item} close={() => setOpen(false)} />
          ))}
        </ul>
        {off && !blocked && issues.length > 0 && (
          <div className="flex justify-end border-t border-line px-3 py-2">
            <Button
              onClick={() => {
                setOpen(false);
                void goLive();
              }}
            >
              <Radio className="text-live" />
              Go Live Anyway
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
