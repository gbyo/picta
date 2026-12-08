/** Small, stable selectors shared by controller components. */

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { MediaItem, Screen } from '@core/domain.js';
import { findById } from '@core/monitors.js';
import {
  armedScreen,
  boardDataFor,
  boardGroupFor,
  definitionOf,
  mediaSetOf,
  mediaSet2Of,
  scoreOf,
  screenById,
} from './state/derive';
import { usePicta } from './state/store';
import { rt } from './runtime';
import type { ScreenRenderProps } from './components/picta/screen-render';

export function useShowData() {
  return usePicta((state) => state.doc.show.data);
}

export function useMediaSet() {
  const data = useShowData();
  const style = usePicta((state) => state.pathStyle);
  return useMemo(() => mediaSetOf(data, style), [data, style]);
}

/** Media 2's rotation (empty when the show has none). */
export function useMediaSet2() {
  const data = useShowData();
  const style = usePicta((state) => state.pathStyle);
  return useMemo(() => mediaSet2Of(data, style), [data, style]);
}

/** The rotation the Media workspace is editing: Media 1 or Media 2. */
export function useActiveMediaSet() {
  const pool = usePicta((state) => state.mediaPool);
  const set1 = useMediaSet();
  const set2 = useMediaSet2();
  return pool === 2 ? set2 : set1;
}

export function useTeam() {
  return usePicta((state) => state.doc.show.data.team?.data);
}

export function useDefinition() {
  const team = useTeam();
  return useMemo(() => definitionOf(team), [team]);
}

export function useScore() {
  const data = useShowData();
  return useMemo(() => scoreOf(data), [data]);
}

export function useLive(): boolean {
  return usePicta((state) => state.output.phase === 'live');
}

export function useProgramScreen(): Screen {
  return usePicta(
    (state) => screenById(state.doc.show.data, state.output.liveScreenId) ?? armedScreen(state),
  );
}

export function useDisplayAspect(): number {
  return usePicta((state) => {
    const display = findById(state.displays, state.selectedDisplayId);
    return display && display.height > 0 ? display.width / display.height : 16 / 9;
  });
}

export function backgroundColor(
  screen: Screen,
  colors?: { primary: string; secondary: string },
): string {
  if (screen.background.kind === 'primary') return colors?.primary ?? '#111111';
  if (screen.background.kind === 'secondary') return colors?.secondary ?? '#ffffff';
  return '#000000';
}

/** Everything ScreenRender needs to draw `screen` with tonight's data. */
export function useScreenContent(
  screen: Screen,
  mediaItem: MediaItem | null,
  media2Item: MediaItem | null = null,
): Pick<
  ScreenRenderProps,
  'score' | 'board' | 'boardGroupName' | 'media' | 'media2' | 'background'
> {
  const data = useShowData();
  const set = useMediaSet();
  const set2 = useMediaSet2();
  return useMemo(() => {
    const team = data.team?.data;
    return {
      score: scoreOf(data),
      board: boardDataFor(data, screen),
      boardGroupName: boardGroupFor(screen, team)?.name,
      media: { item: mediaItem, sizing: set.imageSizing },
      media2: { item: media2Item, sizing: set2.imageSizing },
      background: backgroundColor(screen, team?.colors),
    };
  }, [data, screen, mediaItem, media2Item, set.imageSizing, set2.imageSizing]);
}

/** The rotation item on the program now, or the first playable one off air. */
export function useProgramMediaItem(): MediaItem | null {
  const set = useMediaSet();
  const live = usePicta((state) => state.output.phase === 'live');
  const itemId = usePicta((state) => state.output.media.itemId);
  return useMemo(() => {
    if (live) return set.items.find((item) => item.id === itemId) ?? null;
    return set.items.find((item) => !item.missing) ?? set.items[0] ?? null;
  }, [set, live, itemId]);
}

/** Media 2's item on the program now, or its first playable one off air. */
export function useProgramMedia2Item(): MediaItem | null {
  const set = useMediaSet2();
  const live = usePicta((state) => state.output.phase === 'live');
  const itemId = usePicta((state) => state.output.media2.itemId);
  return useMemo(() => {
    if (live) return set.items.find((item) => item.id === itemId) ?? null;
    return set.items.find((item) => !item.missing) ?? set.items[0] ?? null;
  }, [set, live, itemId]);
}

/**
 * The URL for a local media file, or undefined until the host has granted it.
 * Re-renders when the grant arrives, so a thumbnail never sticks as broken.
 */
export function useAssetUrl(path: string | undefined): string | undefined {
  const subscribe = useCallback(
    (listener: () => void) => rt().platform.subscribeAssetUrls(listener),
    [],
  );
  const url = useSyncExternalStore(subscribe, () => (path ? rt().platform.assetUrl(path) : ''));
  return url || undefined;
}
