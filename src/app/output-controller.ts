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
  #set: MediaSet = {
    version: 1,
    name: 'Inline Media',
    items: [],
    transition: 'crossfade',
    imageSizing: 'fit',
    imageDurationSeconds: 10,
  };
  #settings: OutputSettings | null = null;
  #machine: MediaPlaybackMachine | null = null;
  #imageTimer: number | null = null;
  #cueToken = 1000000;
  #pendingCueResolve: ((played: boolean) => void) | null = null;
  #cueTimer: number | null = null;
  #mediaToken = 0;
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
        onFinished: () => this.#resumeBackground(this.#machine?.state.currentIndex ?? -1),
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
    this.#set = {
      ...set,
      // Missing resources are controller state, not a renderer concern.
      items: set.items.filter((item) => !item.missing),
    };
    this.#settings = settings;
    this.#machine = new MediaPlaybackMachine(this.#set);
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
    const hasMediaPanel = settings.screen
      ? settings.screen.panels.some((panel) => panel.content.kind === 'media')
      : true;
    if (this.#set.items.length === 0 || !hasMediaPanel) {
      this.#handlers.onPosition(0, 0);
      return true;
    }
    const request = this.#machine.start();
    if (!request || request.type !== 'request') {
      this.#lastBeginFailure = 'no-usable-media';
      this.stop('exhausted');
      return false;
    }
    const initialReadyPromise = settings.screen
      ? this.#waitForInitialMedia(sessionToken, request.token)
      : null;
    if (initialReadyPromise) this.#handlers.onStage?.('initial-media');
    this.#dispatchMedia(request);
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
    if (!this.#active && !this.#cueQueue.active && !this.#readyWaiter && !this.#machine) return;
    this.#sessionToken += 1;
    this.resetReady();
    this.#finishScreenWait(false);
    this.#finishInitialMediaWait(false);
    this.#cueQueue.cancel(false);
    this.#editing = false;
    this.#cancelEditFrame();
    this.#cancelCuePresentation();
    this.#clearTimer();
    this.#machine?.stop();
    this.#machine = null;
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
    this.#clearTimer();
    this.#machine?.stop();
    this.#machine = null;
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
    this.#machine?.pause();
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
    const resumed = this.#machine?.resume();
    if (resumed?.type === 'request') this.#dispatchMedia(resumed);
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
    const previousMedia = this.#settings.screen?.panels.find(
      (panel) => panel.content.kind === 'media',
    )?.id;
    const nextMedia = screen.panels.find((panel) => panel.content.kind === 'media')?.id;
    const mediaHostChanged = previousMedia !== nextMedia;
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
    if (mediaHostChanged) {
      this.#clearTimer();
      this.#machine?.pause();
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
        if (nextMedia && this.#set.items.length > 0 && !this.#machine?.state.active) {
          const request = this.#machine?.resume();
          if (request) this.#dispatchMedia(request);
        }
      })
      .catch(() => this.#handlers.onWarning('The Layout could not be switched.'));
  }

  next(): void {
    this.#step(1);
  }

  /** Make a rotation item current. Ignored for unknown, missing or skipped items. */
  jumpTo(itemId: string): void {
    if (!this.#active || !this.#machine) return;
    if (
      this.#settings?.screen &&
      !this.#settings.screen.panels.some((panel) => panel.content.kind === 'media')
    )
      return;
    const index = this.#set.items.findIndex((item) => item.id === itemId);
    if (index < 0) return;
    const event = this.#machine.jump(index);
    if (!event) return;
    if (this.#cueQueue.active) this.#cueQueue.cancel();
    this.#clearTimer();
    this.#dispatchMedia(event);
  }

  /** Ids of rotation items this run will actually attempt, in order. */
  get playableItemIds(): string[] {
    const skip = this.#machine?.state.skip ?? new Set<string>();
    return this.#set.items.filter((item) => !skip.has(item.path)).map((item) => item.id);
  }

  previous(): void {
    this.#step(-1);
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

  #step(direction: 1 | -1): void {
    if (!this.#active || !this.#machine) return;
    if (
      this.#settings?.screen &&
      !this.#settings.screen.panels.some((panel) => panel.content.kind === 'media')
    )
      return;
    if (this.#cueQueue.active) this.#cueQueue.cancel();
    this.#clearTimer();
    const event = this.#machine.request(direction);
    if (!event || event.type === 'stopped') {
      this.stop('exhausted');
      return;
    }
    this.#dispatchMedia(event);
  }

  #dispatchMedia(event: MediaPlaybackEvent): void {
    if (event.type !== 'request' || !this.#settings || this.#editing) return;
    const mediaPanelId = this.#settings.screen?.panels.find(
      (panel) => panel.content.kind === 'media',
    )?.id;
    if (this.#settings.screen && !mediaPanelId) return;
    const programZoneId = mediaPanelId ?? zoneIdForRole(this.#settings.layout, 'program');
    if (!programZoneId) return;
    this.#mediaToken = event.token;
    const request: BackgroundMediaMessage = {
      token: event.token,
      sessionToken: this.#sessionToken,
      ...(mediaPanelId ? { panelId: mediaPanelId } : { zoneId: programZoneId }),
      src: this.#mediaUrl(event.item.path),
      type: event.item.type,
      sizing: this.#settings.imageSizing,
      transition: this.#settings.transition,
      fadeMs: CROSSFADE_MS,
      muted: false,
    };
    const sessionToken = this.#sessionToken;
    void this.#bus.emit(EVENT_BACKGROUND, request).catch(() => {
      if (this.#active && this.#sessionToken === sessionToken && this.#mediaToken === event.token)
        this.stop('display-lost');
    });
    if (this.#settings.screen) return;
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

  #onReady(token: number, ok: boolean, targetId?: string, sessionToken?: number): void {
    if (!this.#active || this.#editing || !this.#settings || sessionToken !== this.#sessionToken)
      return;
    const programZoneId =
      this.#settings.screen?.panels.find((panel) => panel.content.kind === 'media')?.id ??
      zoneIdForRole(this.#settings.layout, 'program');
    if (targetId && targetId !== programZoneId) return;
    if (
      this.#initialMediaWaiter?.sessionToken === sessionToken &&
      this.#initialMediaWaiter.token === token
    ) {
      const waiter = this.#initialMediaWaiter;
      this.#initialMediaWaiter = null;
      window.clearTimeout(waiter.timeout);
      waiter.resolve(ok);
    }
    const machine = this.#machine;
    if (!machine) return;
    const event = ok ? machine.ready(token) : machine.failed(token);
    if (event?.type === 'wait-image') {
      // Only the rotation's own timer: a cue's hold timer must survive a late
      // background result, and the rotation never advances under a cue.
      this.#clearImageTimer();
      if (this.#cueQueue.active) return;
      this.#imageTimer = window.setTimeout(() => {
        this.#imageTimer = null;
        const next = machine.imageTimerFired(event.index);
        if (next?.type === 'request') this.#dispatchMedia(next);
      }, event.durationMs);
    } else if (event?.type === 'failed') {
      this.#handlers.onWarning(
        `Skipped ${event.path.split(/[\\/]/).pop() ?? 'media'} because it could not play.`,
      );
      const next = machine.request(1);
      if (next?.type === 'request') this.#dispatchMedia(next);
      else this.stop('exhausted');
    }
    if (event?.type === 'wait-image' || (event === null && machine.state.currentIndex >= 0)) {
      const state = machine.state;
      this.#handlers.onPosition(
        state.currentIndex + 1,
        this.#set.items.length,
        this.#set.items[state.currentIndex],
      );
    }
  }

  #onPlayback(event: PlaybackEvent): void {
    if (
      !this.#active ||
      !this.#machine ||
      this.#editing ||
      !this.#settings ||
      event.sessionToken !== this.#sessionToken
    )
      return;
    const programZoneId =
      this.#settings.screen?.panels.find((panel) => panel.content.kind === 'media')?.id ??
      zoneIdForRole(this.#settings.layout, 'program');
    const targetId = event.panelId ?? event.zoneId;
    if (targetId && targetId !== programZoneId) return;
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
    if (this.#cueQueue.active) return;
    if (event.token !== this.#mediaToken) return;
    if (event.event !== 'ended' && event.event !== 'failed') return;
    const item = this.#set.items[this.#machine.state.currentIndex];
    if (!item || item.type !== 'video') return;
    if (event.event === 'failed') {
      const failed = this.#machine.failed(event.token);
      if (failed?.type === 'failed') {
        const next = this.#machine.request(1);
        if (next?.type === 'request') this.#dispatchMedia(next);
        else this.stop('exhausted');
      }
      return;
    }
    const next = this.#machine.videoEnded(this.#machine.state.currentIndex);
    if (next?.type === 'request') this.#dispatchMedia(next);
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
    this.#clearTimer();
    const wasCurrent = this.#machine?.state.currentIndex ?? -1;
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
    const emitted = await this.#bus
      .emit(EVENT_CUE, message)
      .then(() => true)
      .catch(() => false);
    if (this.#cueToken !== token || !this.#cueQueue.active || !this.#active) return false;
    if (!emitted) {
      void this.#bus
        .emit(EVENT_CUE_END, {
          sessionToken: this.#sessionToken,
          cueToken: token,
        })
        .catch(() => undefined);
      this.#resumeBackground(wasCurrent);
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
      void this.#bus
        .emit(EVENT_CUE_END, {
          sessionToken: this.#sessionToken,
          cueToken: token,
        })
        .catch(() => undefined);
      // The rotation resumes when the whole sequence ends (onFinished), not
      // between cues: a background request landing in the cue's panel would
      // tear down the next cue's video.
    });
  }

  #resumeBackground(index: number): void {
    if (!this.#active || !this.#settings || !this.#machine || index < 0) return;
    const event = this.#machine.replayCurrent();
    if (event?.type === 'request') this.#dispatchMedia(event);
  }

  #cancelCuePresentation(): void {
    this.#clearTimer();
    this.#held = null;
    const dismissedToken = this.#cueToken;
    this.#cueToken += 1;
    const resolve = this.#pendingCueResolve;
    this.#pendingCueResolve = null;
    if (resolve) resolve(false);
    void this.#bus
      .emit(EVENT_CUE_END, {
        sessionToken: this.#sessionToken,
        cueToken: dismissedToken,
      })
      .catch(() => undefined);
  }

  #clearImageTimer(): void {
    if (this.#imageTimer !== null) {
      window.clearTimeout(this.#imageTimer);
      this.#imageTimer = null;
    }
  }

  #clearTimer(): void {
    this.#clearImageTimer();
    if (this.#cueTimer !== null) {
      window.clearTimeout(this.#cueTimer);
      this.#cueTimer = null;
    }
  }

  #applyLayout(layout: LayoutNode, preserveCue = false): void {
    if (this.#settings) this.#settings = { ...this.#settings, layout };
    if (!this.#active || this.#editing) return;
    void this.#bus.emit(EVENT_LAYOUT, { layout }).catch(() => undefined);
    if (preserveCue) return;
    const current = this.#machine?.replayCurrent();
    if (current?.type === 'request') this.#dispatchMedia(current);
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
    this.#clearTimer();
    this.#machine?.stop();
    this.#machine = null;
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
