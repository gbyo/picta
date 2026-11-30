import { useEffect, useRef, useState } from 'react';
import type { ScoreSide, ScoreState } from '@core/domain.js';
import { cn } from '@/lib/utils';
import { renameSide } from '@/actions/match';

/**
 * A scoreboard side's name. Double-click, Enter or F2 renames it in place;
 * the Correct dialog offers the same without a double-click.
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
        className="h-8 w-full min-w-0 rounded-[4px] border border-accent bg-sunken px-1.5 text-[16px] font-semibold text-fg outline-none"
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
        'flex h-8 min-w-0 items-center gap-2 rounded-[4px] text-left outline-none focus-visible:ring-2 focus-visible:ring-accent',
        className,
      )}
    >
      <span
        className="h-4 w-1 shrink-0 rounded-full"
        style={{ background: team.primaryColor }}
        aria-hidden
      />
      <span className="truncate text-[16px] font-semibold tracking-[0.01em] text-fg uppercase">
        {team.name}
      </span>
    </button>
  );
}
