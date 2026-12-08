/**
 * Controller-side output orchestration for mixed media, zones and cues.
 * Native display placement is the host's job (see `native.ts`); this module
 * owns sequencing and talks to the renderer only through an `EventBus`.
 */

import type { EventBus, Unsubscribe } from './native.js';
import {
  EVENT_BACKGROUND,
  EVENT_BOARD,
  EVENT_CLEAR,
  EVENT_CUE,
  EVENT_CUE_END,
  EVENT_LAYOUT,
  EVENT_SCREEN,
  EVENT_SCREEN_READY,
  EVENT_SCORE,
  EVENT_LAYOUT_EDIT_BEGIN,
  EVENT_LAYOUT_EDIT_END,
  EVENT_LAYOUT_EDIT_UPDATE,
  EVENT_PLAYBACK,
  EVENT_READY,
  EVENT_READY_REQUEST,
  EVENT_RESULT,
  EVENT_THEME,
  type BackgroundMediaMessage,
  type BoardMessage,
  type CueMessage,
  type ClearMessage,
  type LayoutEditPreviewMessage,
  type PlaybackEvent,
  type ReadyMessage,
  type ResultMessage,
  type ScreenReadyMessage,
  type ScoreMessage,
  type ThemeMessage,
} from './events.js';
import type {
  BoardData,
  Cue,
  LayoutNode,
  MediaItem,
  MediaSet,
  Screen,
  ScoreState,
} from '../core/domain.js';
import { layoutZones, zoneIdForRole } from '../core/layouts.js';
import { CueQueue, type CueOutcome, type CueQueueState } from '../core/cues.js';
import { MediaPlaybackMachine, type MediaPlaybackEvent } from '../core/media-playback.js';
import { stepMediaIndex } from '../core/media.js';
import { CROSSFADE_MS } from '../core/types.js';

export const READY_TIMEOUT_MS = 5000;
export const SCREEN_READY_TIMEOUT_MS = 5000;
export const INITIAL_CONTENT_TIMEOUT_MS = 10000;
const READY_RETRY_MS = 100;

export interface OutputSettings {
  intervalSeconds: number;
  transition: 'none' | 'crossfade';
  imageSizing: 'fit' | 'fill';
  layout: LayoutNode;
  /** v3 output uses this flat composition. `layout` remains migration compatibility. */
  screen?: Screen;
  /** The second rotation, played in a Screen's `media2` panel. */
  media2?: MediaSet;
}

/** Media 1 plays in the `media` panel, Media 2 in the `media2` panel. */
export type MediaPool = 1 | 2;

/** Request tokens of Media 2; Media 1 starts at 0 and cue tokens at 1,000,000. */
export const MEDIA2_TOKEN_BASE = 500_000_000;

/** One independent rotation: its set, its playback machine and its timers. */
interface PoolRotation {
  readonly id: MediaPool;
  readonly kind: 'media' | 'media2';
  set: MediaSet;
  machine: MediaPlaybackMachine | null;
  imageTimer: number | null;
  /** The newest request dispatched for this pool. */
  mediaToken: number;
  /** A cue covers this pool's panel: no timers, no advancing until it ends. */
  held: boolean;
  /** Media 2 ran out of playable items; it stays stopped for this run. */
  exhausted: boolean;
}

function emptySet(): MediaSet {
  return {
    version: 1,
    name: 'Inline Media',
    items: [],
    transition: 'crossfade',
    imageSizing: 'fit',
    imageDurationSeconds: 10,
  };
}

export type OutputStopReason = 'user' | 'exhausted' | 'display-lost';

/**
 * What the operator asked for, so the controller can label its cue controls
 * without exposing the queue abstraction.  One playback engine underneath.
 */
export type CueContextKind = 'ordered-group' | 'single-player' | 'single-media';

export interface PlayCuesOptions {
  /** Hold each cue on screen until next/previous/cancel (lineup auto-advance off). */
  hold?: boolean;
  sources?: ReadonlyMap<string, string>;
  photos?: ReadonlyMap<string, string>;
}

export interface CueContext {
  kind: CueContextKind;
  /** Short operator-facing name, e.g. "Starting Lineup" or "#14 Dana Whitfield". */
  label: string;
}

/** Startup stages reported while a begin() is in progress. */
export type OutputStage = 'renderer' | 'screen' | 'initial-media';

export interface OutputHandlers {
  /** `item` is the rotation item now on the program, when there is one. */
  onPosition(position: number, total: number, item?: MediaItem): void;
  /** Media 2's position, reported like `onPosition`. */
  onMedia2Position?(position: number, total: number, item?: MediaItem): void;
  onStage?(stage: OutputStage): void;
  onStopped(reason: OutputStopReason): void;
  onCueState(state: CueQueueState): void;
  onWarning(message: string): void;
}

export class OutputController {
  #handlers: OutputHandlers;
  #bus: EventBus;
  #mediaUrl: (path: string) => string;
  #unlisten: Unsubscribe[] = [];
  #readyAttempt = 0;
  #readyWaiter: {
    token: number;
    resolve: (ready: boolean) => void;
    timeout: number;
    retry: number;
  } | null = null;
  #screenWaiter: {
    sessionToken: number;
    expectedPanelIds: Set<string>;
    resolve: (ready: boolean) => void;
    timeout: number;
  } | null = null;
  #initialMediaWaiter: {
    sessionToken: number;
    token: number;
    resolve: (ready: boolean) => void;
    timeout: number;
  } | null = null;
  #active = false;
  #sessionToken = 0;
  #lastBeginFailure:
    | 'presentation-not-ready'
    | 'screen-not-ready'
    | 'initial-content-not-ready'
    | 'presentation-unavailable'
    | 'no-usable-media'
    | null = null;
  #pools: Record<MediaPool, PoolRotation> = {
    1: {
      id: 1,
      kind: 'media',
      set: emptySet(),
      machine: null,
      imageTimer: null,
      mediaToken: 0,
      held: false,
      exhausted: false,
    },
    2: {
      id: 2,
      kind: 'media2',
      set: emptySet(),
      machine: null,
      imageTimer: null,
      mediaToken: 0,
      held: false,
      exhausted: false,
    },
  };
  #settings: OutputSettings | null = null;
  #cueToken = 1000000;
  /** The newest cue the renderer was sent and has not been told to end. */
  #cueOnAir: number | null = null;
  #pendingCueResolve: ((played: boolean) => void) | null = null;
  #cueTimer: number | null = null;
  #editing = false;
  #editFrame: number | null = null;
  #pendingEditMessage: LayoutEditPreviewMessage | null = null;
  #theme: ThemeMessage = {
    primary: '#111111',
    secondary: '#ffffff',
    foreground: '#ffffff',
    background: 'black',
  };
  #cueQueue: CueQueue;

  constructor(handlers: OutputHandlers, bus: EventBus, mediaUrl: (path: string) => string) {
    this.#handlers = handlers;
    this.#bus = bus;
    this.#mediaUrl = mediaUrl;
    this.#cueQueue = new CueQueue(
      {
        run: (cue, _index, _total, hold) => this.#runCue(cue, hold),
        cancel: () => this.#cancelCuePresentation(),
        release: () => this.#releaseHeldCue(),
      },
      {
        onState: (state) => this.#handlers.onCueState(state),
        onSkipped: (cue, _index, reason) => {
          // Cancelling is the operator's choice, not something to warn about.
          if (reason !== 'failed') return;
          this.#handlers.onWarning(
            `Skipped ${cue.type.replace('-', ' ')} because it could not play.`,
          );
        },
        onFinished: () => {
          // The one end message of the sequence: cues in between replace each
          // other on screen without a gap, so none is sent between them.
          this.#endCueOnAir();
          this.#resumeBackground();
        },
        onFallback: (cue) => {
          const name = cue.type === 'video' ? (cue.label ?? 'A player') : 'A player';
          this.#handlers.onWarning(`${name}'s intro video could not play, so the card was shown.`);
        },
      },
    );
  }

  get active(): boolean {
    return this.#active;
  }

  get lastBeginFailure():
    | 'presentation-not-ready'
    | 'screen-not-ready'
    | 'initial-content-not-ready'
    | 'presentation-unavailable'
    | 'no-usable-media'
    | null {
    return this.#lastBeginFailure;
  }

  get cueActive(): boolean {
    return this.#cueQueue.active;
  }

  get cueState(): CueQueueState {
    return this.#cueQueue.state;
  }

  async init(): Promise<void> {
    this.#unlisten.push(
      await this.#bus.listen<ResultMessage>(EVENT_RESULT, (payload) =>
        this.#onReady(
          payload.token,
          payload.ok,
          payload.panelId ?? payload.zoneId,
          payload.sessionToken,
        ),
      ),
    );
    this.#unlisten.push(
      await this.#bus.listen<PlaybackEvent>(EVENT_PLAYBACK, (payload) => this.#onPlayback(payload)),
    );
    this.#unlisten.push(
      await this.#bus.listen<ReadyMessage>(EVENT_READY, (payload) =>
        this.#onPresentationReady(payload),
      ),
    );
    this.#unlisten.push(
      await this.#bus.listen<ScreenReadyMessage>(EVENT_SCREEN_READY, (payload) =>
        this.#onScreenReady(payload),
      ),
    );
  }

  resetReady(): void {
    this.#readyAttempt += 1;
    this.#finishReadyWait(false);
  }

  async dispose(): Promise<void> {
    this.resetReady();
    this.stop('user');
    for (const off of this.#unlisten) off();
    this.#unlisten = [];
  }

  async begin(
    set: MediaSet,
    settings: OutputSettings,
    board?: BoardData,
    score?: ScoreState,
  ): Promise<boolean> {
    this.stop('user', false);
    this.#lastBeginFailure = null;
    const sessionToken = ++this.#sessionToken;
    this.#editing = false;
    // Missing resources are controller state, not a renderer concern.
    const playable = (source: MediaSet): MediaSet => ({
      ...source,
      items: source.items.filter((item) => !item.missing),
    });
    this.#resetPool(1, playable(set));
    this.#resetPool(2, playable(settings.media2 ?? emptySet()), MEDIA2_TOKEN_BASE);
    this.#settings = settings;
    this.#handlers.onStage?.('renderer');
    const ready = await this.#waitForPresentation();
    if (sessionToken !== this.#sessionToken) return false;
    if (!ready) {
      this.#cleanupFailedStart();
      this.#lastBeginFailure = 'presentation-not-ready';
      this.#handlers.onWarning('The output window did not finish starting.');
      return false;
    }
    this.#active = true;
    try {
      if (settings.screen) {
        this.#handlers.onStage?.('screen');
        const screenReady = this.#waitForScreen(
          sessionToken,
          settings.screen.panels.map((panel) => panel.id),
        );
        await this.#bus.emit(EVENT_SCREEN, { sessionToken, screen: settings.screen });
        const mounted = await screenReady;
        if (sessionToken !== this.#sessionToken) return false;
        if (!mounted) {
          this.#lastBeginFailure = 'screen-not-ready';
          this.#handlers.onWarning('The Layout did not finish loading. Nothing was shown.');
          this.#cleanupFailedStart();
          return false;
        }
      } else {
        await this.#bus.emit(EVENT_LAYOUT, { layout: settings.layout });
      }
      await this.#bus.emit(EVENT_THEME, this.#theme);
    } catch {
      if (sessionToken !== this.#sessionToken) return false;
      this.#cleanupFailedStart();
      this.#lastBeginFailure = 'presentation-unavailable';
      this.#handlers.onWarning('The output window did not finish starting.');
      return false;
    }
    if (sessionToken !== this.#sessionToken) return false;
    if (board) this.setBoard(board);
    if (score) this.setScore(score);
    // Start every pool that has a panel and items. Go Live waits only for the
    // first of them; the others start without blocking.
    const requests: {
      pool: PoolRotation;
      request: Extract<MediaPlaybackEvent, { type: 'request' }>;
    }[] = [];
    for (const pool of this.#poolList()) {
      if (pool.set.items.length === 0 || !this.#panelIdFor(pool)) {
        this.#reportPosition(pool, 0, 0);
        continue;
      }
      const request = pool.machine?.start();
      if (!request || request.type !== 'request') {
        if (pool.id === 1) {
          this.#lastBeginFailure = 'no-usable-media';
          this.stop('exhausted');
          return false;
        }
        this.#exhaustPool(pool);
        continue;
      }
      requests.push({ pool, request });
    }
    const first = requests[0];
    if (!first) return true;
    const initialReadyPromise = settings.screen
      ? this.#waitForInitialMedia(sessionToken, first.request.token)
      : null;
    if (initialReadyPromise) this.#handlers.onStage?.('initial-media');
    for (const { pool, request } of requests) this.#dispatchMedia(pool, request);
    if (!initialReadyPromise) return true;
    const initialReady = await initialReadyPromise;
    if (sessionToken !== this.#sessionToken) return false;
    if (initialReady) return true;
    this.#lastBeginFailure = 'initial-content-not-ready';
    this.#handlers.onWarning('Initial media did not finish loading. Nothing was shown.');
    this.#cleanupFailedStart();
    return false;
  }

  stop(reason: OutputStopReason = 'user', notify = true): void {
    if (
      !this.#active &&
      !this.#cueQueue.active &&
      !this.#readyWaiter &&
      !this.#pools[1].machine &&
      !this.#pools[2].machine
    )
      return;
    this.#sessionToken += 1;
    this.resetReady();
    this.#finishScreenWait(false);
    this.#finishInitialMediaWait(false);
    this.#cueQueue.cancel(false);
    this.#editing = false;
    this.#cancelEditFrame();
    this.#cancelCuePresentation();
    // The Clear below ends whatever was on air.
    this.#cueOnAir = null;
    this.#clearTimer();
    this.#stopPools();
    this.#settings = null;
    this.#active = false;
    const clear: ClearMessage = { sessionToken: this.#sessionToken };
    void this.#bus.emit(EVENT_CLEAR, clear).catch(() => undefined);
    if (notify) this.#handlers.onStopped(reason);
  }

  abandon(): void {
    this.#sessionToken += 1;
    this.#readyAttempt += 1;
    this.#finishReadyWait(false);
    this.#finishScreenWait(false);
    this.#finishInitialMediaWait(false);
    this.#cueQueue.cancel(false);
    this.#editing = false;
    this.#cancelEditFrame();
    this.#cancelCuePresentation();
    this.#cueOnAir = null;
    this.#clearTimer();
    this.#stopPools();
    this.#settings = null;
    this.#active = false;
  }

  setLayout(layout: LayoutNode): void {
    const current = this.#cueQueue.state.current;
    const preserveCue = current?.target === 'full-board';
    if (this.#cueQueue.active && !preserveCue) this.#cueQueue.cancel();
    this.#applyLayout(layout, preserveCue);
  }

  /** Apply a scene while preserving a full-board cue under the new layout. */
  applyScene(scene: { layout: LayoutNode }, board?: BoardData): void {
    if (this.#editing) return;
    const current = this.#cueQueue.state.current;
    const fullBoardCue = current?.target === 'full-board';
    if (this.#cueQueue.active && !fullBoardCue) this.#cueQueue.cancel();
    this.#applyLayout(scene.layout, fullBoardCue);
    if (board) this.setBoard(board);
  }

  beginLayoutEdit(message: LayoutEditPreviewMessage): void {
    if (!this.#active) return;
    if (this.#cueQueue.active) this.#cueQueue.cancel();
    this.#clearTimer();
    for (const pool of this.#poolList()) pool.machine?.pause();
    this.#editing = true;
    void this.#bus.emit(EVENT_CLEAR, { sessionToken: this.#sessionToken }).catch(() => undefined);
    void this.#bus.emit(EVENT_LAYOUT_EDIT_BEGIN, message).catch(() => undefined);
  }

  previewLayout(message: LayoutEditPreviewMessage): void {
    if (!this.#editing) return;
    this.#pendingEditMessage = message;
    if (this.#editFrame !== null) return;
    const flush = () => {
      this.#editFrame = null;
      const pending = this.#pendingEditMessage;
      this.#pendingEditMessage = null;
      if (pending && this.#editing)
        void this.#bus.emit(EVENT_LAYOUT_EDIT_UPDATE, pending).catch(() => undefined);
    };
    if (typeof window.requestAnimationFrame === 'function')
      this.#editFrame = window.requestAnimationFrame(flush);
    else this.#editFrame = window.setTimeout(flush, 0);
  }

  endLayoutEdit(layout: LayoutNode, board?: BoardData): void {
    if (!this.#editing) return;
    this.#cancelEditFrame();
    this.#editing = false;
    this.#applyLayout(layout, true);
    if (board) this.setBoard(board);
    void this.#bus.emit(EVENT_LAYOUT_EDIT_END, {}).catch(() => undefined);
    for (const pool of this.#poolList()) {
      if (pool.exhausted) continue;
      const resumed = pool.machine?.resume();
      if (resumed?.type === 'request') this.#dispatchMedia(pool, resumed);
    }
  }

  setTheme(theme: ThemeMessage): void {
    this.#theme = { ...theme };
    if (this.#active) void this.#bus.emit(EVENT_THEME, this.#theme).catch(() => undefined);
  }

  setBoard(data: BoardData): void {
    if (!this.#active) return;
    const message: BoardMessage = { data };
    void this.#bus.emit(EVENT_BOARD, message).catch(() => undefined);
  }

  setScore(data: ScoreState): void {
    if (!this.#active) return;
    const message: ScoreMessage = { sessionToken: this.#sessionToken, data };
    void this.#bus.emit(EVENT_SCORE, message).catch(() => undefined);
  }

  /** Switch compositions without touching the media playback machine. */
  applyScreen(screen: Screen, board?: BoardData, score?: ScoreState): void {
    if (!this.#active || this.#editing || !this.#settings) return;
    // Each pool keeps playing unless its own panel changes.
    const changed = this.#poolList().filter((pool) => {
      const previous = this.#settings?.screen?.panels.find(
        (panel) => panel.content.kind === pool.kind,
      )?.id;
      const next = screen.panels.find((panel) => panel.content.kind === pool.kind)?.id;
      return previous !== next;
    });
    // A Program cue lives inside one panel. If that panel does not survive the
    // switch with the same content, end the cue cleanly rather than leaving a
    // card or video stranded (or a video cue waiting forever for an ended event
    // from an element the renderer has just removed).
    const cue = this.#cueQueue.state.current;
    if (this.#cueQueue.active && cue && cue.target !== 'full-board') {
      const cuePanel = this.#settings.screen?.cueTargetPanelId;
      const previousKind = this.#settings.screen?.panels.find((panel) => panel.id === cuePanel)
        ?.content.kind;
      const nextKind = screen.panels.find((panel) => panel.id === cuePanel)?.content.kind;
      if (!cuePanel || cuePanel !== screen.cueTargetPanelId || previousKind !== nextKind)
        this.#cueQueue.cancel();
    }
    for (const pool of changed) {
      this.#clearImageTimer(pool);
      pool.machine?.pause();
    }
    this.#settings = { ...this.#settings, screen };
    const sessionToken = this.#sessionToken;
    void this.#bus
      .emit(EVENT_SCREEN, {
        sessionToken,
        screen,
      })
      .then(() => {
        if (
          !this.#active ||
          sessionToken !== this.#sessionToken ||
          this.#settings?.screen !== screen
        )
          return;
        if (board) this.setBoard(board);
        if (score) this.setScore(score);
        for (const pool of this.#poolList()) {
          if (pool.exhausted || pool.set.items.length === 0 || !this.#panelIdFor(pool)) continue;
          if (pool.machine?.state.active) continue;
          const request = pool.machine?.resume();
          if (request) this.#dispatchMedia(pool, request);
        }
      })
      .catch(() => this.#handlers.onWarning('The Layout could not be switched.'));
  }

  next(pool: MediaPool = 1): void {
    this.#step(this.#pools[pool], 1);
  }

  /** Make a rotation item current. Ignored for unknown, missing or skipped items. */
  jumpTo(itemId: string, poolId: MediaPool = 1): void {
    const pool = this.#pools[poolId];
    const machine = pool.machine;
    if (!this.#active || !machine || pool.exhausted || !this.#panelIdFor(pool)) return;
    const index = pool.set.items.findIndex((item) => item.id === itemId);
    if (index < 0) return;
    const event = machine.jump(index);
    if (!event) return;
    // Only a cue covering this pool's panel gives way.
    if (this.#cueQueue.active && pool.held) this.#cueQueue.cancel();
    this.#clearImageTimer(pool);
    this.#dispatchMedia(pool, event);
  }

  /** Ids of rotation items this run will actually attempt, in order. */
  get playableItemIds(): string[] {
    return this.playableItemIdsFor(1);
  }

  playableItemIdsFor(poolId: MediaPool): string[] {
    const pool = this.#pools[poolId];
    const skip = pool.machine?.state.skip ?? new Set<string>();
    return pool.set.items.filter((item) => !skip.has(item.path)).map((item) => item.id);
  }

  previous(pool: MediaPool = 1): void {
    this.#step(this.#pools[pool], -1);
  }

  /** Run one cue and report whether the audience actually saw it. */
  async playCue(cue: Cue, context: CueContext): Promise<CueOutcome> {
    const outcomes = await this.playCues([cue], context);
    return outcomes[0] ?? 'failed';
  }

  async playCues(
    cues: readonly Cue[],
    context: CueContext,
    options: PlayCuesOptions = {},
  ): Promise<CueOutcome[]> {
    if (!this.#active) return [];
    // Sources are held separately so the pure Cue data stays serializable.
    this.#cueSources = options.sources ?? new Map();
    this.#cuePhotos = options.photos ?? new Map();
    this.#cueContext = context;
    return this.#cueQueue.play(cues, { hold: options.hold ?? false });
  }

  get cueContext(): CueContext | null {
    return this.#cueQueue.active ? this.#cueContext : null;
  }

  /** End the cue on air and give the program back to the rotation. */
  cancelCue(): void {
    // Cancelling finishes the queue, which resumes the rotation.
    this.#cueQueue.cancel();
  }

  /** Lineup auto-advance: with hold on, each cue stays up until next/previous/cancel. */
  setCueHold(hold: boolean): void {
    this.#cueQueue.setHold(hold);
  }

  nextCue(): void {
    this.#cueQueue.next();
  }

  previousCue(): void {
    this.#cueQueue.previous();
  }

  #cueSources: ReadonlyMap<string, string> = new Map();
  #cuePhotos: ReadonlyMap<string, string> = new Map();
  #cueContext: CueContext | null = null;

  #step(pool: PoolRotation, direction: 1 | -1): void {
    const machine = pool.machine;
    if (!this.#active || !machine || pool.exhausted || !this.#panelIdFor(pool)) return;
    // Only a cue covering this pool's panel gives way.
    if (this.#cueQueue.active && pool.held) this.#cueQueue.cancel();
    this.#clearImageTimer(pool);
    const event = machine.request(direction);
    if (!event || event.type === 'stopped') {
      this.#poolExhausted(pool);
      return;
    }
    this.#dispatchMedia(pool, event);
  }

  #poolList(): PoolRotation[] {
    return [this.#pools[1], this.#pools[2]];
  }

  #resetPool(id: MediaPool, set: MediaSet, tokenBase = 0): void {
    const pool = this.#pools[id];
    this.#clearImageTimer(pool);
    pool.machine?.stop();
    pool.set = set;
    pool.machine = new MediaPlaybackMachine(set, tokenBase);
    pool.mediaToken = tokenBase;
    pool.held = false;
    pool.exhausted = false;
  }

  #stopPools(): void {
    for (const pool of this.#poolList()) {
      this.#clearImageTimer(pool);
      pool.machine?.stop();
      pool.machine = null;
      pool.held = false;
      pool.exhausted = false;
    }
  }

  /**
   * The panel (or legacy zone) a pool plays in. Legacy layouts have only the
   * program zone, which belongs to Media 1.
   */
  #panelIdFor(pool: PoolRotation): string | undefined {
    const settings = this.#settings;
    if (!settings) return undefined;
    if (settings.screen)
      return settings.screen.panels.find((panel) => panel.content.kind === pool.kind)?.id;
    return pool.id === 1 ? (zoneIdForRole(settings.layout, 'program') ?? undefined) : undefined;
  }

  /** The pool playing in a panel; an untargeted event belongs to Media 1. */
  #poolForTarget(targetId?: string): PoolRotation | undefined {
    if (!targetId) return this.#pools[1];
    return this.#poolList().find((pool) => this.#panelIdFor(pool) === targetId);
  }

  #reportPosition(pool: PoolRotation, position: number, total: number, item?: MediaItem): void {
    if (pool.id === 1) this.#handlers.onPosition(position, total, item);
    else this.#handlers.onMedia2Position?.(position, total, item);
  }

  /** Media 1 running out ends output; Media 2 running out stops only Media 2. */
  #poolExhausted(pool: PoolRotation): void {
    if (pool.id === 1) {
      this.stop('exhausted');
      return;
    }
    this.#exhaustPool(pool);
  }

  #exhaustPool(pool: PoolRotation): void {
    this.#clearImageTimer(pool);
    pool.machine?.stop();
    pool.exhausted = true;
    pool.held = false;
    this.#handlers.onWarning('Media 2 has no playable items left, so it stopped.');
    this.#reportPosition(pool, 0, 0);
  }

  #dispatchMedia(pool: PoolRotation, event: MediaPlaybackEvent): void {
    if (event.type !== 'request' || !this.#settings || this.#editing) return;
    const targetId = this.#panelIdFor(pool);
    if (!targetId) return;
    const onScreen = Boolean(this.#settings.screen);
    pool.mediaToken = event.token;
    const request: BackgroundMediaMessage = {
      token: event.token,
      sessionToken: this.#sessionToken,
      ...(onScreen ? { panelId: targetId } : { zoneId: targetId }),
      src: this.#mediaUrl(event.item.path),
      type: event.item.type,
      sizing: this.#settings.imageSizing,
      transition: this.#settings.transition,
      fadeMs: CROSSFADE_MS,
      // Media 2 is always silent; the program's sound is Media 1's.
      muted: pool.id === 2,
      // A video that is the only playable item left would just start over.
      ...(event.item.type === 'video' && this.#repeatsItself(pool, event.index)
        ? { loop: true }
        : {}),
    };
    const sessionToken = this.#sessionToken;
    void this.#bus.emit(EVENT_BACKGROUND, request).catch(() => {
      if (this.#active && this.#sessionToken === sessionToken && pool.mediaToken === event.token)
        this.stop('display-lost');
    });
    if (onScreen || pool.id !== 1) return;
    for (const zone of layoutZones(this.#settings.layout).filter((item) => item.role === 'media')) {
      void this.#bus
        .emit(EVENT_BACKGROUND, {
          ...request,
          zoneId: zone.id,
          muted: true,
        })
        .catch(() => undefined);
    }
  }

  /** True when the rotation's next item after `index` is `index` again. */
  #repeatsItself(pool: PoolRotation, index: number): boolean {
    const skip = pool.machine?.state.skip ?? new Set<string>();
    return stepMediaIndex(pool.set.items, index, 1, skip) === index;
  }

  #onReady(token: number, ok: boolean, targetId?: string, sessionToken?: number): void {
    if (!this.#active || this.#editing || !this.#settings || sessionToken !== this.#sessionToken)
      return;
    const pool = this.#poolForTarget(targetId);
    if (!pool) return;
    if (
      this.#initialMediaWaiter?.sessionToken === sessionToken &&
      this.#initialMediaWaiter.token === token
    ) {
      const waiter = this.#initialMediaWaiter;
      this.#initialMediaWaiter = null;
      window.clearTimeout(waiter.timeout);
      waiter.resolve(ok);
    }
    const machine = pool.machine;
    if (!machine || pool.exhausted) return;
    const event = ok ? machine.ready(token) : machine.failed(token);
    if (event?.type === 'wait-image') {
      // Only this pool's own timer: a cue's hold timer must survive a late
      // background result, and a pool never advances under a cue covering it.
      this.#clearImageTimer(pool);
      if (pool.held) return;
      pool.imageTimer = window.setTimeout(() => {
        pool.imageTimer = null;
        if (pool.held) return;
        const next = machine.imageTimerFired(event.index);
        if (next?.type === 'request') this.#dispatchMedia(pool, next);
        else if (next?.type === 'stopped') this.#poolExhausted(pool);
      }, event.durationMs);
    } else if (event?.type === 'failed') {
      this.#handlers.onWarning(
        `Skipped ${event.path.split(/[\\/]/).pop() ?? 'media'} because it could not play.`,
      );
      const next = machine.request(1);
      if (next?.type === 'request') this.#dispatchMedia(pool, next);
      else this.#poolExhausted(pool);
    }
    if (event?.type === 'wait-image' || (event === null && machine.state.currentIndex >= 0)) {
      const state = machine.state;
      this.#reportPosition(
        pool,
        state.currentIndex + 1,
        pool.set.items.length,
        pool.set.items[state.currentIndex],
      );
    }
  }

  #onPlayback(event: PlaybackEvent): void {
    if (
      !this.#active ||
      this.#editing ||
      !this.#settings ||
      event.sessionToken !== this.#sessionToken
    )
      return;
    // A cue's own video may play in either media panel (or full screen), so
    // its token is matched before routing to a pool.
    if (
      this.#pendingCueResolve &&
      (event.event === 'ended' || event.event === 'failed') &&
      event.token === this.#cueToken
    ) {
      if (event.event === 'ended' && this.#held) {
        // Held: the last frame stays up until the operator moves on.
        this.#held.ended = true;
        return;
      }
      this.#held = null;
      const resolve = this.#pendingCueResolve;
      this.#pendingCueResolve = null;
      resolve(event.event === 'ended');
      return;
    }
    const pool = this.#poolForTarget(event.panelId ?? event.zoneId);
    const machine = pool?.machine;
    if (!pool || !machine || pool.exhausted || pool.held) return;
    if (event.token !== pool.mediaToken) return;
    if (event.event !== 'ended' && event.event !== 'failed') return;
    const item = pool.set.items[machine.state.currentIndex];
    if (!item || item.type !== 'video') return;
    if (event.event === 'failed') {
      const failed = machine.failed(event.token);
      if (failed?.type === 'failed') {
        const next = machine.request(1);
        if (next?.type === 'request') this.#dispatchMedia(pool, next);
        else this.#poolExhausted(pool);
      }
      return;
    }
    const next = machine.videoEnded(machine.state.currentIndex);
    if (next?.type === 'request') this.#dispatchMedia(pool, next);
    else if (next?.type === 'stopped') this.#poolExhausted(pool);
  }

  /** The cue on air is being held: a card with no timer, or a video that ended. */
  #held: { holdMs: number | null; ended: boolean } | null = null;

  #releaseHeldCue(): void {
    const held = this.#held;
    if (!held || !this.#pendingCueResolve) return;
    this.#held = null;
    if (held.ended) {
      const finish = this.#pendingCueResolve;
      this.#pendingCueResolve = null;
      finish(true);
    } else if (held.holdMs !== null) {
      this.#cueTimer = window.setTimeout(
        () => {
          this.#cueTimer = null;
          const finish = this.#pendingCueResolve;
          this.#pendingCueResolve = null;
          finish?.(true);
        },
        Math.max(250, held.holdMs),
      );
    }
  }

  async #runCue(cue: Cue, hold = false): Promise<boolean> {
    if (!this.#active) return false;
    this.#held = null;
    this.#clearCueTimer();
    this.#holdPoolsFor(cue);
    this.#cueToken += 1;
    const token = this.#cueToken;
    const source =
      cue.type === 'video' || cue.type === 'image'
        ? (this.#cueSources.get(cue.path) ?? this.#mediaUrl(cue.path))
        : null;
    if (source === '') {
      // The host has not granted this file (or it is gone): the renderer would
      // wait forever for a source, so fail now and let fallback or skip run.
      return false;
    }
    const message: CueMessage = {
      cue,
      token,
      sessionToken: this.#sessionToken,
      ...(this.#settings?.screen?.cueTargetPanelId
        ? { panelId: this.#settings.screen.cueTargetPanelId }
        : {}),
      ...(source ? { src: source } : {}),
      ...(cue.type === 'player-card' && cue.photo?.path
        ? { photoSrc: this.#cuePhotos.get(cue.photo.path) ?? this.#mediaUrl(cue.photo.path) }
        : {}),
    };
    // On air from the moment it is sent: a cancel while the message is still
    // in flight must still end it.
    this.#cueOnAir = token;
    const emitted = await this.#bus
      .emit(EVENT_CUE, message)
      .then(() => true)
      .catch(() => false);
    if (this.#cueToken !== token || !this.#cueQueue.active || !this.#active) return false;
    if (!emitted) {
      this.#endCueOnAir();
      this.#resumeBackground();
      return false;
    }
    if (this.#cueToken !== token || !this.#cueQueue.active) return false;
    const holdMs =
      cue.type === 'video'
        ? null
        : cue.type === 'player-card' || cue.type === 'image'
          ? cue.holdMs
          : 1000;
    return new Promise<boolean>((resolve) => {
      this.#pendingCueResolve = resolve;
      if (hold) {
        this.#held = { holdMs, ended: false };
        return;
      }
      if (holdMs !== null) {
        this.#cueTimer = window.setTimeout(
          () => {
            this.#cueTimer = null;
            const finish = this.#pendingCueResolve;
            this.#pendingCueResolve = null;
            finish?.(true);
          },
          Math.max(250, holdMs),
        );
      }
    }).finally(() => {
      if (this.#cueToken !== token) return;
      this.#pendingCueResolve = null;
      // No end message here. The cue stays up until the next one has a frame to
      // replace it with (or the sequence ends, see onFinished), and the rotation
      // resumes only then: a background request landing in the cue's panel would
      // tear down the next cue's video.
    });
  }

  /** The pools a cue covers: every pool for a full-board cue, else the cue panel's pool. */
  #poolsCoveredBy(cue: Cue): PoolRotation[] {
    if (cue.target === 'full-board') return this.#poolList();
    const screen = this.#settings?.screen;
    // Legacy layouts and untargeted Screens play program cues over Media 1.
    if (!screen?.cueTargetPanelId) return [this.#pools[1]];
    const kind = screen.panels.find((panel) => panel.id === screen.cueTargetPanelId)?.content.kind;
    return this.#poolList().filter((pool) => pool.kind === kind);
  }

  /** Hold exactly the pools this cue covers; a pool no longer covered plays on. */
  #holdPoolsFor(cue: Cue): void {
    const covered = new Set(this.#poolsCoveredBy(cue));
    for (const pool of this.#poolList()) {
      if (covered.has(pool)) {
        pool.held = true;
        this.#clearImageTimer(pool);
      } else if (pool.held) {
        this.#releasePool(pool);
      }
    }
  }

  #releasePool(pool: PoolRotation): void {
    pool.held = false;
    if (!this.#active || !this.#settings || !pool.machine || pool.exhausted) return;
    const event = pool.machine.replayCurrent();
    if (event?.type === 'request') this.#dispatchMedia(pool, event);
  }

  /** The cue sequence ended: each pool it held replays its current item. */
  #resumeBackground(): void {
    for (const pool of this.#poolList()) if (pool.held) this.#releasePool(pool);
  }

  #cancelCuePresentation(): void {
    this.#clearCueTimer();
    this.#held = null;
    this.#cueToken += 1;
    const resolve = this.#pendingCueResolve;
    this.#pendingCueResolve = null;
    if (resolve) resolve(false);
    // Not ended on the renderer here: Next and Previous follow with the next
    // cue, which replaces this one without a blank gap. A sequence that really
    // ends reports it through onFinished.
  }

  /** Tell the renderer the sequence is over, so the last cue gives way. */
  #endCueOnAir(): void {
    const cueToken = this.#cueOnAir;
    if (cueToken === null) return;
    this.#cueOnAir = null;
    void this.#bus
      .emit(EVENT_CUE_END, { sessionToken: this.#sessionToken, cueToken })
      .catch(() => undefined);
  }

  #clearImageTimer(pool: PoolRotation): void {
    if (pool.imageTimer !== null) {
      window.clearTimeout(pool.imageTimer);
      pool.imageTimer = null;
    }
  }

  #clearCueTimer(): void {
    if (this.#cueTimer !== null) {
      window.clearTimeout(this.#cueTimer);
      this.#cueTimer = null;
    }
  }

  #clearTimer(): void {
    for (const pool of this.#poolList()) this.#clearImageTimer(pool);
    this.#clearCueTimer();
  }

  #applyLayout(layout: LayoutNode, preserveCue = false): void {
    if (this.#settings) this.#settings = { ...this.#settings, layout };
    if (!this.#active || this.#editing) return;
    void this.#bus.emit(EVENT_LAYOUT, { layout }).catch(() => undefined);
    if (preserveCue) return;
    const pool = this.#pools[1];
    const current = pool.machine?.replayCurrent();
    if (current?.type === 'request') this.#dispatchMedia(pool, current);
  }

  #cancelEditFrame(): void {
    if (this.#editFrame !== null) {
      if (typeof window.cancelAnimationFrame === 'function')
        window.cancelAnimationFrame(this.#editFrame);
      else window.clearTimeout(this.#editFrame);
      this.#editFrame = null;
    }
    this.#pendingEditMessage = null;
  }

  #cleanupFailedStart(): void {
    this.#cueQueue.cancel(false);
    this.#editing = false;
    this.#cancelEditFrame();
    this.#cancelCuePresentation();
    this.#cueOnAir = null;
    this.#clearTimer();
    this.#stopPools();
    this.#settings = null;
    this.#active = false;
    this.#finishScreenWait(false);
    this.#finishInitialMediaWait(false);
    void this.#bus.emit(EVENT_CLEAR, { sessionToken: this.#sessionToken }).catch(() => undefined);
  }

  #onPresentationReady(message: ReadyMessage): void {
    if (!message || typeof message.token !== 'number') return;
    if (message.token !== this.#readyWaiter?.token) return;
    this.#finishReadyWait(true);
  }

  #onScreenReady(message: ScreenReadyMessage): void {
    const waiter = this.#screenWaiter;
    if (!waiter || message.sessionToken !== waiter.sessionToken) return;
    const mounted = new Set(message.panelIds);
    if ([...waiter.expectedPanelIds].some((id) => !mounted.has(id))) return;
    this.#finishScreenWait(true);
  }

  #waitForScreen(sessionToken: number, panelIds: readonly string[]): Promise<boolean> {
    this.#finishScreenWait(false);
    return new Promise((resolve) => {
      const timeout = window.setTimeout(() => {
        if (this.#screenWaiter?.sessionToken === sessionToken) this.#finishScreenWait(false);
      }, SCREEN_READY_TIMEOUT_MS);
      this.#screenWaiter = {
        sessionToken,
        expectedPanelIds: new Set(panelIds),
        resolve,
        timeout,
      };
    });
  }

  #finishScreenWait(ready: boolean): void {
    const waiter = this.#screenWaiter;
    if (!waiter) return;
    this.#screenWaiter = null;
    window.clearTimeout(waiter.timeout);
    waiter.resolve(ready);
  }

  #waitForInitialMedia(sessionToken: number, token: number): Promise<boolean> {
    this.#finishInitialMediaWait(false);
    return new Promise((resolve) => {
      const timeout = window.setTimeout(() => {
        if (
          this.#initialMediaWaiter?.sessionToken === sessionToken &&
          this.#initialMediaWaiter.token === token
        )
          this.#finishInitialMediaWait(false);
      }, INITIAL_CONTENT_TIMEOUT_MS);
      this.#initialMediaWaiter = { sessionToken, token, resolve, timeout };
    });
  }

  #finishInitialMediaWait(ready: boolean): void {
    const waiter = this.#initialMediaWaiter;
    if (!waiter) return;
    this.#initialMediaWaiter = null;
    window.clearTimeout(waiter.timeout);
    waiter.resolve(ready);
  }

  #finishReadyWait(ready: boolean): void {
    const waiter = this.#readyWaiter;
    if (!waiter) return;
    this.#readyWaiter = null;
    window.clearTimeout(waiter.timeout);
    window.clearInterval(waiter.retry);
    waiter.resolve(ready);
  }

  #waitForPresentation(): Promise<boolean> {
    const token = ++this.#readyAttempt;
    return new Promise((resolve) => {
      const timeout = window.setTimeout(() => {
        if (this.#readyWaiter?.token === token) this.#finishReadyWait(false);
      }, READY_TIMEOUT_MS);
      const retry = window.setInterval(() => {
        if (this.#readyWaiter?.token !== token) return;
        void this.#bus.emit(EVENT_READY_REQUEST, { token }).catch(() => undefined);
      }, READY_RETRY_MS);
      this.#readyWaiter = { token, resolve, timeout, retry };
      void this.#bus.emit(EVENT_READY_REQUEST, { token }).catch(() => undefined);
    });
  }
}
