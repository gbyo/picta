/**
 * The team launcher.
 *
 * Every team is a `.picta` show (roster, media and Layouts together). The
 * launcher lists them with their colours and logo or sport icon; open one, or
 * make a new one with the Team Creator.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  FolderOpen,
  CalendarPlus,
  FolderSearch,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import type { LibraryEntry } from '@core/library.js';
import { groupBySeason, visibleEntries } from '@core/library.js';
import type { SportId } from '@core/sports.js';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { AssetImage } from '@/components/picta/asset';
import { EmptyState } from '@/components/picta/section';
import { SportIcon, sportLabel, TeamBadge } from '@/components/picta/sport-icon';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import { anyDialogOpen } from '@/state/dialogs';
import { showTitle } from '@/state/derive';
import { revealPath } from '@/actions/document';
import {
  closeLauncher,
  openAndAddToLibrary,
  openFromLibrary,
  openTeamCreator,
  startNewSeasonFrom,
} from '@/actions/launcher';
import {
  allowLibraryLogos,
  missingLibraryPaths,
  pinLibraryEntry,
  removeFromLibrary,
} from '@/actions/library';
import { TeamCreator } from './team-creator';

type SportFilter = SportId | 'all';

const FILTERS: { id: SportFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'volleyball', label: 'Volleyball' },
  { id: 'basketball', label: 'Basketball' },
];

/** "Just now", "5 min ago", "Yesterday", "3 days ago", or a date. */
export function relativeTime(at: number | null, now: number): string {
  if (at === null) return 'Never opened';
  const minutes = Math.round((now - at) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 14) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function mediaSummary(entry: LibraryEntry): string {
  return entry.media2 ? `${entry.media} + ${entry.media2} media` : `${entry.media} media`;
}

function CardMenu({ entry, missing }: { entry: LibraryEntry; missing: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${entry.name}`} />}
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem disabled={missing} onClick={() => void openFromLibrary(entry.path)}>
          <FolderOpen />
          Open
        </DropdownMenuItem>
        <DropdownMenuItem disabled={missing} onClick={() => void revealPath(entry.path)}>
          <FolderSearch />
          Show in Folder
        </DropdownMenuItem>
        <DropdownMenuItem disabled={missing} onClick={() => void startNewSeasonFrom(entry.path)}>
          <CalendarPlus />
          New Season…
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => pinLibraryEntry(entry.path, !entry.pinned)}>
          {entry.pinned ? <PinOff /> : <Pin />}
          {entry.pinned ? 'Unpin' : 'Pin'}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => removeFromLibrary(entry.path)}>
          <Trash2 />
          Remove from Teams
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TeamCard({
  entry,
  missing,
  current,
  now,
}: {
  entry: LibraryEntry;
  missing: boolean;
  current: boolean;
  now: number;
}) {
  const { primary, secondary } = entry.colors;
  return (
    <li
      className={cn(
        'relative flex overflow-hidden rounded-lg border bg-raised transition-colors',
        current ? 'border-accent/60' : 'border-line-strong',
        missing ? 'opacity-70' : 'hover:bg-raised-hover',
      )}
    >
      <div aria-hidden className="w-1 shrink-0" style={{ background: primary }} />
      <button
        type="button"
        disabled={missing}
        onClick={() => void openFromLibrary(entry.path)}
        aria-label={`Open ${entry.name}`}
        className="flex min-w-0 flex-1 items-center gap-3 py-3 pr-10 pl-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset disabled:cursor-not-allowed"
      >
        <TeamBadge
          primary={primary}
          secondary={secondary}
          sport={entry.sport}
          size={40}
          className="ring-1 ring-line-strong"
          logo={
            entry.logo ? (
              <AssetImage
                path={entry.logo}
                className="size-full bg-white object-contain p-0.5"
                draggable={false}
              />
            ) : undefined
          }
        />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="truncate text-[13px] font-semibold text-fg">{entry.name}</span>
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-1 truncate text-[11.5px] text-fg-muted">
            <SportIcon sport={entry.sport} className="size-3 shrink-0" />
            <span className="truncate">
              {sportLabel(entry.sport)} · {plural(entry.players, 'player')} · {mediaSummary(entry)}
            </span>
          </div>
          <div
            className={cn(
              'mt-0.5 flex items-center gap-1 text-[11px]',
              missing ? 'text-warn' : 'text-fg-faint',
            )}
          >
            {entry.pinned && <Pin aria-label="Pinned" className="size-3" />}
            {missing ? 'File not found' : current ? 'Open' : relativeTime(entry.lastOpenedAt, now)}
          </div>
        </div>
      </button>
      <div className="absolute top-2 right-2">
        <CardMenu entry={entry} missing={missing} />
      </div>
    </li>
  );
}

export function Launcher() {
  const open = usePicta((state) => state.launcherOpen);
  const creatorOpen = usePicta((state) => state.creatorOpen);
  const library = usePicta((state) => state.prefs.library);
  const currentPath = usePicta((state) => state.doc.show.filePath);
  const title = usePicta((state) => showTitle(state.doc, state.pathStyle));
  const [query, setQuery] = useState('');
  const [sport, setSport] = useState<SportFilter>('all');
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());

  // Refresh what can be drawn and what can still be found each time it opens.
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    void allowLibraryLogos(library);
    let cancelled = false;
    void missingLibraryPaths(library).then((result) => {
      if (!cancelled) setMissing(result);
    });
    return () => {
      cancelled = true;
    };
  }, [open, library]);

  useEffect(() => {
    if (!open || creatorOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || anyDialogOpen()) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[role="menu"], [role="dialog"]:not([data-launcher])')) return;
      event.preventDefault();
      closeLauncher();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, creatorOpen]);

  const entries = useMemo(() => visibleEntries(library, { query, sport }), [library, query, sport]);
  const groups = useMemo(() => groupBySeason(entries), [entries]);
  // Headings only help once there is more than one season to tell apart.
  const showHeadings = groups.length > 1 || groups[0]?.season != null;

  if (!open) return null;
  const empty = library.length === 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Teams"
      data-launcher
      className="fixed inset-0 z-40 flex flex-col bg-canvas text-fg"
    >
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-line bg-surface px-3">
        <Button variant="ghost" onClick={() => closeLauncher()}>
          <ArrowLeft />
          {title}
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl px-6 pt-6 pb-10">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="mr-auto text-[17px] font-semibold">Teams</h1>
            <Button onClick={() => void openAndAddToLibrary()}>
              <FolderOpen />
              Open Show…
            </Button>
            <Button variant="primary" onClick={() => openTeamCreator()}>
              <Plus />
              New Team
            </Button>
          </div>

          {empty ? (
            <EmptyState className="mt-16" icon={<Users />} title="No teams">
              A team is a show with its roster and media. Teams you open or save appear here.
            </EmptyState>
          ) : (
            <>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <div className="relative w-64">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-faint" />
                  <Input
                    aria-label="Search teams"
                    placeholder="Search"
                    value={query}
                    onChange={(event) => setQuery(event.currentTarget.value)}
                    className="pl-8"
                  />
                </div>
                <div
                  role="radiogroup"
                  aria-label="Sport"
                  className="flex items-center gap-0.5 rounded-md border border-line bg-surface p-0.5"
                >
                  {FILTERS.map((filter) => (
                    <button
                      key={filter.id}
                      type="button"
                      role="radio"
                      aria-checked={sport === filter.id}
                      onClick={() => setSport(filter.id)}
                      className={cn(
                        'h-6 rounded-[5px] px-2.5 text-[12px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent',
                        sport === filter.id ? 'bg-raised text-fg' : 'text-fg-muted hover:text-fg',
                      )}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-4 grid gap-6">
                {groups.map((group) => (
                  <section key={group.season ?? 'none'} aria-label={group.season ?? 'No season'}>
                    {showHeadings && (
                      <h2 className="mb-2 text-[12px] font-semibold text-fg-muted">
                        {group.season ?? 'No season'}
                      </h2>
                    )}
                    <ul
                      aria-label="Teams"
                      className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2"
                    >
                      {group.entries.map((entry) => (
                        <TeamCard
                          key={entry.path}
                          entry={entry}
                          missing={missing.has(entry.path)}
                          current={entry.path === currentPath}
                          now={now}
                        />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              {entries.length === 0 && (
                <p className="mt-10 text-center text-[12.5px] text-fg-muted">No matching teams.</p>
              )}
            </>
          )}
        </div>
      </div>
      {creatorOpen && <TeamCreator />}
    </div>
  );
}
