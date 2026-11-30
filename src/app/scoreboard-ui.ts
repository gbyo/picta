/** Identical score markup for the audience display and operator preview. */
import type { BasketballScoreState, ScoreSide, ScoreState } from '../core/domain.js';
import { inBonus, periodLabel } from '../core/basketball.js';
import { matchWinner, setPointTarget } from '../core/score.js';

interface SideView {
  points: number;
  /** Left of the footer: sets won, or team fouls and timeouts. */
  detail: string;
  /** Right of the footer, highlighted: serve, possession or bonus. */
  flag: string;
  active: boolean;
}

function basketballSide(score: BasketballScoreState, side: ScoreSide): SideView {
  const fouls = side === 'home' ? score.homeFouls : score.awayFouls;
  const timeouts = side === 'home' ? score.homeTimeouts : score.awayTimeouts;
  const flags = [
    score.possession === side ? '◀ POSS' : '',
    inBonus(score, side) ? 'BONUS' : '',
  ].filter(Boolean);
  return {
    points: side === 'home' ? score.homePoints : score.awayPoints,
    detail: `FOULS ${fouls} · TOL ${timeouts}`,
    flag: flags.join(' '),
    active: score.possession === side,
  };
}

export function renderScoreboard(host: HTMLElement, score: ScoreState): void {
  host.replaceChildren();
  host.classList.add('scoreboard-shell');
  const status = document.createElement('div');
  status.className = 'scoreboard-set';
  status.textContent =
    score.sport === 'basketball'
      ? periodLabel(score)
      : matchWinner(score)
        ? 'FINAL'
        : `SET ${score.setNumber} · TO ${setPointTarget(score)}`;
  host.append(status);
  for (const side of ['home', 'away'] as const) {
    const view: SideView =
      score.sport === 'basketball'
        ? basketballSide(score, side)
        : {
            points: side === 'home' ? score.homePoints : score.awayPoints,
            detail: `SETS ${side === 'home' ? score.homeSets : score.awaySets}`,
            flag: score.serving === side ? '● SERVE' : '',
            active: score.serving === side,
          };
    const team = document.createElement('section');
    team.className = `scoreboard-team ${view.active ? 'serving' : ''}`;
    team.style.setProperty('--team-color', score[side].primaryColor);
    const name = document.createElement('strong');
    name.className = 'scoreboard-name';
    name.textContent = score[side].name;
    const points = document.createElement('div');
    points.className = 'scoreboard-points';
    points.textContent = String(view.points);
    points.style.setProperty('--point-digits', String(Math.max(2, String(view.points).length)));
    const footer = document.createElement('div');
    footer.className = 'scoreboard-footer';
    const detail = document.createElement('strong');
    detail.textContent = view.detail;
    const flag = document.createElement('span');
    flag.className = 'scoreboard-serve';
    flag.textContent = view.flag;
    footer.append(detail, flag);
    team.append(name, points, footer);
    host.append(team);
  }
}
