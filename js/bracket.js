// The league's three post-season brackets, worked out from the seeds and each
// week's scores (see config.js for the format).
//
// results: { [week]: { scores: { [rosterId]: points }, decided: boolean } }
// A week is decided once every NFL game in it is over, so the next round can
// be paired. Teams are roster ids.

// Knockout bracket. losingAdvances: the Shit Bowl, where the loser goes on.
// A tie goes to the lower seed number (the higher seed in the Playoffs, the
// worse franchise in the Shit Bowl).
export function knockout({ seeds, firstRound, weeks, losingAdvances = false }, results) {
  const seedOf = new Map(seeds.map((id, k) => [id, k + 1]));
  const game = (week, a, b, extra = {}) => {
    const r = results[week];
    const sa = r?.scores?.[a];
    const sb = r?.scores?.[b];
    const started = r != null && a != null && b != null;
    let advancer = null;
    let winner = null;
    if (started && r.decided) {
      const higher = seedOf.get(a) < seedOf.get(b) ? a : b;
      if (sa === sb) advancer = winner = higher;
      else {
        winner = sa > sb ? a : b;
        advancer = losingAdvances ? (winner === a ? b : a) : winner;
      }
    }
    return { week, a, b, seedA: seedOf.get(a) ?? null, seedB: seedOf.get(b) ?? null, scoreA: sa ?? null, scoreB: sb ?? null, decided: advancer != null, advancer, winner, ...extra };
  };

  const inRound1 = new Set(firstRound.flat());
  const byes = seeds.filter((_, k) => !inRound1.has(k + 1));
  const rounds = [];

  const r1 = firstRound.map(([x, y]) => game(weeks[0], seeds[x - 1], seeds[y - 1]));
  rounds.push({ week: weeks[0], games: r1, byes });

  // Later rounds: re-seed, the best seed left meets the worst, and so on in.
  let prev = r1;
  let carried = byes;
  for (let k = 1; k < weeks.length; k++) {
    const week = weeks[k];
    const ready = prev.every(g => g.decided);
    const left = ready ? [...carried, ...prev.map(g => g.advancer)].sort((x, y) => seedOf.get(x) - seedOf.get(y)) : null;
    const size = (carried.length + prev.length) / 2;
    const games = [];
    for (let i = 0; i < size; i++) {
      if (left) games.push(game(week, left[i], left[left.length - 1 - i]));
      else games.push(game(week, carried[i] ?? null, null, { pending: k === 1 && carried[i] != null ? 'lowest' : 'winners' }));
    }
    rounds.push({ week, games, byes: [] });
    prev = games;
    carried = [];
  }
  const last = prev.length === 1 ? prev[0] : null;
  return { rounds, champion: last?.decided ? last.advancer : null, runnerUp: last?.decided ? (last.advancer === last.a ? last.b : last.a) : null };
}

// Best-of series between two teams: every week is played, a tie counting
// half; if the series is level after the last week, total points decide.
export function series({ seeds, weeks }, results) {
  const [a, b] = seeds;
  let winsA = 0, winsB = 0, totalA = 0, totalB = 0;
  const games = weeks.map(week => {
    const r = results[week];
    const sa = r?.scores?.[a] ?? null;
    const sb = r?.scores?.[b] ?? null;
    const decided = !!r?.decided;
    if (decided) {
      totalA += sa; totalB += sb;
      if (sa > sb) winsA++;
      else if (sb > sa) winsB++;
      else { winsA += 0.5; winsB += 0.5; }
    }
    return { week, a, b, seedA: 1, seedB: 2, scoreA: sa, scoreB: sb, decided, winner: decided ? (sa === sb ? null : sa > sb ? a : b) : null };
  });
  const over = games.every(g => g.decided);
  const champion = over ? (winsA !== winsB ? (winsA > winsB ? a : b) : totalA !== totalB ? (totalA > totalB ? a : b) : null) : null;
  return { games, winsA, winsB, totalA, totalB, champion, over };
}
