/**
 * Dumb, event-driven output renderer.
 *
 * The controller decides what a cue means, which player is next, how stats are
 * calculated and when media advances.  This window only lays out zones and
 * renders the display-ready commands it receives.
 */

import type { EventBus } from './app/native.js';
import { hostBus, hostKind } from './app/hosts/detect.js';
import { renderScoreboard } from './app/scoreboard-ui.js';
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
  Cue,
  LayoutNode,
  PanelContent,
  ScreenPanel,
  VolleyballScoreState,
  ZoneRole,
} from './core/domain.js';
import type { BoardRow as LegacyBoardRow } from './core/lineup.js';
import { legacyLayoutToTree, safeAreaForRect, zoneRoleLabel } from './core/layouts.js';

type LayerName = 'a' | 'b';

interface ZoneRenderer {
  root: HTMLDivElement;
  role: ZoneRole;
  contentKind: PanelContent['kind'] | 'legacy';
  images: Record<LayerName, HTMLImageElement>;
  visible: LayerName;
  video: HTMLVideoElement | null;
  videoToken: number | null;
  board: HTMLElement | null;
  cueCard: HTMLElement | null;
}

const layoutRoot = document.getElementById('layout-root') as HTMLDivElement;
const fullCue = document.getElementById('full-cue') as HTMLDivElement;
const editPreview = document.getElementById('edit-preview') as HTMLDivElement;
let zones = new Map<string, ZoneRenderer>();
let latestSessionToken = 0;
let latestToken = 0;
let latestCueToken = 0;
let retiredTimer: number | null = null;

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
    board: null,
    cueCard: null,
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
    latestToken = 0;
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

function retireImage(image: HTMLImageElement): void {
  image.removeAttribute('src');
  image.classList.remove('visible');
}

function stopVideo(renderer: ZoneRenderer): void {
  const video = renderer.video;
  if (!video) return;
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.remove();
  renderer.video = null;
  renderer.videoToken = null;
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
  if (
    sessionToken < latestSessionToken ||
    (sessionToken === latestSessionToken && request.token < latestToken)
  )
    return false;
  latestSessionToken = sessionToken;
  latestToken = request.token;
  return true;
}

function requestIsCurrent(request: BackgroundMediaMessage): boolean {
  return (request.sessionToken ?? 0) === latestSessionToken && request.token === latestToken;
}

async function showImage(request: BackgroundMediaMessage): Promise<void> {
  const renderer = rendererForRequest(request);
  if (!renderer) return;
  if (!acceptRequest(request)) return;
  stopVideo(renderer);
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
    sendPlayback({
      token: request.token,
      event: 'failed',
      ok: false,
      ...(request.zoneId ? { zoneId: request.zoneId } : {}),
      ...(request.panelId ? { panelId: request.panelId } : {}),
      ...(request.sessionToken === undefined ? {} : { sessionToken: request.sessionToken }),
    });
    return;
  }
  if (!requestIsCurrent(request)) {
    retireImage(image);
    return;
  }
  const duration = request.transition === 'crossfade' ? request.fadeMs : 0;
  image.style.transitionDuration = `${duration}ms`;
  previous.style.transitionDuration = `${duration}ms`;
  void image.offsetWidth;
  image.classList.add('visible');
  previous.classList.remove('visible');
  const retired = renderer.visible;
  renderer.visible = target;
  if (retiredTimer !== null) window.clearTimeout(retiredTimer);
  retiredTimer = window.setTimeout(() => {
    retiredTimer = null;
    if (renderer.visible !== retired) retireImage(renderer.images[retired]);
  }, duration + 60);
  sendResult(request, true);
  sendPlayback({
    token: request.token,
    event: 'ready',
    ok: true,
    ...(request.zoneId ? { zoneId: request.zoneId } : {}),
    ...(request.panelId ? { panelId: request.panelId } : {}),
    ...(request.sessionToken === undefined ? {} : { sessionToken: request.sessionToken }),
  });
}

function showVideo(
  request: BackgroundMediaMessage,
  fullTarget: HTMLElement | null = null,
  trackBackgroundToken = true,
): void {
  const renderer = fullTarget ? null : rendererForRequest(request);
  const host = fullTarget ?? renderer?.root;
  if (!host || (trackBackgroundToken && !acceptRequest(request))) return;
  if (renderer) {
    stopVideo(renderer);
    for (const image of Object.values(renderer.images)) retireImage(image);
  }
  const video = document.createElement('video');
  video.className = `video-layer ${request.sizing}`;
  video.muted = request.muted ?? renderer?.role !== 'program';
  video.autoplay = true;
  video.controls = false;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = request.src;
  host.append(video);
  if (renderer) {
    renderer.video = video;
    renderer.videoToken = request.token;
  }
  let finished = false;
  let readyTimer: number | null = null;
  const fail = () => {
    if (finished) return;
    finished = true;
    if (readyTimer !== null) window.clearTimeout(readyTimer);
    readyTimer = null;
    sendResult(request, false);
    sendPlayback({
      token: request.token,
      event: 'failed',
      ok: false,
      ...(request.zoneId ? { zoneId: request.zoneId } : {}),
      ...(request.panelId ? { panelId: request.panelId } : {}),
      ...(request.sessionToken === undefined ? {} : { sessionToken: request.sessionToken }),
    });
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    if (renderer?.video === video) renderer.video = null;
  };
  readyTimer = window.setTimeout(() => fail(), 8000);
  video.addEventListener(
    'canplay',
    () => {
      if (finished) return;
      if (readyTimer !== null) window.clearTimeout(readyTimer);
      readyTimer = null;
      void video
        .play()
        .then(() => {
          if (finished) return;
          video.classList.add('visible');
          sendResult(request, true);
          sendPlayback({
            token: request.token,
            event: 'ready',
            ok: true,
            ...(request.zoneId ? { zoneId: request.zoneId } : {}),
            ...(request.panelId ? { panelId: request.panelId } : {}),
            ...(request.sessionToken === undefined ? {} : { sessionToken: request.sessionToken }),
          });
          sendPlayback({
            token: request.token,
            event: 'started',
            ok: true,
            ...(request.zoneId ? { zoneId: request.zoneId } : {}),
            ...(request.panelId ? { panelId: request.panelId } : {}),
            ...(request.sessionToken === undefined ? {} : { sessionToken: request.sessionToken }),
          });
        })
        .catch(fail);
    },
    { once: true },
  );
  video.addEventListener('ended', () => {
    if (finished) return;
    finished = true;
    if (readyTimer !== null) window.clearTimeout(readyTimer);
    readyTimer = null;
    sendPlayback({
      token: request.token,
      event: 'ended',
      ok: true,
      ...(request.zoneId ? { zoneId: request.zoneId } : {}),
      ...(request.panelId ? { panelId: request.panelId } : {}),
      ...(request.sessionToken === undefined ? {} : { sessionToken: request.sessionToken }),
    });
  });
  video.addEventListener('error', fail, { once: true });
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

function renderScore(renderer: ZoneRenderer, score: VolleyballScoreState): void {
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

function makeCard(cue: Extract<Cue, { type: 'player-card' }>, photoSrc?: string): HTMLElement {
  const card = document.createElement('section');
  card.className = 'player-card';
  if (!photoSrc) card.classList.add('no-photo');
  const number = document.createElement('p');
  number.className = 'player-number';
  number.textContent = cue.number ? `#${cue.number}` : '';
  const copy = document.createElement('div');
  copy.className = 'player-copy';
  const name = document.createElement('h1');
  name.className = 'player-name';
  name.textContent = cue.name;
  const position = document.createElement('p');
  position.className = 'player-position';
  position.textContent = cue.position;
  copy.append(name, position);
  const stats = document.createElement('div');
  stats.className = 'player-stats';
  for (const stat of cue.stats.slice(0, 4)) {
    const item = document.createElement('div');
    item.className = 'player-stat';
    const value = document.createElement('span');
    value.className = 'player-stat-value';
    value.textContent = stat.value;
    const label = document.createElement('span');
    label.className = 'player-stat-label';
    label.textContent = stat.label;
    item.append(value, label);
    stats.append(item);
  }
  if (photoSrc) {
    const photo = document.createElement('img');
    photo.className = 'player-photo';
    photo.alt = '';
    photo.src = photoSrc;
    photo.addEventListener('error', () => photo.remove(), { once: true });
    card.append(photo);
  }
  card.append(number, copy, stats);
  return card;
}

function applyCardMode(card: HTMLElement, host: HTMLElement): void {
  const rect = host.getBoundingClientRect();
  const ratio = rect.width / Math.max(1, rect.height);
  card.classList.toggle('wide', host.classList.contains('wide') || ratio > 2.3);
  card.classList.toggle(
    'tall',
    host.classList.contains('tall') || 1 / Math.max(ratio, 0.01) > 1.25,
  );
}

function renderCue(message: CueMessage): void {
  const sessionToken = message.sessionToken ?? 0;
  if (sessionToken < latestSessionToken) return;
  if (sessionToken > latestSessionToken) {
    latestSessionToken = sessionToken;
    latestToken = 0;
  }
  if (typeof message.token === 'number') {
    if (message.token < latestCueToken) return;
    latestCueToken = message.token;
  }
  const cue = message.cue;
  const targetRenderer = message.panelId ? zones.get(message.panelId) : programRenderer();
  if (cue.target === 'full-board') {
    for (const renderer of zones.values()) stopVideo(renderer);
  } else {
    const renderer = targetRenderer;
    if (renderer) stopVideo(renderer);
  }
  if (cue.type === 'player-card') {
    const card = makeCard(cue, message.photoSrc);
    applyCardMode(
      card,
      cue.target === 'full-board' ? fullCue : (targetRenderer?.root ?? layoutRoot),
    );
    if (cue.target === 'full-board') {
      clearElementMedia(fullCue);
      fullCue.replaceChildren(card);
      fullCue.hidden = false;
    } else {
      const renderer = targetRenderer;
      if (!renderer) return;
      renderer.cueCard?.remove();
      renderer.cueCard = card;
      renderer.root.append(card);
    }
    return;
  }
  if (cue.type === 'image' && message.src) {
    const image = document.createElement('img');
    image.className = 'cue-image fit';
    image.alt = '';
    image.src = message.src;
    image.addEventListener('error', () => image.remove(), { once: true });
    if (cue.target === 'full-board') {
      clearElementMedia(fullCue);
      fullCue.replaceChildren(image);
      fullCue.hidden = false;
    } else {
      const renderer = targetRenderer;
      if (!renderer) return;
      renderer.cueCard?.remove();
      renderer.cueCard = image;
      renderer.root.append(image);
    }
    return;
  }
  if (cue.type === 'video' && message.src) {
    if (cue.target === 'full-board') {
      clearElementMedia(fullCue);
      fullCue.replaceChildren();
      fullCue.hidden = false;
      showVideo(
        {
          token: message.token ?? latestToken + 1,
          ...(message.sessionToken === undefined ? {} : { sessionToken: message.sessionToken }),
          src: message.src,
          type: 'video',
          sizing: 'fit',
          transition: 'none',
          fadeMs: 0,
          muted: false,
          ...(message.panelId ? { panelId: message.panelId } : {}),
        },
        fullCue,
        false,
      );
    } else {
      showVideo(
        {
          token: message.token ?? latestToken + 1,
          ...(message.sessionToken === undefined ? {} : { sessionToken: message.sessionToken }),
          src: message.src,
          type: 'video',
          sizing: 'fit',
          transition: 'none',
          fadeMs: 0,
          muted: false,
          ...(message.panelId ? { panelId: message.panelId } : {}),
        },
        undefined,
        false,
      );
    }
  }
}

function endCue(message?: CueEndMessage): void {
  if ((message?.sessionToken ?? 0) !== latestSessionToken) return;
  if (message?.cueToken !== undefined && message.cueToken !== latestCueToken) return;
  fullCue.hidden = true;
  clearElementMedia(fullCue);
  fullCue.replaceChildren();
  for (const renderer of zones.values()) {
    renderer.cueCard?.remove();
    renderer.cueCard = null;
  }
}

function clear(message?: ClearMessage): void {
  const sessionToken = message?.sessionToken ?? 0;
  if (sessionToken < latestSessionToken) return;
  latestSessionToken = sessionToken;
  latestToken += 1;
  if (retiredTimer !== null) window.clearTimeout(retiredTimer);
  retiredTimer = null;
  for (const renderer of zones.values()) {
    stopVideo(renderer);
    for (const image of Object.values(renderer.images)) retireImage(image);
    renderer.cueCard?.remove();
    renderer.cueCard = null;
    renderer.board?.replaceChildren();
  }
  endCue({ sessionToken, cueToken: latestCueToken });
  endEditPreview();
}

let mediaQueue: Promise<void> = Promise.resolve();

function queueMedia(request: BackgroundMediaMessage): void {
  mediaQueue = mediaQueue
    .then(() =>
      request.type === 'video' ? (showVideo(request), Promise.resolve()) : showImage(request),
    )
    .catch(() => undefined);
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
  // The Wails host reveals only after confirming placement; the Tauri host
  // keeps the whole window hidden until then, so there is nothing to wait for.
  const concealment = document.documentElement.classList;
  if (hostKind() !== 'wails') concealment.remove('concealed');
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
