// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { fitPlayerCard, makeCard } from '../src/app/player-card-ui.js';

/**
 * jsdom has no layout, so fake it: the name is 300 px wide, each line is
 * 1.0 × the font size tall, and text needs `chars × 0.6 × font size` px.
 * The longest word decides scrollWidth (CSS never breaks inside a word).
 */
function fakeLayout(name: HTMLElement, text: string, width = 300): void {
  const size = () => parseFloat(name.style.fontSize || '100');
  const longestWord = Math.max(...text.split(/[\s-]+/).map((word) => word.length));
  const lines = () => {
    let count = 1;
    let used = 0;
    for (const word of text.split(' ')) {
      const need = (word.length + (used ? 1 : 0)) * 0.6 * size();
      if (used && used + need > width) {
        count += 1;
        used = word.length * 0.6 * size();
      } else used += need;
    }
    return count;
  };
  Object.defineProperties(name, {
    clientWidth: { get: () => width },
    scrollWidth: { get: () => Math.max(width, longestWord * 0.6 * size()) },
    scrollHeight: { get: () => lines() * size() },
  });
}

function card(name: string): HTMLElement {
  const element = makeCard({
    type: 'player-card',
    playerId: 'p',
    target: 'program',
    holdMs: 0,
    number: '12',
    name,
    position: 'OH',
    stats: [],
  });
  document.body.append(element);
  return element;
}

beforeEach(() => {
  document.body.replaceChildren();
  const style = document.createElement('style');
  style.textContent = '.player-name { font-size: 100px; line-height: 100px; }';
  document.head.replaceChildren(style);
});

describe('player card name fitting', () => {
  it('shrinks a long name to two lines instead of breaking it inside a word', () => {
    const text = 'Alexandria Montgomery-Washington';
    const element = card(text);
    const name = element.querySelector<HTMLElement>('.player-name')!;
    fakeLayout(name, text);
    fitPlayerCard(element);
    const size = parseFloat(name.style.fontSize);
    expect(size).toBeLessThan(100);
    expect(size).toBeGreaterThanOrEqual(18);
    expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
    expect(name.classList.contains('break-anywhere')).toBe(false);
  });

  it('leaves a short name alone', () => {
    const element = card('Ana');
    const name = element.querySelector<HTMLElement>('.player-name')!;
    fakeLayout(name, 'Ana');
    fitPlayerCard(element);
    expect(name.style.fontSize).toBe('');
  });

  it('breaks inside a word only when even the smallest size cannot hold it', () => {
    const text = 'Wolfeschlegelsteinhausenbergerdorff';
    const element = card(text);
    const name = element.querySelector<HTMLElement>('.player-name')!;
    fakeLayout(name, text, 120);
    fitPlayerCard(element);
    expect(name.style.fontSize).toBe('18px');
    expect(name.classList.contains('break-anywhere')).toBe(true);
  });
});
