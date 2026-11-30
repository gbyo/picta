/**
 * The player card on the audience output. Shared by the output renderer and
 * the layout fixtures so both use the same markup.
 */
import type { Cue } from '../core/domain.js';

export function makeCard(
  cue: Extract<Cue, { type: 'player-card' }>,
  photoSrc?: string,
): HTMLElement {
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

export function applyCardMode(card: HTMLElement, host: HTMLElement): void {
  const rect = host.getBoundingClientRect();
  const ratio = rect.width / Math.max(1, rect.height);
  card.classList.toggle('wide', host.classList.contains('wide') || ratio > 2.3);
  card.classList.toggle(
    'tall',
    host.classList.contains('tall') || 1 / Math.max(ratio, 0.01) > 1.25,
  );
}

/** Below this the name is unreadable from the stands; break inside words instead. */
const MIN_NAME_PX = 18;
const MAX_NAME_LINES = 2;

function nameOverflows(name: HTMLElement): boolean {
  const lineHeight = parseFloat(getComputedStyle(name).lineHeight) || name.clientHeight;
  const tooWide = name.scrollWidth > name.clientWidth + 1;
  const tooTall = lineHeight > 0 && name.scrollHeight > lineHeight * MAX_NAME_LINES + 1;
  return tooWide || tooTall;
}

/**
 * Shrink a long name until it fits in two lines without breaking a word.
 * The stylesheet only wraps between words, so in a narrow panel a long
 * surname used to break letter by letter. Only when even the smallest size
 * cannot hold a single word does the name break inside it.
 * Call after the card is in the document; layout-free environments skip it.
 */
export function fitPlayerCard(card: HTMLElement): void {
  const name = card.querySelector<HTMLElement>('.player-name');
  if (!name || name.clientWidth === 0) return;
  name.style.removeProperty('font-size');
  name.classList.remove('break-anywhere');
  let size = parseFloat(getComputedStyle(name).fontSize);
  if (!Number.isFinite(size)) return;
  for (let step = 0; step < 24 && nameOverflows(name) && size > MIN_NAME_PX; step += 1) {
    size = Math.max(MIN_NAME_PX, size * 0.9);
    name.style.fontSize = `${size}px`;
  }
  if (nameOverflows(name)) name.classList.add('break-anywhere');
}
