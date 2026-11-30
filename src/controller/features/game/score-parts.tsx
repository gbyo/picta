import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { usePicta } from '@/state/store';
import { setCorrecting } from '@/actions/ui';

/** A team's score: the largest thing in the application. */
export function ScoreFigure({ label, value }: { label: string; value: number }) {
  return (
    <output
      aria-label={label}
      className="block text-[clamp(72px,18vh,168px)] leading-[0.9] font-bold tracking-[-0.045em] text-fg tabular"
    >
      {value}
    </output>
  );
}

/** Three columns: left team, the game state between them, right team. */
export function ScoreRow({
  left,
  center,
  right,
  className,
}: {
  left: ReactNode;
  center?: ReactNode;
  right: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('grid grid-cols-[1fr_176px_1fr] items-center gap-6', className)}>
      <div className="flex min-w-0 flex-col items-center">{left}</div>
      <div className="flex min-w-0 flex-col items-center">{center}</div>
      <div className="flex min-w-0 flex-col items-center">{right}</div>
    </div>
  );
}

/** The primary scoring button style: large, filled, no outline. */
export const scoringButton =
  'h-14 border-transparent bg-raised text-[16px] font-semibold text-fg hover:bg-raised-hover active:bg-accent-soft tall:h-16';

/** In correction mode the same buttons subtract, and say so in amber. */
export const correctingButton =
  'h-14 border-transparent bg-warn-soft text-[16px] font-semibold text-warn hover:bg-warn/20 tall:h-16';

/** Secondary game actions: plain text until hovered. */
export const toolButton = 'h-8 px-2.5 text-[13px]';

/** The quiet row of secondary game actions, or the correction-mode bar. */
export function GameToolbar({ children, onAdjust }: { children: ReactNode; onAdjust(): void }) {
  const correcting = usePicta((state) => state.correcting);
  if (correcting)
    return (
      <div role="status" className="flex h-9 items-center justify-center gap-3 text-[13px]">
        <span className="text-warn">Correcting · presses remove one</span>
        <Button variant="ghost" className={toolButton} onClick={onAdjust}>
          Adjust…
        </Button>
        <Button className={toolButton} onClick={() => setCorrecting(false)}>
          Done
        </Button>
      </div>
    );
  return <div className="flex h-9 items-center justify-center gap-1">{children}</div>;
}

/** The toolbar's Correct action. */
export function CorrectButton() {
  return (
    <Button variant="ghost" className={toolButton} onClick={() => setCorrecting(true)}>
      Correct
    </Button>
  );
}
