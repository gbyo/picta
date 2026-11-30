/**
 * Visual fixture for choosing Layout splits: renders the production scoreboard
 * and player card CSS for each candidate split at scorer's-table aspect ratios.
 * Open /tests/fixtures/layouts.html on the dev server; never opens a display.
 * `?only=<split>`, `?ratio=16:9|4:1|8:1`, `?shown=<px>` and `?columns=<n>` narrow it down.
 */
import '../../src/present.css';
import { renderScoreboard } from '../../src/app/scoreboard-ui.js';
import { applyCardMode, fitPlayerCard, makeCard } from '../../src/app/player-card-ui.js';
import { defaultBasketballScore } from '../../src/core/basketball.js';
import { defaultVolleyballScore } from '../../src/core/score.js';
import type { ScoreState } from '../../src/core/domain.js';

const query = new URLSearchParams(location.search);
const canvasWidth = Number(query.get('width') ?? 1920);
/** On-page width of each rendered output; it is laid out at full size, then scaled. */
const shown = Number(query.get('shown') ?? 380);

/** Media share of the width; the score takes the rest. */
const SPLITS = [0.5, 0.65, 0.7, 0.75].filter(
  (split) => !query.get('only') || String(split) === query.get('only'),
);
const OUTPUTS = [
  { label: '16:9', ratio: 16 / 9 },
  { label: '4:1', ratio: 4 },
  { label: '8:1', ratio: 8 },
].filter((output) => !query.get('ratio') || output.label === query.get('ratio'));

function volleyball(): ScoreState {
  const score = {
    ...defaultVolleyballScore(),
    homePoints: 24,
    awayPoints: 22,
    homeSets: 2,
    awaySets: 1,
    setNumber: 4,
    serving: 'home' as const,
  };
  score.home = { name: 'NINETY SIX', primaryColor: '#0f6b46' };
  score.away = { name: 'BROOKLAND-CAYCE', primaryColor: '#9a1b2f' };
  return score;
}

function basketball(): ScoreState {
  return {
    ...defaultBasketballScore(
      { name: 'NINETY SIX', primaryColor: '#0f6b46' },
      { name: 'BROOKLAND-CAYCE', primaryColor: '#9a1b2f' },
    ),
    homePoints: 102,
    awayPoints: 99,
    period: 5,
    homeFouls: 6,
    awayFouls: 3,
    possession: 'away',
    homeTimeouts: 1,
  };
}

function panel(parent: HTMLElement, x: number, width: number): HTMLElement {
  const root = document.createElement('section');
  root.className = 'panel';
  Object.assign(root.style, {
    position: 'absolute',
    left: `${x * 100}%`,
    top: '0',
    width: `${width * 100}%`,
    height: '100%',
    containerType: 'size',
    overflow: 'hidden',
  });
  parent.append(root);
  // Layout size, not the scaled on-screen size.
  const rect = { width: root.offsetWidth, height: root.offsetHeight };
  root.style.setProperty('--zone-width', `${rect.width}px`);
  root.style.setProperty('--zone-height', `${rect.height}px`);
  root.style.setProperty('--zone-min', `${Math.min(rect.width, rect.height)}px`);
  root.classList.toggle('wide', rect.width / rect.height > 2.3);
  root.classList.toggle('tall', rect.height / rect.width > 1.25);
  return root;
}

const grid = document.getElementById('grid')!;
Object.assign(grid.style, {
  display: 'grid',
  gap: '14px',
  gridTemplateColumns: `repeat(${query.get('columns') ?? 2}, ${shown}px)`,
  padding: '12px',
  background: '#2a2d33',
  font: '12px system-ui',
  color: '#ddd',
});
document.body.style.margin = '0';

for (const split of SPLITS) {
  for (const output of OUTPUTS) {
    for (const [index, score] of [volleyball(), basketball()].entries()) {
      const figure = document.createElement('figure');
      figure.style.margin = '0';
      const caption = document.createElement('figcaption');
      caption.textContent = `media ${Math.round(split * 100)} / score ${Math.round((1 - split) * 100)} · ${output.label} · ${score.sport}${index === 0 ? ' · card' : ''}`;
      const scale = shown / canvasWidth;
      const frame = document.createElement('div');
      Object.assign(frame.style, {
        width: `${shown}px`,
        height: `${(canvasWidth / output.ratio) * scale}px`,
        overflow: 'hidden',
        marginTop: '4px',
      });
      const canvas = document.createElement('div');
      Object.assign(canvas.style, {
        position: 'relative',
        width: `${canvasWidth}px`,
        height: `${canvasWidth / output.ratio}px`,
        background: '#000',
        transform: `scale(${scale})`,
        transformOrigin: '0 0',
      });
      frame.append(canvas);
      figure.append(caption, frame);
      grid.append(figure);
      const media = panel(canvas, 0, split);
      media.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2433)';
      if (index === 0) {
        const card = makeCard({
          type: 'player-card',
          playerId: 'p',
          target: 'program',
          holdMs: 0,
          number: '12',
          name: 'Alexandria Montgomery-Washington',
          position: 'Outside Hitter',
          stats: [
            { label: 'K', value: '14' },
            { label: 'D', value: '9' },
            { label: 'SA', value: '3' },
          ],
        });
        applyCardMode(card, media);
        media.append(card);
        fitPlayerCard(card);
      }
      const scorePanel = panel(canvas, split, 1 - split);
      const shell = document.createElement('div');
      renderScoreboard(shell, score);
      scorePanel.append(shell);
    }
  }
}
