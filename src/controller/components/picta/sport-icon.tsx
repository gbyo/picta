/**
 * Sport icons for the launcher and the Team Creator.
 *
 * Lucide has a volleyball but no basketball, so the basketball is drawn here
 * to the same 24px grid, stroke and caps so the two read as one set.
 */

import type { ReactNode, SVGProps } from 'react';
import { Shield, Volleyball } from 'lucide-react';
import type { SportId } from '@core/sports.js';
import { cn } from '@/lib/utils';

export function BasketballIcon({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cn('size-4', className)}
      {...props}
    >
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2v20" />
      <path d="M2 12h20" />
      <path d="M5.2 4.7a10 10 0 0 1 0 14.6" />
      <path d="M18.8 4.7a10 10 0 0 0 0 14.6" />
    </svg>
  );
}

/** The icon for a sport; a plain crest for a show without a (supported) team. */
export function SportIcon({
  sport,
  className,
}: {
  sport: SportId | null | undefined;
  className?: string;
}) {
  if (sport === 'basketball') return <BasketballIcon className={className} />;
  if (sport === 'volleyball') return <Volleyball aria-hidden className={cn('size-4', className)} />;
  return <Shield aria-hidden className={cn('size-4', className)} />;
}

export function sportLabel(sport: SportId | null | undefined): string {
  if (sport === 'basketball') return 'Basketball';
  if (sport === 'volleyball') return 'Volleyball';
  return 'Show';
}

/**
 * A team's badge: the logo when there is one, otherwise the sport icon in the
 * team's colours. Used on launcher cards and in the creator preview.
 */
export function TeamBadge({
  primary,
  secondary,
  sport,
  logo,
  size = 56,
  className,
}: {
  primary: string;
  secondary: string;
  sport: SportId | null | undefined;
  logo?: ReactNode;
  size?: number;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'relative grid shrink-0 place-items-center overflow-hidden rounded-full ring-2 ring-black/25',
        className,
      )}
      style={{ width: size, height: size, background: primary, color: secondary }}
    >
      {logo ?? <SportIcon sport={sport} className="size-[55%] stroke-[1.75]" />}
    </div>
  );
}
