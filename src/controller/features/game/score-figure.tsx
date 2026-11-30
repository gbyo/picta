import { cn } from '@/lib/utils';

/** A team's score, as large as the window comfortably allows. */
export function ScoreFigure({
  label,
  value,
  className,
}: {
  label: string;
  value: number;
  className?: string;
}) {
  return (
    <output
      aria-label={label}
      className={cn(
        'text-[clamp(56px,10vh,104px)] leading-[0.85] font-bold tracking-[-0.04em] text-fg tabular',
        className,
      )}
    >
      {value}
    </output>
  );
}
