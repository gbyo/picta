import { Clapperboard, Gauge, LayoutTemplate, Users, type LucideIcon } from 'lucide-react';
import type { Mode } from '@/state/store';

export const MODES: { id: Mode; label: string; icon: LucideIcon; key: string; hint: string }[] = [
  { id: 'console', label: 'Game', icon: Gauge, key: '1', hint: 'Run the event' },
  { id: 'media', label: 'Media', icon: Clapperboard, key: '2', hint: 'Build the media rotation' },
  { id: 'roster', label: 'Team', icon: Users, key: '3', hint: 'Players, groups and lineups' },
  {
    id: 'screens',
    label: 'Layouts',
    icon: LayoutTemplate,
    key: '4',
    hint: 'Design what the audience sees',
  },
];
