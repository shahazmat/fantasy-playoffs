// Per-league settings that override what the platform API reports. Sleeper
// only knows a 6-team playoff bracket; the league runs its own three brackets
// (league constitution Art. VI, and the 2026 format in the tlgffl record book):
//
//   Playoffs    7 teams: the 4 division winners (seeds 1-4) and 3 wild cards
//               (5-7). Only seed 1 has a bye: 2 v 7, 3 v 6, 4 v 5, then
//               re-seeded so seed 1 meets the lowest seed left. Weeks 15-17.
//   Shit Bowl   The mirror image: the 4 division losers (worst first) and the
//               3 worst wild cards, decided with the inverse tiebreakers.
//               Losing advances. Weeks 15-17.
//   Mediocre    The 2 teams in neither (seeds 8 and 9), best of three over
//   Bowl        weeks 15-17, a tie counting half; total points decide if still level.
//
// A tied bracket game goes to the higher seed (in the Shit Bowl, the lower
// seed number stays in).

export const DEFAULT_LEAGUE_ID = '1380142135487004672';

export const LEAGUE_OVERRIDES = {
  '1380142135487004672': {
    displayName: 'The Ladies and Gentleman Fantasy Football League',
    playoffs: {
      teams: 7,
      byes: 1,
      divisionWinnersSeeded: true,
      weeks: [15, 16, 17],
      firstRound: [[2, 7], [3, 6], [4, 5]],
    },
    shitBowl: {
      teams: 7,
      byes: 1,
      divisionWinnersSeeded: true,
      weeks: [15, 16, 17],
      firstRound: [[2, 7], [3, 6], [4, 5]],
    },
    mediocreBowl: {
      teams: 2,
      weeks: [15, 16, 17],
      bestOf: 3,
    },
    // Tiebreak procedure from Article VI of the league constitution.
    tiebreakers: 'constitution',
  },
};
