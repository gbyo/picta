/** Identical score markup for the audience display and operator preview. */
import type { BasketballScoreState, ScoreSide, ScoreState } from '../core/domain.js';
import { inBonus, periodLabel } from '../core/basketball.js';
import { matchWinner, setPointTarget } from '../core/score.js';

interface SideView {
  points: number;
  /** Left of the footer: sets won, or team fouls and timeouts. */
  detail: string;
  /** Right of the footer, highlighted: serve or bonus. Kept short so it never clips. */
  flag: string;
  active: boolean;
  /** Basketball possession arrow, shown as a dot before the team name. */
  possession: boolean;
}

function basketballSide(score: BasketballScoreState, side: ScoreSide): SideView {
  const fouls = side === 'home' ? score.homeFouls : score.awayFouls;
  const timeouts = side === 'home' ? score.homeTimeouts : score.awayTimeouts;
  return {
    points: side === 'home' ? score.homePoints : score.awayPoints,
    detail: `FOULS ${fouls} · TOL ${timeouts}`,
    flag: inBonus(score, side) ? 'BONUS' : '',
    active: score.possession === side,
    possession: score.possession === side,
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
  // Both sides use the longer score's digit count, so 102 and 99 are the same size.
  const digits = Math.max(2, String(score.homePoints).length, String(score.awayPoints).length);
  for (const side of ['home', 'away'] as const) {
    const view: SideView =
      score.sport === 'basketball'
        ? basketballSide(score, side)
        : {
            points: side === 'home' ? score.homePoints : score.awayPoints,
            detail: `SETS ${side === 'home' ? score.homeSets : score.awaySets}`,
            flag: score.serving === side ? '● SERVE' : '',
            active: score.serving === side,
            possession: false,
          };
    const team = document.createElement('section');
    team.className = `scoreboard-team ${view.active ? 'serving' : ''}`;
    team.style.setProperty('--team-color', score[side].primaryColor);
    const name = document.createElement('strong');
    name.className = 'scoreboard-name';
    if (view.possession) {
      const dot = document.createElement('span');
      dot.className = 'scoreboard-possession';
      dot.textContent = '●';
      dot.title = 'Possession';
      name.append(dot, ' ');
    }
    name.append(score[side].name);
    const points = document.createElement('div');
    points.className = 'scoreboard-points';
    points.textContent = String(view.points);
    points.style.setProperty('--point-digits', String(digits));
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
