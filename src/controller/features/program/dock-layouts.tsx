import { ChevronDown } from 'lucide-react';
import type { Screen } from '@core/domain.js';
import { usePictaShallow } from '@/state/store';
import { cn } from '@/lib/utils';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { selectScreen } from '@/actions/output';
import { editScreen, setDefaultScreen } from '@/actions/screens';

/** Quick switches the dock has room for; the rest sit behind "More". */
const VISIBLE = 6;

function LayoutButton({
  screen,
  index,
  current,
  live,
  locked,
  isDefault,
}: {
  screen: Screen;
  index: number;
  current: boolean;
  live: boolean;
  locked: boolean;
  isDefault: boolean;
}) {
  const onAir = live && current;
  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <button
            type="button"
            aria-pressed={current}
            aria-label={`${screen.name}${onAir ? ', on air' : current ? ', goes live' : ''}`}
            disabled={locked}
            onClick={() => selectScreen(screen.id)}
            className={cn(
              'flex h-9 min-w-0 items-center gap-2 rounded-[5px] border px-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 tall:h-11',
              onAir
                ? 'border-live bg-live-soft text-fg'
                : current
                  ? 'border-accent/70 bg-accent-soft text-fg'
                  : 'border-line bg-raised text-fg-muted hover:border-line-strong hover:bg-raised-hover hover:text-fg active:bg-raised',
            )}
          />
        }
      >
        <span
          className={cn(
            'w-3 shrink-0 text-center text-[11px] font-semibold tabular',
            onAir ? 'text-live' : current ? 'text-accent' : 'text-fg-faint',
          )}
          aria-hidden
        >
          {index < 9 ? index + 1 : ''}
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{screen.name}</span>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ContextMenuItem disabled={locked} onClick={() => selectScreen(screen.id)}>
          {live ? 'Switch to This Layout' : 'Go Live With This Layout'}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => editScreen(screen.id)}>Edit Layout…</ContextMenuItem>
        <ContextMenuItem disabled={isDefault} onClick={() => setDefaultScreen(screen.id)}>
          Make Default
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * Layout switching from anywhere. Live, one click (or a number key) changes
 * the audience display; off air it chooses what Go Live starts with.
 */
export function DockLayouts() {
  const { screens, defaultId, liveId, armedId, phase } = usePictaShallow((state) => ({
    screens: state.doc.show.data.screens,
    defaultId: state.doc.show.data.defaultScreenId,
    liveId: state.output.liveScreenId,
    armedId: state.armedScreenId,
    phase: state.output.phase,
  }));
  const live = phase === 'live';
  const locked = phase === 'preparing' || phase === 'stopping';
  const currentId = live ? liveId : armedId;
  const current = screens.find((screen) => screen.id === currentId);
  const overflow = screens.length > VISIBLE;
  const shown = overflow ? screens.slice(0, VISIBLE - 1) : screens;
  const hidden = overflow ? screens.slice(VISIBLE - 1) : [];
  const currentHidden = hidden.some((screen) => screen.id === currentId);

  return (
    <section
      aria-label="Layouts"
      className="flex w-[clamp(320px,32vw,480px)] shrink-0 flex-col gap-1.5"
    >
      <div className="flex h-4 min-w-0 items-center gap-2 text-[11px]">
        <span className="font-semibold tracking-[0.08em] text-fg-faint">LAYOUT</span>
        <span className={cn('truncate font-medium', live ? 'text-live' : 'text-fg-muted')}>
          {current ? (live ? `${current.name} on air` : `${current.name} goes live`) : ''}
        </span>
      </div>
      <div
        role="group"
        aria-label={live ? 'Live Layout' : 'Layout to go live with'}
        className="grid min-h-0 grid-cols-3 gap-1.5"
      >
        {shown.map((screen, index) => (
          <LayoutButton
            key={screen.id}
            screen={screen}
            index={index}
            current={screen.id === currentId}
            live={live}
            locked={locked}
            isDefault={screen.id === defaultId}
          />
        ))}
        {overflow && (
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={locked}
              className={cn(
                'flex h-9 items-center justify-between gap-1 rounded-[5px] border px-2 text-[12px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent tall:h-11',
                currentHidden
                  ? live
                    ? 'border-live bg-live-soft text-fg'
                    : 'border-accent/70 bg-accent-soft text-fg'
                  : 'border-line bg-raised text-fg-muted hover:bg-raised-hover',
              )}
            >
              <span className="truncate">
                {currentHidden ? current?.name : `${hidden.length} more`}
              </span>
              <ChevronDown className="size-3.5 shrink-0" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {hidden.map((screen) => {
                const index = screens.indexOf(screen);
                return (
                  <DropdownMenuItem key={screen.id} onClick={() => selectScreen(screen.id)}>
                    <span className="w-3 text-[11px] text-fg-faint tabular">
                      {index < 9 ? index + 1 : ''}
                    </span>
                    {screen.name}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </section>
  );
}
