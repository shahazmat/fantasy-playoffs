// Platform-agnostic seeding logic: standings from the regular season and the
// constitution's tiebreakers.
//
// Tiebreakers (league constitution, Article VI):
//   Within a division — two clubs: head-to-head, division record, breakdown, SPR
//                       three or more: division record, breakdown, SPR
//   Outside division  — two clubs: head-to-head (if they played), breakdown, SPR
//                       three or more (not all in one division): breakdown, SPR
// "Breakdown" is the all-play record (record if you played every team every week).
// A tied group is ranked in one pass: every club is ordered on the first step
// that separates any of them (so four clubs level across divisions are all
// placed on Breakdown, not picked one at a time with a fresh procedure each
// time). Only clubs still exactly level on that step start again as their own
// group, with the procedure chosen afresh for it.

const EPS = 1e-9;

const RULE_LABEL = { h2h: 'head-to-head', div: 'division record', bd: 'breakdown', spr: 'Scissors, Paper, Rock' };

// ---------- season state ----------

function newState(T) {
  return {
    T,
    w: new Float64Array(T), g: new Float64Array(T),        // overall (ties = 0.5)
    dw: new Float64Array(T), dg: new Float64Array(T),      // division games
    bw: new Float64Array(T), bg: new Float64Array(T),      // breakdown / all-play
    hw: new Float64Array(T * T), hg: new Float64Array(T * T), // head-to-head
    pf: new Float64Array(T), pa: new Float64Array(T),
  };
}

function addGame(st, a, b, sa, sb, sameDiv) {
  const T = st.T;
  const ra = sa > sb ? 1 : sa < sb ? 0 : 0.5, rb = 1 - ra;
  st.w[a] += ra; st.w[b] += rb; st.g[a]++; st.g[b]++;
  st.pf[a] += sa; st.pf[b] += sb; st.pa[a] += sb; st.pa[b] += sa;
  if (sameDiv) { st.dw[a] += ra; st.dw[b] += rb; st.dg[a]++; st.dg[b]++; }
  st.hw[a * T + b] += ra; st.hw[b * T + a] += rb; st.hg[a * T + b]++; st.hg[b * T + a]++;
}

// scores: array of length T, NaN for teams that did not play that week
function addBreakdown(st, scores) {
  const T = st.T;
  for (let i = 0; i < T; i++) {
    const si = scores[i];
    if (Number.isNaN(si)) continue;
    for (let j = 0; j < T; j++) {
      if (j === i) continue;
      const sj = scores[j];
      if (Number.isNaN(sj)) continue;
      st.bw[i] += si > sj ? 1 : si < sj ? 0 : 0.5;
      st.bg[i]++;
    }
  }
}

const pct = (w, g) => (g ? w / g : 0.5);

// ---------- base (completed games) ----------

export function buildBase(league) {
  const T = league.teams.length;
  const idx = new Map(league.teams.map((t, i) => [t.id, i]));
  const divOf = league.teams.map(t => t.divisionId);
  const sameDiv = (a, b) => divOf[a] != null && divOf[a] === divOf[b];
  const st = newState(T);
  const results = league.teams.map(() => []);
  const scores = league.teams.map(() => []);
  const rec = league.teams.map(() => ({ w: 0, l: 0, t: 0, dw: 0, dl: 0, dt: 0 }));

  const finals = league.games.filter(g => g.status === 'final').sort((x, y) => x.week - y.week);
  for (const g of finals) {
    const a = idx.get(g.a), b = idx.get(g.b);
    addGame(st, a, b, g.aPts, g.bPts, sameDiv(a, b));
    scores[a].push(g.aPts); scores[b].push(g.bPts);
    const ra = g.aPts > g.bPts ? 'W' : g.aPts < g.bPts ? 'L' : 'T';
    const rb = ra === 'W' ? 'L' : ra === 'L' ? 'W' : 'T';
    results[a].push(ra); results[b].push(rb);
    const tally = (r, x, div) => {
      if (x === 'W') r.w++; else if (x === 'L') r.l++; else r.t++;
      if (div) { if (x === 'W') r.dw++; else if (x === 'L') r.dl++; else r.dt++; }
    };
    tally(rec[a], ra, sameDiv(a, b)); tally(rec[b], rb, sameDiv(a, b));
  }
  for (const [, wk] of Object.entries(league.weekScores)) {
    addBreakdown(st, league.teams.map(t => (wk[t.id] != null ? wk[t.id] : NaN)));
  }

  const display = league.teams.map((t, i) => {
    const res = results[i];
    let streak = '';
    if (res.length) {
      const last = res[res.length - 1];
      let n = 0;
      for (let k = res.length - 1; k >= 0 && res[k] === last; k--) n++;
      streak = `${last}${n}`;
    }
    const bl = st.bg[i] - st.bw[i];
    return {
      ...rec[i],
      pf: st.pf[i], pa: st.pa[i],
      winScore: st.w[i], gp: st.g[i],
      bdW: st.bw[i], bdL: bl,
      bdPct: pct(st.bw[i], st.bg[i]),
      streak, last5: res.slice(-5), scores: scores[i],
    };
  });

  return { T, idx, divOf, st, display };
}

// ---------- ranking with constitution tiebreakers ----------

// dir = 1 ranks best-first (playoffs); dir = -1 ranks worst-first using the
// inverse of every tiebreaker (Shit Bowl).
function makeRanker(st, divOf, rand, log, dir = 1) {
  const T = st.T;
  const rec = i => dir * pct(st.w[i], st.g[i]);
  const metric = (step, g) => {
    if (step === 'h2h') {
      if (g.length !== 2) return null;
      const [a, b] = g;
      const n = st.hg[a * T + b];
      if (!n) return null;
      const x = st.hw[a * T + b] / n;
      return [dir * x, dir * (1 - x)];
    }
    if (step === 'div') return g.map(i => dir * pct(st.dw[i], st.dg[i]));
    if (step === 'bd') return g.map(i => dir * pct(st.bw[i], st.bg[i]));
    return null;
  };

  // Ranks a tied group (Art. VI). The procedure depends on the group: two
  // clubs or more, all in one division or not. Three or more clubs not all in
  // one division go straight to Breakdown, with no narrowing to each division's
  // top club first. The whole group is ordered on the first step that separates
  // any of its clubs; clubs still exactly level on that step start again as a
  // group of their own.
  // trail: [[step, teamsRankedBelowByThatStep], ...] for explaining the result
  function rankGroup(g, trail = []) {
    if (g.length === 1) { log && log(g[0], trail); return [g[0]]; }
    const sameDiv = new Set(g.map(i => divOf[i])).size === 1;
    const proc = g.length === 2
      ? (sameDiv ? ['h2h', 'div', 'bd'] : ['h2h', 'bd'])
      : (sameDiv ? ['div', 'bd'] : ['bd']);
    for (const step of proc) {
      const v = metric(step, g);
      if (!v || Math.max(...v) - Math.min(...v) < EPS) continue;
      const sorted = g.map((team, k) => ({ team, v: v[k] })).sort((x, y) => y.v - x.v);
      const out = [];
      for (let i = 0; i < sorted.length;) {
        let j = i + 1;
        while (j < sorted.length && sorted[i].v - sorted[j].v < EPS) j++;
        const below = sorted.slice(j).map(x => x.team);
        out.push(...rankGroup(sorted.slice(i, j).map(x => x.team), [...trail, [step, below]]));
        i = j;
      }
      return out;
    }
    // Nothing separates them: Scissors, Paper, Rock.
    const out = [], rem = [...g];
    while (rem.length) {
      const pick = rem.splice(Math.floor(rand() * rem.length), 1)[0];
      log && log(pick, [...trail, ['spr', [...rem]]]);
      out.push(pick);
    }
    return out;
  }

  function rankByRecord(list) {
    const sorted = [...list].sort((a, b) => rec(b) - rec(a));
    const out = [];
    for (let i = 0; i < sorted.length;) {
      let j = i + 1;
      while (j < sorted.length && Math.abs(rec(sorted[j]) - rec(sorted[i])) < EPS) j++;
      out.push(...(j - i === 1 ? [sorted[i]] : rankGroup(sorted.slice(i, j))));
      i = j;
    }
    return out;
  }

  return { rankByRecord };
}

// Full 1..T order: division winners first (seeded by record), then everyone else.
// With dir = -1 this is the Shit Bowl order: division losers first (worst
// record first), then everyone else worst-first.
export function seedOrder(st, divOf, divisionWinnersSeeded, rand = Math.random, log = null, dir = 1) {
  const { rankByRecord } = makeRanker(st, divOf, rand, log, dir);
  const all = Array.from({ length: st.T }, (_, i) => i);
  const divIds = [...new Set(divOf.filter(d => d != null))];
  if (!divisionWinnersSeeded || divIds.length < 2) return { order: rankByRecord(all), divOrder: null };
  const divOrder = new Map(divIds.map(d => [d, rankByRecord(all.filter(i => divOf[i] === d))]));
  const winners = [...divOrder.values()].map(o => o[0]);
  const set = new Set(winners);
  return { order: rankByRecord(winners).concat(rankByRecord(all.filter(i => !set.has(i)))), divOrder };
}

// Current standings with notes on how ties were broken.
export function currentOrder(league, base, dir = 1) {
  const cfg = dir > 0 ? league.playoffs : league.shitBowl;
  const notes = new Map();
  const log = (winner, trail) => {
    // Later passes overwrite earlier ones: the seeding pass comes after the
    // division pass, and it is the one that placed the team.
    const parts = trail.filter(([, beaten]) => beaten.length).map(([step, beaten]) => {
      const names = beaten.map(i => league.teams[i].name).join(', ');
      return step === 'spr' ? `tied with ${names} (unresolved: Scissors, Paper, Rock)` : `${names} on ${RULE_LABEL[step]}`;
    });
    if (parts.length) notes.set(winner, `${dir > 0 ? 'Ahead of' : 'Below'} ${parts.join('; ')}`);
    else notes.delete(winner);
  };
  // Deterministic stand-in for SPR so the table doesn't shuffle on refresh.
  let k = 0;
  const pseudo = () => ((k++ * 0.6180339887) % 1);
  const { order, divOrder } = seedOrder(base.st, base.divOf, cfg.divisionWinnersSeeded, pseudo, log, dir);
  return { order, divOrder, notes };
}
