// Live data for one week of the playoffs, and the per-player breakdown the
// matchup view shows.
//
//   Sleeper matchups      each roster's lineup and fantasy points (cached ~1 min)
//   Sleeper stats         each player's stat line, name, team and injury status
//   Sleeper projections   each player's projected stats
//   ESPN scoreboard       NFL game status: kickoff, quarter, clock, score
//
// Points come from Sleeper's matchups, so they always match the Sleeper app.
// Projections are scored here with the league's own scoring settings.

import { get } from './sleeper.js';

const SLEEPER_WEB = 'https://api.sleeper.com';
const ESPN_SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
const TO_ESPN = { WAS: 'WSH' };
const FROM_ESPN = Object.fromEntries(Object.entries(TO_ESPN).map(([s, e]) => [e, s]));
const GAME_SECONDS = 3600;

// Sleeper's CDN keeps stats for up to 5 minutes. A key that changes every
// minute keeps them near-live while every viewer still shares one copy.
const cacheKey = ms => Math.floor(Date.now() / ms);

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed (${res.status}): ${url.split('?')[0]}`);
  return res.json();
}

const positionQuery = POSITIONS.map(p => `position%5B%5D=${p}`).join('&');

function byPlayer(rows) {
  const map = new Map();
  for (const r of rows || []) map.set(String(r.player_id), r);
  return map;
}

export const loadNflState = () => get('/state/nfl');
export const loadMatchups = (leagueId, week) => get(`/league/${leagueId}/matchups/${week}`);

export async function loadStats(season, week, live = true) {
  const t = live ? `&t=${cacheKey(60e3)}` : '';
  return byPlayer(await getJson(`${SLEEPER_WEB}/stats/nfl/${season}/${week}?season_type=regular&${positionQuery}${t}`));
}

export async function loadProjections(season, week) {
  return byPlayer(await getJson(`${SLEEPER_WEB}/projections/nfl/${season}/${week}?season_type=regular&${positionQuery}&t=${cacheKey(36e5)}`));
}

// NFL games of a week, keyed by Sleeper team abbreviation.
export async function loadScoreboard(season, week) {
  const data = await getJson(`${ESPN_SCOREBOARD}?seasontype=2&week=${week}&dates=${season}`);
  const byTeam = new Map();
  const games = [];
  for (const ev of data.events || []) {
    const c = ev.competitions?.[0];
    if (!c) continue;
    const side = h => {
      const t = c.competitors.find(x => x.homeAway === h);
      const abbr = t?.team?.abbreviation || '';
      return { team: FROM_ESPN[abbr] || abbr, score: Number(t?.score) || 0, espnId: t?.team?.id };
    };
    const st = c.status || {};
    const game = {
      id: ev.id,
      start: new Date(ev.date),
      state: st.type?.state || 'pre', // pre | in | post
      detail: st.type?.shortDetail || '',
      period: st.period || 0,
      clock: st.clock || 0,
      displayClock: st.displayClock || '',
      home: side('home'),
      away: side('away'),
      possession: c.situation?.possession || null,
      redZone: !!c.situation?.isRedZone,
    };
    games.push(game);
    byTeam.set(game.home.team, game);
    byTeam.set(game.away.team, game);
  }
  return { games, byTeam };
}

// Share of a game still to play, 0..1.
export function remainingShare(game) {
  if (!game || game.state === 'post') return 0;
  if (game.state === 'pre') return 1;
  if (game.period > 4) return 0;
  const left = (4 - game.period) * 900 + Math.min(900, game.clock || 0);
  return Math.max(0, Math.min(1, left / GAME_SECONDS));
}

// ---------- scoring ----------

function pointsAllowedKey(pa) {
  const p = Math.round(pa);
  if (p <= 0) return 'pts_allow_0';
  if (p <= 6) return 'pts_allow_1_6';
  if (p <= 13) return 'pts_allow_7_13';
  if (p <= 20) return 'pts_allow_14_20';
  if (p <= 27) return 'pts_allow_21_27';
  if (p <= 34) return 'pts_allow_28_34';
  return 'pts_allow_35p';
}

export function fantasyPoints(stats, scoring, position) {
  if (!stats) return 0;
  let total = 0;
  for (const k in stats) if (scoring[k] != null) total += scoring[k] * stats[k];
  // Projections give a defence's points allowed as a number, not its bucket.
  if (position === 'DEF' && stats.pts_allow != null && !Object.keys(stats).some(k => k.startsWith('pts_allow_'))) {
    total += scoring[pointsAllowedKey(stats.pts_allow)] || 0;
  }
  return Math.round(total * 100) / 100;
}

// ---------- stat lines, as the Sleeper app writes them ----------

const n = x => Math.round(x || 0);
function parts(list) {
  return list.filter(([v, show = v]) => show).map(([, , text]) => text);
}

export function statLine(position, s) {
  if (!s) return '';
  const pass = s.pass_att ? [`${n(s.pass_cmp)}/${n(s.pass_att)}, ${n(s.pass_yd)} YD${s.pass_td ? `, ${n(s.pass_td)} TD` : ''}${s.pass_int ? `, ${n(s.pass_int)} INT` : ''}`] : [];
  const rush = s.rush_att ? [`${n(s.rush_att)} CAR, ${n(s.rush_yd)} YD${s.rush_td ? `, ${n(s.rush_td)} TD` : ''}`] : [];
  const rec = s.rec_tgt || s.rec ? [`${n(s.rec)}/${n(s.rec_tgt || s.rec)} REC, ${n(s.rec_yd)} YD${s.rec_td ? `, ${n(s.rec_td)} TD` : ''}`] : [];
  const misc = parts([
    [s.fum_lost, s.fum_lost, `${n(s.fum_lost)} FUM LOST`],
    [(s.pass_2pt || 0) + (s.rush_2pt || 0) + (s.rec_2pt || 0), undefined, `${n((s.pass_2pt || 0) + (s.rush_2pt || 0) + (s.rec_2pt || 0))} 2PT`],
    [s.st_td || s.def_st_td, undefined, `${n((s.st_td || 0) + (s.def_st_td || 0))} RET TD`],
  ]);
  if (position === 'K') {
    return parts([
      [s.fga, undefined, `FG ${n(s.fgm)}/${n(s.fga)}${s.fgm_lng ? ` (${n(s.fgm_lng)} lng)` : ''}`],
      [s.xpa, undefined, `XP ${n(s.xpm)}/${n(s.xpa)}`],
    ]).join(', ');
  }
  if (position === 'DEF') {
    return parts([
      [s.pts_allow != null, undefined, `${n(s.pts_allow)} PA`],
      [s.yds_allow != null, undefined, `${n(s.yds_allow)} YDS`],
      [s.sack, undefined, `${n(s.sack)} SACK`],
      [s.int, undefined, `${n(s.int)} INT`],
      [s.fum_rec, undefined, `${n(s.fum_rec)} FR`],
      [s.def_td, undefined, `${n(s.def_td)} TD`],
      [s.safe, undefined, `${n(s.safe)} SFTY`],
      [s.def_st_td, undefined, `${n(s.def_st_td)} RET TD`],
    ]).join(', ');
  }
  const order = position === 'RB' ? [rush, rec] : position === 'QB' ? [pass, rush] : [rec, rush];
  return [...order.flat(), ...(position === 'QB' ? [] : pass), ...misc].join(' · ');
}

// ---------- lineups ----------

const INJURY_SHORT = { Questionable: 'Q', Doubtful: 'D', Out: 'O', IR: 'IR', PUP: 'PUP', Sus: 'SUS', NA: 'NA', COV: 'COV' };
const POS_ORDER = { QB: 0, RB: 1, WR: 2, TE: 3, K: 4, DEF: 5 };

function playerRow(pid, slot, entry, week) {
  const { stats, proj, games, scoring } = week;
  const st = stats?.get(pid);
  const pr = proj?.get(pid);
  const info = st?.player || pr?.player || null;
  const position = info?.position || (Number.isNaN(Number(pid)) ? 'DEF' : '');
  // The stats row carries the team he played for that week; his profile, the team he is on now.
  const team = st?.team || pr?.team || info?.team || (position === 'DEF' ? pid : null);
  const name = info ? `${info.first_name || ''} ${info.last_name || ''}`.trim() : position === 'DEF' ? pid : `Player ${pid}`;
  // For narrow screens: "J. Daniels", or a defence's nickname ("Chargers").
  const short = !info ? name : position === 'DEF' ? info.last_name || name : `${(info.first_name || '').slice(0, 1)}. ${info.last_name || ''}`.trim();
  const game = team ? games?.byTeam.get(team) || null : null;
  const points = entry.players_points?.[pid] ?? 0;
  const projected = pr ? fantasyPoints(pr.stats, scoring, position) : null;
  const share = game ? remainingShare(game) : 0;
  const status = !game ? 'none' : game.state === 'pre' ? 'pre' : game.state === 'in' ? 'in' : 'post';
  const live = status === 'pre' ? projected ?? 0 : status === 'in' ? points + (projected ?? 0) * share : points;
  return {
    id: pid, slot, name, short, position, team,
    injury: info?.injury_status ? INJURY_SHORT[info.injury_status] || info.injury_status : null,
    injuryLong: info?.injury_status || null,
    game, status, points, projected, live,
    line: statLine(position, st?.stats),
  };
}

// slots: the league's roster_positions (starters, then BN)
export function lineup(entry, slots, week) {
  const starterSlots = slots.filter(s => s !== 'BN' && s !== 'IR' && s !== 'TAXI');
  const starters = (entry.starters || []).map((pid, k) =>
    pid && pid !== '0' ? playerRow(String(pid), starterSlots[k] || 'FLEX', entry, week) : { empty: true, slot: starterSlots[k] || '', points: 0, live: 0, projected: 0, status: 'none' });
  const onField = new Set((entry.starters || []).map(String));
  const reserve = new Set((entry.reserve || []).map(String));
  const bench = (entry.players || [])
    .map(String)
    .filter(pid => !onField.has(pid))
    .map(pid => playerRow(pid, reserve.has(pid) ? 'IR' : 'BN', entry, week))
    .sort((a, b) => (POS_ORDER[a.position] ?? 9) - (POS_ORDER[b.position] ?? 9));
  const real = starters.filter(p => !p.empty);
  const count = s => real.filter(p => p.status === s).length;
  return {
    starters,
    bench,
    points: entry.points ?? real.reduce((t, p) => t + p.points, 0),
    projected: week.proj ? real.reduce((t, p) => t + (p.projected ?? 0), 0) : null,
    live: week.proj ? real.reduce((t, p) => t + p.live, 0) : null,
    toPlay: count('pre'),
    playing: count('in'),
    done: count('post') + count('none'),
    empty: starters.length - real.length,
  };
}
