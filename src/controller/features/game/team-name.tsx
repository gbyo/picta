import { useEffect, useRef, useState } from 'react';
import type { ScoreSide, ScoreState } from '@core/domain.js';
import { cn } from '@/lib/utils';
import { renameSide } from '@/actions/match';

/**
 * A scoreboard side's name, deliberately quiet next to the score.
 * Double-click, Enter or F2 renames it; the Adjust dialog does the same.
 */
export function TeamName({
  side,
  score,
  className,
}: {
  side: ScoreSide;
  score: ScoreState;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  const team = score[side];
  const sideName = side === 'home' ? 'Left' : 'Right';
  if (editing)
    return (
      <input
        ref={input}
        defaultValue={team.name}
        maxLength={40}
        aria-label={`${sideName} team name`}
        className="h-7 w-full max-w-72 min-w-0 rounded-[4px] border border-accent bg-sunken px-1.5 text-center text-[13px] font-semibold text-fg outline-none"
        onBlur={(event) => {
          renameSide(side, event.currentTarget.value);
          setEditing(false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') setEditing(false);
        }}
      />
    );
  return (
    <button
      type="button"
      title="Double-click to rename"
      onDoubleClick={() => setEditing(true)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === 'F2') {
          event.preventDefault();
          setEditing(true);
        }
      }}
      className={cn(
        'flex h-7 max-w-full min-w-0 items-center gap-2 rounded-[4px] px-1 outline-none focus-visible:ring-2 focus-visible:ring-accent',
        className,
      )}
    >
      <span
        className="size-2 shrink-0 rounded-full"
        style={{ background: team.primaryColor }}
        aria-hidden
      />
      <span className="truncate text-[13px] font-semibold tracking-[0.06em] text-fg-muted uppercase">
        {team.name}
      </span>
    </button>
  );
}
