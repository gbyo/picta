/**
 * Dumb, event-driven output renderer.
 *
 * The controller decides what a cue means, which player is next, how stats are
 * calculated and when media advances.  This window only lays out zones and
 * renders the display-ready commands it receives.
 */

import type { EventBus } from './app/native.js';
import { hostBus } from './app/hosts/detect.js';
import { renderScoreboard } from './app/scoreboard-ui.js';
import { applyCardMode, fitPlayerCard, makeCard } from './app/player-card-ui.js';
import {
  EVENT_BACKGROUND,
  EVENT_BOARD,
  EVENT_CLEAR,
  EVENT_CUE,
  EVENT_CUE_END,
  EVENT_KEY,
  EVENT_LAYOUT,
  EVENT_SCREEN,
  EVENT_SCREEN_READY,
  EVENT_SCORE,
  EVENT_LAYOUT_EDIT_BEGIN,
  EVENT_LAYOUT_EDIT_END,
  EVENT_LAYOUT_EDIT_UPDATE,
  EVENT_PLAYBACK,
  EVENT_PRESENT_CONCEAL,
  EVENT_PRESENT_REVEAL,
  EVENT_READY,
  EVENT_READY_REQUEST,
  EVENT_RESULT,
  EVENT_SHOW,
  EVENT_THEME,
  EVENT_TAKEOVER,
  EVENT_TAKEOVER_END,
  type BackgroundMediaMessage,
  type BoardMessage,
  type ClearMessage,
  type CueEndMessage,
  type CueMessage,
  type LayoutMessage,
  type LayoutEditPreviewMessage,
  type PlaybackEvent,
  type ReadyRequest,
  type ScreenMessage,
  type ScoreMessage,
  type ShowRequest,
  type ThemeMessage,
  type TakeoverRequest,
} from './app/events.js';
import type {
  BoardData,
  LayoutNode,
  PanelContent,
  ScreenPanel,
  ScoreState,
  ZoneRole,
} from './core/domain.js';
import type { BoardRow as LegacyBoardRow } from './core/lineup.js';
import { legacyLayoutToTree, safeAreaForRect, zoneRoleLabel } from './core/layouts.js';

type LayerName = 'a' | 'b';

/** A video that is loading behind the content still on screen. */
interface PendingVideo {
  video: HTMLVideoElement;
  kind: VideoKind;
  /** Abandon the load: the content on screen is left exactly as it is. */
  cancel(): void;
}

type VideoKind = 'background' | 'cue';

/**
 * Where one video plays: a panel, or the full-screen cue layer. `video` is the
 * one the audience is looking at; `pending` is its replacement, still loading
 * out of sight. A replacement only takes over once it has a frame to show, so
 * there is never a moment with nothing on screen.
 */
interface VideoSlot {
  video: HTMLVideoElement | null;
  videoToken: number | null;
  videoKind: VideoKind | null;
  pending: PendingVideo | null;
}

interface ZoneRenderer extends VideoSlot {
  root: HTMLDivElement;
  role: ZoneRole;
  contentKind: PanelContent['kind'] | 'legacy';
  images: Record<LayerName, HTMLImageElement>;
  visible: LayerName;
  board: HTMLElement | null;
  cueCard: HTMLElement | null;
  /** Retires this renderer's previous image layer after a crossfade. */
  retiredTimer: number | null;
}

const layoutRoot = document.getElementById('layout-root') as HTMLDivElement;
const fullCue = document.getElementById('full-cue') as HTMLDivElement;
const editPreview = document.getElementById('edit-preview') as HTMLDivElement;
let zones = new Map<string, ZoneRenderer>();
/** The full-screen cue layer plays its videos through the same hand-over. */
const fullSlot: VideoSlot = { video: null, videoToken: null, videoKind: null, pending: null };
/**
 * How long the outgoing video and image layers stay under the new video after
 * it takes over, so a late-compositing first frame never shows a gap.
 */
const HANDOVER_GRACE_MS = 120;
/** A video that has not painted a frame by now takes over anyway. */
const FIRST_FRAME_WAIT_MS = 300;
let latestSessionToken = 0;
/**
 * The newest background request per target (`panelId ?? zoneId`). Media 1 and
 * Media 2 play in different panels at the same time, so a request for one
 * panel must never make another panel's decoding image stale.
 */
let latestTokens = new Map<string, number>();
let latestCueToken = 0;

function requestKey(request: { panelId?: string; zoneId?: string }): string {
  return request.panelId ?? request.zoneId ?? '';
}

function latestTokenFor(key: string): number {
  return latestTokens.get(key) ?? 0;
}

function clearElementMedia(element: HTMLElement): void {
  for (const video of [...element.querySelectorAll('video')]) {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
}

function other(layer: LayerName): LayerName {
  return layer === 'a' ? 'b' : 'a';
}

function setZoneMetrics(root: HTMLDivElement): void {
  const update = () => {
    const rect = root.getBoundingClientRect();
    root.style.setProperty('--zone-width', `${Math.max(1, rect.width)}px`);
    root.style.setProperty('--zone-height', `${Math.max(1, rect.height)}px`);
    root.style.setProperty('--zone-min', `${Math.max(1, Math.min(rect.width, rect.height))}px`);
    root.classList.toggle('wide', rect.width / Math.max(1, rect.height) > 2.3);
    root.classList.toggle('tall', rect.height / Math.max(1, rect.width) > 1.25);
  };
  update();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(update).observe(root);
  else window.addEventListener('resize', update);
}

function createZone(
  id: string,
  role: ZoneRole,
  contentKind: PanelContent['kind'] | 'legacy' = 'legacy',
): ZoneRenderer {
  const root = document.createElement('div');
  root.className = `layout-zone zone-${role}`;
  root.dataset['zoneId'] = id;
  const imageA = document.createElement('img');
  const imageB = document.createElement('img');
  for (const image of [imageA, imageB]) {
    image.className = 'media-layer fit';
    image.alt = '';
    image.decoding = 'async';
    image.setAttribute('aria-hidden', 'true');
  }
  imageA.classList.add('visible');
  root.append(imageA, imageB);
  const renderer: ZoneRenderer = {
    root,
    role,
    contentKind,
    images: { a: imageA, b: imageB },
    visible: 'a',
    video: null,
    videoToken: null,
    videoKind: null,
    pending: null,
    board: null,
    cueCard: null,
    retiredTimer: null,
  };
  if (role === 'live-board' || contentKind === 'score' || contentKind === 'stats') {
    const shell = document.createElement('section');
    shell.className = 'board-shell';
    shell.setAttribute('aria-hidden', 'true');
    renderer.board = shell;
    root.append(shell);
  }
  setZoneMetrics(root);
  return renderer;
}

function roleForContent(content: PanelContent): ZoneRole {
  if (content.kind === 'media') return 'program';
  // Media 2 is a secondary rotation: programRenderer() must still find Media 1.
  if (content.kind === 'media2') return 'media';
  if (content.kind === 'score' || content.kind === 'stats') return 'live-board';
  return 'blank';
}

function positionPanel(renderer: ZoneRenderer, panel: ScreenPanel): void {
  renderer.root.className = `layout-zone panel panel-${panel.content.kind}`;
  renderer.root.dataset['panelId'] = panel.id;
  renderer.root.style.position = 'absolute';
  renderer.root.style.left = `${panel.rect.x * 100}%`;
  renderer.root.style.top = `${panel.rect.y * 100}%`;
  renderer.root.style.width = `${panel.rect.width * 100}%`;
  renderer.root.style.height = `${panel.rect.height * 100}%`;
}

function setScreen(message: ScreenMessage): void {
  if (message.sessionToken < latestSessionToken) return;
  if (message.sessionToken > latestSessionToken) {
    latestSessionToken = message.sessionToken;
    latestTokens = new Map();
    latestCueToken = 0;
  }
  const previous = zones;
  const next = new Map<string, ZoneRenderer>();
  layoutRoot.className = 'screen-layout';
  for (const panel of message.screen.panels) {
    const existing = previous.get(panel.id);
    const renderer =
      existing && existing.contentKind === panel.content.kind
        ? existing
        : createZone(panel.id, roleForContent(panel.content), panel.content.kind);
    positionPanel(renderer, panel);
    next.set(panel.id, renderer);
    // append() moves an existing media host without reconstructing its video.
    layoutRoot.append(renderer.root);
  }
  for (const [id, renderer] of previous) {
    if (next.has(id) && next.get(id) === renderer) continue;
    stopVideo(renderer);
    clearRetiredTimer(renderer);
    for (const image of Object.values(renderer.images)) retireImage(image);
    renderer.root.remove();
  }
  zones = next;
  // Reply now, not on the next animation frame: Go Live mounts the Screen while
  // this window is still hidden, and WebKit never runs frames for a hidden window.
  const panelIds = message.screen.panels
    .filter((panel) => zones.get(panel.id)?.root.isConnected)
    .map((panel) => panel.id);
  void bus.emit(EVENT_SCREEN_READY, { sessionToken: message.sessionToken, panelIds });
}

function createNode(node: LayoutNode): HTMLElement {
  if (node.type === 'zone') {
    const renderer = createZone(node.id, node.role);
    zones.set(node.id, renderer);
    return renderer.root;
  }
  const split = document.createElement('div');
  split.className = `layout-split ${node.direction}`;
  const first = document.createElement('div');
  const second = document.createElement('div');
  first.className = 'layout-child';
  second.className = 'layout-child';
  const ratio = Math.max(0.1, Math.min(0.9, node.ratio));
  first.style.flex = `${ratio} 1 0`;
  second.style.flex = `${1 - ratio} 1 0`;
  first.append(createNode(node.first));
  second.append(createNode(node.second));
  split.append(first, second);
  return split;
}

function setLayout(message: LayoutMessage): void {
  const incoming =
    typeof message.layout === 'string' ? legacyLayoutToTree(message.layout) : message.layout;
  for (const renderer of zones.values()) {
    stopVideo(renderer);
    clearRetiredTimer(renderer);
    for (const image of Object.values(renderer.images)) retireImage(image);
    renderer.cueCard?.remove();
    renderer.cueCard = null;
    renderer.board?.replaceChildren();
  }
  zones = new Map();
  layoutRoot.replaceChildren(createNode(incoming));
}

function programRenderer(): ZoneRenderer | undefined {
  return [...zones.values()].find((renderer) => renderer.role === 'program');
}

function boardRenderer(): ZoneRenderer | undefined {
  return [...zones.values()].find(
    (renderer) => renderer.contentKind === 'stats' || renderer.contentKind === 'legacy',
  );
}

function scoreRenderer(): ZoneRenderer | undefined {
  return [...zones.values()].find((renderer) => renderer.contentKind === 'score');
}

function rendererForZone(zoneId?: string): ZoneRenderer | undefined {
  return (zoneId ? zones.get(zoneId) : undefined) ?? programRenderer();
}

function rendererForRequest(request: BackgroundMediaMessage): ZoneRenderer | undefined {
  return (
    (request.panelId ? zones.get(request.panelId) : undefined) ?? rendererForZone(request.zoneId)
  );
}

function renderEditPreview(message: LayoutEditPreviewMessage): void {
  editPreview.replaceChildren();
  editPreview.hidden = false;
  const width = Math.max(1, message.outputWidth);
  const height = Math.max(1, message.outputHeight);
  for (const zone of message.zones) {
    const element = document.createElement('div');
    element.className = `edit-zone edit-role-${zone.role}`;
    if (zone.id === message.selectedZoneId) element.classList.add('selected');
    element.style.left = `${(zone.x / width) * 100}%`;
    element.style.top = `${(zone.y / height) * 100}%`;
    element.style.width = `${(zone.width / width) * 100}%`;
    element.style.height = `${(zone.height / height) * 100}%`;
    const label = document.createElement('span');
    label.className = 'edit-zone-label';
    // Operators calibrate a physical wall; internal zone ids are not their job.
    label.textContent = `ZONE ${zone.number}\n${zoneRoleLabel(zone.role).toUpperCase()}\n${zone.width} × ${zone.height}\n${zone.sharePercent}%`;
    element.append(label);
    // A tiled wall needs one safe area per screen, not one per canvas.
    if (message.showSafeAreas) {
      const safe = document.createElement('div');
      safe.className = 'edit-safe-area';
      const inset = safeAreaForRect(zone);
      safe.style.left = `${((inset.x - zone.x) / Math.max(1, zone.width)) * 100}%`;
      safe.style.top = `${((inset.y - zone.y) / Math.max(1, zone.height)) * 100}%`;
      safe.style.width = `${(inset.width / Math.max(1, zone.width)) * 100}%`;
      safe.style.height = `${(inset.height / Math.max(1, zone.height)) * 100}%`;
      element.append(safe);
    }
    editPreview.append(element);
  }
}

function endEditPreview(): void {
  editPreview.hidden = true;
  editPreview.replaceChildren();
}

function setTheme(message: ThemeMessage): void {
  const background =
    message.background === 'primary'
      ? message.primary
      : message.background === 'secondary'
        ? message.secondary
        : '#000000';
  for (const element of [layoutRoot, fullCue]) {
    element.style.setProperty('--output-background', background);
    element.style.setProperty('--board-primary', message.primary);
    element.style.setProperty('--board-secondary', message.secondary);
    element.style.setProperty('--board-foreground', message.foreground);
    element.style.setProperty('--card-primary', message.primary);
    element.style.setProperty('--card-foreground', message.foreground);
    element.style.background = background;
  }
}

function clearRetiredTimer(renderer: ZoneRenderer): void {
  if (renderer.retiredTimer !== null) window.clearTimeout(renderer.retiredTimer);
  renderer.retiredTimer = null;
}

function retireImage(image: HTMLImageElement): void {
  image.removeAttribute('src');
  image.classList.remove('visible');
}

function releaseVideo(video: HTMLVideoElement): void {
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.remove();
}

/** Abandon a video that is still loading; what is on screen stays. */
function cancelPending(slot: VideoSlot): void {
  const pending = slot.pending;
  slot.pending = null;
  pending?.cancel();
}

/** A cue is on the slot (playing or loading), so the rotation must not touch it. */
function cueOwns(slot: VideoSlot): boolean {
  return slot.videoKind === 'cue' || slot.pending?.kind === 'cue';
}

/** Remove the video on screen and anything loading to replace it. */
function stopVideo(slot: VideoSlot): void {
  cancelPending(slot);
  const video = slot.video;
  slot.video = null;
  slot.videoToken = null;
  slot.videoKind = null;
  if (video) releaseVideo(video);
}

function sendResult(request: BackgroundMediaMessage, ok: boolean): void {
  void bus.emit(EVENT_RESULT, {
    token: request.token,
    ok,
    ...(request.zoneId ? { zoneId: request.zoneId } : {}),
    ...(request.panelId ? { panelId: request.panelId } : {}),
    ...(request.sessionToken === undefined ? {} : { sessionToken: request.sessionToken }),
  });
}

function sendPlayback(event: PlaybackEvent): void {
  void bus.emit(EVENT_PLAYBACK, event);
}

function acceptRequest(request: BackgroundMediaMessage): boolean {
  const sessionToken = request.sessionToken ?? 0;
  const key = requestKey(request);
  if (
    sessionToken < latestSessionToken ||
    (sessionToken === latestSessionToken && request.token < latestTokenFor(key))
  )
    return false;
  if (sessionToken > latestSessionToken) {
    latestSessionToken = sessionToken;
    latestTokens = new Map();
  }
  latestTokens.set(key, request.token);
  return true;
}

function requestIsCurrent(request: BackgroundMediaMessage): boolean {
  return (
    (request.sessionToken ?? 0) === latestSessionToken &&
    request.token === latestTokenFor(requestKey(request))
  );
}

function targetFields(request: BackgroundMediaMessage) {
  return {
    ...(request.zoneId ? { zoneId: request.zoneId } : {}),
    ...(request.panelId ? { panelId: request.panelId } : {}),
    ...(request.sessionToken === undefined ? {} : { sessionToken: request.sessionToken }),
  };
}

async function showImage(request: BackgroundMediaMessage): Promise<void> {
  const renderer = rendererForRequest(request);
  if (!renderer) return;
  if (!acceptRequest(request)) return;
  // A rotation video still loading for this panel is superseded, but the video
  // on screen stays until the image has decoded: tearing it down first leaves
  // the panel blank for the whole decode.
  if (renderer.pending?.kind === 'background') cancelPending(renderer);
  const target = other(renderer.visible);
  const image = renderer.images[target];
  const previous = renderer.images[renderer.visible];
  image.className = `media-layer ${request.sizing}`;
  image.style.transitionDuration = '0ms';
  image.src = request.src;
  try {
    await image.decode();
  } catch {
    retireImage(image);
    sendResult(request, false);
    sendPlayback({ token: request.token, event: 'failed', ok: false, ...targetFields(request) });
    return;
  }
  // A cue that took the panel while this decoded keeps it: the image is late.
  if (!requestIsCurrent(request) || cueOwns(renderer)) {
    retireImage(image);
    return;
  }
  // The video sits above the image layers, so it has to go the moment the image
  // appears; fading the image in under nothing would dip to black.
  const hadVideo = renderer.video !== null;
  const duration = request.transition === 'crossfade' && !hadVideo ? request.fadeMs : 0;
  image.style.transitionDuration = `${duration}ms`;
  previous.style.transitionDuration = `${duration}ms`;
  void image.offsetWidth;
  image.classList.add('visible');
  previous.classList.remove('visible');
  stopVideo(renderer);
  const retired = renderer.visible;
  renderer.visible = target;
  clearRetiredTimer(renderer);
  renderer.retiredTimer = window.setTimeout(() => {
    renderer.retiredTimer = null;
    if (renderer.visible !== retired) retireImage(renderer.images[retired]);
  }, duration + 60);
  sendResult(request, true);
  sendPlayback({ token: request.token, event: 'ready', ok: true, ...targetFields(request) });
}

/** Resolves once the video has painted a frame (or after a short wait). */
function firstFramePainted(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    if (typeof video.requestVideoFrameCallback !== 'function') {
      resolve();
      return;
    }
    const timer = window.setTimeout(resolve, FIRST_FRAME_WAIT_MS);
    video.requestVideoFrameCallback(() => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

interface VideoPlayOptions {
  kind: VideoKind;
  defaultMuted: boolean;
  /** False once something newer has replaced this request. */
  isCurrent(): boolean;
  /**
   * Runs at the instant the new video replaces the old content, so everything
   * the new video covers is retired in the same frame, never earlier.
   */
  onCommit?(video: HTMLVideoElement, outgoing: HTMLVideoElement | null): void;
}

/**
 * Play `request` in `slot`. The new video loads hidden on top of whatever is
 * showing and takes over only once it is playing with a frame painted; if it
 * never gets there (error, timeout, superseded) the old content was never
 * touched. The old video is stopped and removed a moment after the hand-over.
 */
function playVideo(
  slot: VideoSlot,
  host: HTMLElement,
  request: BackgroundMediaMessage,
  options: VideoPlayOptions,
): void {
  cancelPending(slot);
  const video = document.createElement('video');
  video.className = `video-layer ${request.sizing}`;
  video.muted = request.muted ?? options.defaultMuted;
  // A rotation that would only replay this video loops it in the element, so
  // the loop point never tears anything down.
  video.loop = request.loop === true;
  video.autoplay = true;
  video.controls = false;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = request.src;
  host.append(video);
  let done = false;
  let readyTimer: number | null = null;
  const stopTimer = () => {
    if (readyTimer !== null) window.clearTimeout(readyTimer);
    readyTimer = null;
  };
  const pending: PendingVideo = {
    video,
    kind: options.kind,
    cancel: () => {
      done = true;
      stopTimer();
      releaseVideo(video);
    },
  };
  slot.pending = pending;
  const fail = () => {
    if (done) return;
    done = true;
    stopTimer();
    sendResult(request, false);
    sendPlayback({ token: request.token, event: 'failed', ok: false, ...targetFields(request) });
    if (slot.pending === pending) slot.pending = null;
    // Only a video that never took over leaves the screen untouched; one that
    // was already playing is the picture, so it goes.
    if (slot.video === video) {
      slot.video = null;
      slot.videoToken = null;
      slot.videoKind = null;
    }
    releaseVideo(video);
  };
  const commit = () => {
    if (done) return;
    if (slot.pending !== pending || !options.isCurrent()) {
      slot.pending = null;
      pending.cancel();
      return;
    }
    slot.pending = null;
    const outgoing = slot.video;
    slot.video = video;
    slot.videoToken = request.token;
    slot.videoKind = options.kind;
    options.onCommit?.(video, outgoing);
    video.classList.add('visible');
    if (outgoing) {
      outgoing.pause();
      window.setTimeout(() => releaseVideo(outgoing), HANDOVER_GRACE_MS);
    }
    sendResult(request, true);
    sendPlayback({ token: request.token, event: 'ready', ok: true, ...targetFields(request) });
    sendPlayback({ token: request.token, event: 'started', ok: true, ...targetFields(request) });
  };
  readyTimer = window.setTimeout(() => fail(), 8000);
  video.addEventListener(
    'canplay',
    () => {
      if (done) return;
      stopTimer();
      void video
        .play()
        .then(() => firstFramePainted(video))
        .then(commit)
        .catch(fail);
    },
    { once: true },
  );
  video.addEventListener('ended', () => {
    // Only the video on screen ends a request; a replaced one is just noise.
    if (done || slot.video !== video) return;
    done = true;
    sendPlayback({ token: request.token, event: 'ended', ok: true, ...targetFields(request) });
  });
  video.addEventListener('error', fail, { once: true });
}

/** A rotation video for a panel. */
function showVideo(request: BackgroundMediaMessage): void {
  const renderer = rendererForRequest(request);
  if (!renderer || !acceptRequest(request) || cueOwns(renderer)) return;
  playVideo(renderer, renderer.root, request, {
    kind: 'background',
    defaultMuted: renderer.role !== 'program',
    isCurrent: () => requestIsCurrent(request) && !cueOwns(renderer),
    onCommit: (video) => {
      // The images beneath are covered now; clear them once the video has been
      // on top for a moment (unless an image has taken the panel back since).
      window.setTimeout(() => {
        if (renderer.video !== video) return;
        clearRetiredTimer(renderer);
        for (const image of Object.values(renderer.images)) retireImage(image);
      }, HANDOVER_GRACE_MS);
    },
  });
}

function renderBoard(renderer: ZoneRenderer, data: BoardData): void {
  const shell = renderer.board;
  if (!shell) return;
  shell.replaceChildren();
  const table = document.createElement('table');
  table.className = 'board-table';
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const [className, label] of [
    ['number', ''],
    ['name', ''],
    ...data.columns.map((column) => ['stat', column.shortLabel]),
  ] as [string, string][]) {
    const cell = document.createElement('th');
    cell.className = className;
    cell.textContent = label;
    headRow.append(cell);
  }
  head.append(headRow);
  const body = document.createElement('tbody');
  for (const row of data.rows) {
    const tr = document.createElement('tr');
    const cells: [string, string][] = [
      ['number', row.number],
      ['name', row.name],
      ...(row.values.map((value) => ['stat', value]) as [string, string][]),
    ];
    for (const [className, value] of cells) {
      const cell = document.createElement('td');
      cell.className = className;
      cell.textContent = value;
      tr.append(cell);
    }
    body.append(tr);
  }
  table.append(head, body);
  shell.append(table);
  if (data.rows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'board-empty';
    empty.textContent = '';
    shell.append(empty);
  }
}

function renderScore(renderer: ZoneRenderer, score: ScoreState): void {
  const shell = renderer.board;
  if (!shell) return;
  shell.className = 'scoreboard-shell';
  renderScoreboard(shell, score);
}

function legacyBoard(rows: LegacyBoardRow[]): BoardData {
  return {
    columns: [
      { id: 'kills', shortLabel: 'K', label: 'Kills' },
      { id: 'assists', shortLabel: 'A', label: 'Assists' },
      { id: 'digs', shortLabel: 'D', label: 'Digs' },
      { id: 'blocks', shortLabel: 'B', label: 'Blocks' },
    ],
    rows: rows.map((row, index) => ({
      playerId: `legacy-${index}`,
      number: row.number,
      name: row.name,
      values: [row.kills, row.assists, row.digs, row.blocks],
    })),
  };
}

function renderCue(message: CueMessage): void {
  const sessionToken = message.sessionToken ?? 0;
  if (sessionToken < latestSessionToken) return;
  if (sessionToken > latestSessionToken) {
    latestSessionToken = sessionToken;
    latestTokens = new Map();
  }
  if (typeof message.token === 'number') {
    if (message.token < latestCueToken) return;
    latestCueToken = message.token;
  }
  const cue = message.cue;
  const fullBoard = cue.target === 'full-board';
  const targetRenderer = message.panelId ? zones.get(message.panelId) : programRenderer();
  // The cue's own slot: where a card, image or video of this cue lives.
  const keep: ZoneRenderer | 'full' | undefined = fullBoard ? 'full' : targetRenderer;
  if (cue.type === 'video' && message.src) {
    // Nothing is torn down yet: the previous cue (or the rotation) stays on
    // screen until this video has a frame, then it is retired in the same frame.
    if (!keep) return;
    const request: BackgroundMediaMessage = {
      token: message.token ?? latestCueToken + 1,
      ...(message.sessionToken === undefined ? {} : { sessionToken: message.sessionToken }),
      src: message.src,
      type: 'video',
      sizing: 'fit',
      transition: 'none',
      fadeMs: 0,
      muted: false,
      ...(message.panelId ? { panelId: message.panelId } : {}),
    };
    const isCurrent = () =>
      (message.sessionToken ?? 0) === latestSessionToken &&
      (message.token === undefined || message.token === latestCueToken);
    if (keep === 'full') {
      playVideo(fullSlot, fullCue, request, {
        kind: 'cue',
        defaultMuted: false,
        isCurrent,
        onCommit: (video, outgoing) => {
          for (const child of [...fullCue.children])
            if (child !== video && child !== outgoing) child.remove();
          fullCue.hidden = false;
          clearCueLeftovers('full');
        },
      });
    } else {
      playVideo(keep, keep.root, request, {
        kind: 'cue',
        defaultMuted: false,
        isCurrent,
        onCommit: () => {
          keep.cueCard?.remove();
          keep.cueCard = null;
          clearCueLeftovers(keep);
        },
      });
    }
    return;
  }
  // A card or image replaces what was on air at once, in the same frame.
  if (keep) clearCueLeftovers(keep);
  if (keep && keep !== 'full') stopVideo(keep);
  if (keep === 'full') {
    stopVideo(fullSlot);
    clearElementMedia(fullCue);
  }
  if (cue.type === 'player-card') {
    const card = makeCard(cue, message.photoSrc);
    applyCardMode(card, fullBoard ? fullCue : (targetRenderer?.root ?? layoutRoot));
    if (fullBoard) {
      fullCue.replaceChildren(card);
      fullCue.hidden = false;
      fitPlayerCard(card);
      return;
    } else {
      const renderer = targetRenderer;
      if (!renderer) return;
      renderer.cueCard?.remove();
      renderer.cueCard = card;
      renderer.root.append(card);
    }
    fitPlayerCard(card);
    return;
  }
  if (cue.type === 'image' && message.src) {
    const image = document.createElement('img');
    image.className = 'cue-image fit';
    image.alt = '';
    image.src = message.src;
    image.addEventListener('error', () => image.remove(), { once: true });
    if (fullBoard) {
      fullCue.replaceChildren(image);
      fullCue.hidden = false;
    } else {
      const renderer = targetRenderer;
      if (!renderer) return;
      renderer.cueCard?.remove();
      renderer.cueCard = image;
      renderer.root.append(image);
    }
  }
}

/**
 * Cues of one sequence follow each other without an end message between them,
 * so whatever the previous cue left behind in another place goes when the next
 * one takes over: the full-screen layer, other panels' cards, cue videos.
 */
function clearCueLeftovers(keep: ZoneRenderer | 'full'): void {
  if (keep !== 'full') {
    stopVideo(fullSlot);
    clearElementMedia(fullCue);
    fullCue.hidden = true;
    fullCue.replaceChildren();
  }
  for (const renderer of zones.values()) {
    if (renderer === keep) continue;
    renderer.cueCard?.remove();
    renderer.cueCard = null;
    // A full-screen cue covers every panel, so their sound stops too.
    if (keep === 'full' || renderer.videoKind === 'cue') stopVideo(renderer);
  }
}

function endCue(message?: CueEndMessage): void {
  if ((message?.sessionToken ?? 0) !== latestSessionToken) return;
  if (message?.cueToken !== undefined && message.cueToken !== latestCueToken) return;
  fullCue.hidden = true;
  stopVideo(fullSlot);
  clearElementMedia(fullCue);
  fullCue.replaceChildren();
  for (const renderer of zones.values()) {
    renderer.cueCard?.remove();
    renderer.cueCard = null;
    if (renderer.pending?.kind === 'cue') cancelPending(renderer);
    // A cue video that finished or was cancelled stays as the last picture until
    // the rotation's next item replaces it; it just no longer owns the panel.
    if (renderer.videoKind === 'cue') renderer.videoKind = 'background';
  }
}

function clear(message?: ClearMessage): void {
  const sessionToken = message?.sessionToken ?? 0;
  if (sessionToken < latestSessionToken) return;
  if (sessionToken > latestSessionToken) {
    latestSessionToken = sessionToken;
    latestTokens = new Map();
  } else {
    // Same session (a Layout edit preview): every in-flight request for any
    // panel becomes stale, so a decode finishing after the clear cannot
    // bring its image back.
    for (const [key, token] of latestTokens) latestTokens.set(key, token + 1);
  }
  for (const renderer of zones.values()) {
    clearRetiredTimer(renderer);
    stopVideo(renderer);
    for (const image of Object.values(renderer.images)) retireImage(image);
    renderer.cueCard?.remove();
    renderer.cueCard = null;
    renderer.board?.replaceChildren();
  }
  endCue({ sessionToken, cueToken: latestCueToken });
  endEditPreview();
}

/** One queue per target panel, so Media 2 decoding never delays Media 1. */
const mediaQueues = new Map<string, Promise<void>>();

function queueMedia(request: BackgroundMediaMessage): void {
  const key = requestKey(request);
  const queued = (mediaQueues.get(key) ?? Promise.resolve())
    .then(() =>
      request.type === 'video' ? (showVideo(request), Promise.resolve()) : showImage(request),
    )
    .catch(() => undefined);
  mediaQueues.set(key, queued);
  void queued.then(() => {
    if (mediaQueues.get(key) === queued) mediaQueues.delete(key);
  });
}

window.addEventListener('keydown', (event) => {
  const keys = ['ArrowLeft', 'ArrowRight', ' ', 'Escape'];
  if (!keys.includes(event.key)) return;
  event.preventDefault();
  void bus.emit(EVENT_KEY, { key: event.key });
});

window.addEventListener('contextmenu', (event) => event.preventDefault());

/** The host's message channel to the controller. Inert until `main` connects it. */
let bus: EventBus = { emit: async () => undefined, listen: async () => () => undefined };

async function main(): Promise<void> {
  const host = await hostBus();
  if (!host) return;
  bus = host;
  // The window stays concealed (black) until the host confirms it is on the
  // chosen display and reveals it.
  const concealment = document.documentElement.classList;
  await bus.listen(EVENT_PRESENT_REVEAL, () => concealment.remove('concealed'));
  await bus.listen(EVENT_PRESENT_CONCEAL, () => concealment.add('concealed'));
  await bus.listen<ShowRequest>(EVENT_SHOW, (payload) => queueMedia({ ...payload, type: 'image' }));
  await bus.listen<BackgroundMediaMessage>(EVENT_BACKGROUND, (payload) => queueMedia(payload));
  await bus.listen<ClearMessage>(EVENT_CLEAR, (payload) => clear(payload));
  await bus.listen<LayoutMessage>(EVENT_LAYOUT, (payload) => setLayout(payload));
  await bus.listen<ScreenMessage>(EVENT_SCREEN, (payload) => setScreen(payload));
  await bus.listen<LayoutEditPreviewMessage>(EVENT_LAYOUT_EDIT_BEGIN, (payload) =>
    renderEditPreview(payload),
  );
  await bus.listen<LayoutEditPreviewMessage>(EVENT_LAYOUT_EDIT_UPDATE, (payload) =>
    renderEditPreview(payload),
  );
  await bus.listen(EVENT_LAYOUT_EDIT_END, () => endEditPreview());
  await bus.listen<ThemeMessage>(EVENT_THEME, (payload) => setTheme(payload));
  await bus.listen<BoardMessage>(EVENT_BOARD, (payload) => {
    const data = payload.data ?? legacyBoard(payload.rows ?? []);
    const board = boardRenderer();
    if (board) renderBoard(board, data);
  });
  await bus.listen<ScoreMessage>(EVENT_SCORE, (payload) => {
    if (payload.sessionToken !== latestSessionToken) return;
    const renderer = scoreRenderer();
    if (renderer) renderScore(renderer, payload.data);
  });
  await bus.listen<CueMessage>(EVENT_CUE, (payload) => renderCue(payload));
  await bus.listen<CueEndMessage>(EVENT_CUE_END, (payload) => endCue(payload));
  // Compatibility with the v1 controller while the app migrates old shows.
  await bus.listen<TakeoverRequest>(EVENT_TAKEOVER, (payload) => {
    const request = payload;
    renderCue({
      cue: {
        type: 'player-card',
        playerId: `legacy-${request.number}-${request.name}`,
        target: 'program',
        holdMs: 9000,
        number: request.number,
        name: request.name,
        position: request.position,
        stats: request.stats,
      },
    });
  });
  await bus.listen(EVENT_TAKEOVER_END, () =>
    endCue({ sessionToken: latestSessionToken, cueToken: latestCueToken }),
  );
  await bus.listen<ReadyRequest>(EVENT_READY_REQUEST, (payload) => {
    if (typeof payload?.token !== 'number') return;
    void bus.emit(EVENT_READY, { token: payload.token });
  });
  // Kept for the older Playback adapter. OutputController uses the correlated
  // request/response handshake above, so this uncorrelated startup notice can
  // never satisfy a later start by accident.
  await bus.emit(EVENT_READY, { token: 0 });
}

void main();
