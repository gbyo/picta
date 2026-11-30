/**
 * Starting the next game of a season in the same show.
 *
 * The team, media and Layouts are kept; the opponent, the side the team plays
 * on, the score, player statistics and tonight's group changes start fresh.
 */

import type { QuickOpponent, ScoreSide, ShowDocument } from './domain.js';
import { defaultScore } from './score.js';
import { opponentScoreTeam } from './show-file.js';

export interface NewGameDetails {
  opponent: QuickOpponent;
  teamSide: ScoreSide;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Trim and bound the operator's entry; null when there is no usable name. */
export function cleanQuickOpponent(input: QuickOpponent): QuickOpponent | null {
  const name = input.name.trim().slice(0, 40);
  if (!name) return null;
  const shortName = input.shortName?.trim().slice(0, 12);
  return {
    name,
    ...(shortName ? { shortName } : {}),
    color: HEX_COLOR.test(input.color) ? input.color : '#4b5563',
  };
}

/** The values the New Game form starts with: the current opponent and side. */
export function newGameDefaults(show: ShowDocument): NewGameDetails {
  const quick =
    show.opponent.kind === 'quick'
      ? show.opponent.opponent
      : (() => {
          const shown = opponentScoreTeam(show);
          return { name: shown.name, color: shown.primaryColor };
        })();
  return { opponent: { ...quick }, teamSide: show.teamSide };
}

export function startNewGame(show: ShowDocument, details: NewGameDetails): ShowDocument {
  const opponent = cleanQuickOpponent(details.opponent);
  if (!opponent) return show;
  const team = show.team?.data;
  const sport = team && !team.legacy ? team.sport : (show.event.score?.sport ?? 'volleyball');
  const previous = show.event.score;
  const score = defaultScore(sport, team, details.teamSide, {
    name: opponent.name,
    primaryColor: opponent.color,
  });
  // Keep the format the operator chose for the season (best of 3/5, halves,
  // bonus, timeouts); only the game state starts over.
  if (previous && previous.sport === score.sport) {
    if (score.sport === 'volleyball' && previous.sport === 'volleyball')
      score.matchFormat = previous.matchFormat;
    if (score.sport === 'basketball' && previous.sport === 'basketball') {
      score.regulationPeriods = previous.regulationPeriods;
      score.bonusFouls = previous.bonusFouls;
      score.timeoutsPerGame = previous.timeoutsPerGame;
      score.homeTimeouts = previous.timeoutsPerGame;
      score.awayTimeouts = previous.timeoutsPerGame;
    }
  }
  return {
    ...show,
    teamSide: details.teamSide,
    opponent: { kind: 'quick', opponent },
    event: { stats: {}, liveGroups: {}, score },
  };
}
