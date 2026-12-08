import {
  ChevronDown,
  Command,
  FilePlus2,
  FolderOpen,
  FolderSearch,
  Keyboard,
  CalendarPlus,
  LayoutGrid,
  UserPlus,
  Moon,
  RefreshCw,
  Save,
  Sun,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Hint } from '@/components/picta/hint';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import { anyDirty, dirtyNames, showTitle } from '@/state/derive';
import { newShow, openShow, reveal, saveShow } from '@/actions/document';
import { openPalette, openShortcuts, setMode, setTheme } from '@/actions/ui';
import { openLauncher, openTeamCreator, startNewSeason } from '@/actions/launcher';
import { checkForUpdates } from '@/boot';
import { mod } from '@/shortcuts';
import { DisplayPicker } from './display-picker';
import { MODES } from './modes';
import { OutputControl } from './output-control';
import { ActivityButton, UpdateButton } from './activity';
import { ReadinessChip } from './readiness';

function ShowMenu() {
  const title = usePicta((state) => showTitle(state.doc, state.pathStyle));
  const dirty = usePicta((state) => anyDirty(state.doc));
  const unsaved = usePicta((state) => dirtyNames(state.doc, state.pathStyle).join(', '));
  const hasPath = usePicta((state) => state.doc.show.filePath !== null);
  const hasTeam = usePicta((state) => state.doc.show.data.team?.data !== undefined);
  const theme = usePicta((state) => state.theme);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            className="h-8 max-w-64 gap-1.5 px-2 text-[13px] font-semibold text-fg"
            aria-label={`Show: ${title}${dirty ? ' (unsaved changes)' : ''}`}
          />
        }
      >
        <span className="truncate">{title}</span>
        {dirty && (
          <span className="size-1.5 shrink-0 rounded-full bg-warn" title={`Unsaved: ${unsaved}`} />
        )}
        <ChevronDown className="size-3 text-fg-faint" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60" align="start">
        <DropdownMenuItem onClick={() => openLauncher()}>
          <LayoutGrid />
          Teams…
          <DropdownMenuShortcut>⇧{mod}O</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => openTeamCreator()}>
          <UserPlus />
          New Team…
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!hasTeam} onClick={() => void startNewSeason()}>
          <CalendarPlus />
          New Season…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void newShow()}>
          <FilePlus2 />
          New Show
          <DropdownMenuShortcut>{mod}N</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void openShow()}>
          <FolderOpen />
          Open Show…
          <DropdownMenuShortcut>{mod}O</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void saveShow()}>
          <Save />
          Save
          <DropdownMenuShortcut>{mod}S</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void saveShow(true)}>
          <Save />
          Save As…
          <DropdownMenuShortcut>⇧{mod}S</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!hasPath} onClick={() => void reveal('show')}>
          <FolderSearch />
          Reveal Show File
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
          {theme === 'dark' ? <Sun /> : <Moon />}
          {theme === 'dark' ? 'Light Appearance' : 'Dark Appearance'}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => openShortcuts()}>
          <Keyboard />
          Keyboard Shortcuts
          <DropdownMenuShortcut>?</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void checkForUpdates(true)}>
          <RefreshCw />
          Check for Updates…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModeSwitcher() {
  const mode = usePicta((state) => state.mode);
  return (
    <nav aria-label="Workspaces" className="flex h-full items-stretch gap-1">
      {MODES.map((item) => {
        const active = item.id === mode;
        return (
          <Hint key={item.id} label={item.hint} keys={[mod, item.key]} side="bottom">
            <button
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setMode(item.id)}
              className={cn(
                'relative flex items-center px-3 text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset',
                active
                  ? 'text-fg after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-fg'
                  : 'text-fg-muted hover:text-fg',
              )}
            >
              {item.label}
            </button>
          </Hint>
        );
      })}
    </nav>
  );
}

function Mark() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden className="size-[18px] shrink-0">
      <rect
        x="1"
        y="3"
        width="18"
        height="12"
        rx="2.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect x="4" y="6" width="6" height="6" rx="1" fill="currentColor" />
      <path d="M7 18h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** The Picta mark doubles as the way back to the team launcher. */
function TeamsButton() {
  const off = usePicta((state) => state.output.phase === 'off');
  return (
    <Hint
      label={off ? 'Teams' : 'Stop output to switch teams'}
      {...(off ? { keys: ['⇧', mod.replace('+', ''), 'O'] } : {})}
      side="bottom"
    >
      <Button
        variant="ghost"
        size="icon-lg"
        aria-label="Teams"
        disabled={!off}
        onClick={() => openLauncher()}
        className="text-fg-muted"
      >
        <Mark />
      </Button>
    </Hint>
  );
}

export function TopBar() {
  return (
    <header className="relative z-20 flex h-11 shrink-0 items-center gap-3 border-b border-line bg-surface pl-3 pr-2">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <TeamsButton />
        <ShowMenu />
      </div>
      <ModeSwitcher />
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1">
        <UpdateButton />
        <Hint label="Search commands, players and Layouts" keys={[mod, 'K']} side="bottom">
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label="Command palette"
            onClick={() => openPalette()}
          >
            <Command />
          </Button>
        </Hint>
        <ActivityButton />
        <DisplayPicker />
        <ReadinessChip />
        <div className="mx-1 h-6 w-px bg-line" />
        <OutputControl />
      </div>
    </header>
  );
}
