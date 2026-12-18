import { loadSleeperLeague } from './sleeper.js';
import { DEFAULT_LEAGUE_ID, LEAGUE_OVERRIDES } from './config.js';
import { buildBase, currentOrder } from './race.js';
import { knockout, series } from './bracket.js';
import { loadNflState, loadMatchups, loadScoreboard, loadProjections, loadStats, lineup } from './live.js';

const $ = id => document.getElementById(id);
// The tracker's root: <body> on its own page, <div class="pr embedded"> inside another site.
const root = document.querySelector('.pr') || document.body;
const embedded = root.classList.contains('embedded');
// A host site can keep managers off the page (data-hide-managers): no Sleeper
// display names or avatars, only team names.
const hideManagers = root.hasAttribute('data-hide-managers');

const params = new URLSearchParams(location.search);
const leagueId = params.get('league') || DEFAULT_LEAGUE_ID;
const storeKey = `fp:myteam:${leagueId}`;

// How often to pull from Sleeper and ESPN. Sleeper's CDN refreshes scores
// about once a minute, so polling faster shows nothing newer; at 2-3 requests
// a minute this is far inside Sleeper's limit of 1,000 calls a minute per viewer.
const LIVE_POLL = 60e3;   // while an NFL game is on, or within 15 minutes of a kickoff
const IDLE_POLL = 5 * 60e3;

const BRACKETS = {
  playoffs: {
    key: 'playoffs', name: 'Playoffs', emoji: '🏆', rounds: ['Wild card', 'Semi-finals', 'Championship'],
    blurb: 'Division winners are seeds 1–4, the best three other records 5–7. Seed 1 has a bye; after the wild-card round the best seed left plays the worst.',
  },
  shitbowl: {
    key: 'shitbowl', name: 'Shit Bowl', emoji: '💩', rounds: ['First round', 'Semi-finals', 'The Shit Bowl'], losing: true,
    blurb: 'The mirror image: division losers are seeds 1–4 (worst first), the three worst other records 5–7. Losing advances, so the last team standing takes the Shit Bowl.',
  },
  mediocre: {
    key: 'mediocre', name: 'Mediocre Bowl', emoji: '😐',
    blurb: 'The two teams in neither bracket play all three weeks. A tie counts as half a win; if the series ends level, total points decide.',
  },
};

let state = null;
let tab = BRACKETS[location.hash.slice(1)] ? location.hash.slice(1) : null;
let myTeam = null;
let openGame = null; // { week, a, b } shown in the matchup dialog
let timer = null;

try { myTeam = localStorage.getItem(storeKey) || null; } catch { /* storage unavailable */ }

// ---------- helpers ----------

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = name => esc(String(name).replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || '?');
const pts = x => (x == null ? '–' : x.toFixed(2));
const pts1 = x => (x == null ? '–' : x.toFixed(1));
const team = id => state.teamById.get(Number(id));
const isMe = id => myTeam != null && String(id) === myTeam;
const time = d => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const kickoff = d => {
  const days = (d - Date.now()) / 864e5;
  const day = days < 6 && days > -1 ? d.toLocaleDateString([], { weekday: 'short' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  return `${day} ${time(d)}`;
};

function avatar(t, cls = '') {
  if (t?.avatar) return `<img class="av ${cls}" src="${esc(t.avatar)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`;
  return `<span class="av ${cls}">${initials(t?.name || '?')}</span>`;
}

// ---------- loading ----------

async function loadAll() {
  $('refresh').disabled = true;
  $('error').hidden = true;
  try {
    const [raw, nfl] = await Promise.all([loadSleeperLeague(leagueId), loadNflState()]);
    const ov = LEAGUE_OVERRIDES[leagueId] || {};
    const playoffs = { ...raw.playoffs, ...(ov.playoffs || {}) };
    const shitBowl = { ...playoffs, ...(ov.shitBowl || {}) };
    const mediocreBowl = { teams: 2, weeks: playoffs.weeks, bestOf: 3, ...(ov.mediocreBowl || {}) };
    if (!playoffs.weeks) playoffs.weeks = shitBowl.weeks = [playoffs.startWeek, playoffs.startWeek + 1, playoffs.startWeek + 2];
    // ?weeks=12,13,14 replays the brackets over other weeks, to preview how a finished round looks.
    const preview = (params.get('weeks') || '').split(',').map(Number).filter(Boolean);
    if (preview.length === playoffs.weeks.length) playoffs.weeks = shitBowl.weeks = mediocreBowl.weeks = preview;
    const league = { ...raw, displayName: ov.displayName || raw.name, playoffs, shitBowl, mediocreBowl };
    if (hideManagers) {
      league.teams = league.teams.map(t => ({ ...t, name: t.teamName || `Team ${t.id}`, owner: '', avatar: null }));
    }
    const base = buildBase(league);
    const po = currentOrder(league, base, 1);
    const sb = currentOrder(league, base, -1);
    const ids = order => order.map(i => league.teams[i].id);
    const poSeeds = ids(po.order).slice(0, playoffs.teams);
    const sbSeeds = ids(sb.order).slice(0, shitBowl.teams);
    const taken = new Set([...poSeeds, ...sbSeeds]);
    const mbSeeds = ids(po.order).filter(id => !taken.has(id)).slice(0, mediocreBowl.teams);
    const noteMap = (o) => new Map([...o.notes].map(([i, note]) => [league.teams[i].id, note]));

    state = {
      league, base, nfl,
      teamById: new Map(league.teams.map((t, i) => [t.id, { ...t, ...base.display[i] }])),
      seeds: { playoffs: poSeeds, shitbowl: sbSeeds, mediocre: mbSeeds },
      notes: { playoffs: noteMap(po), shitbowl: noteMap(sb) },
      weeks: {},
      loadedAt: null,
    };
    if (myTeam && !state.teamById.has(Number(myTeam))) myTeam = null;
    if (!tab) tab = myTeam ? bracketOf(Number(myTeam)) || 'playoffs' : 'playoffs';
    renderTeamSelect();

    await Promise.all(league.playoffs.weeks.map(w => loadWeek(w, true)));
    state.loadedAt = new Date();
    $('loading').hidden = true;
    $('content').hidden = false;
    render();
    // Projections are big: fetch them after the first paint.
    await Promise.all(activeWeeks().map(w => loadProjectionsFor(w)));
    render();
  } catch (err) {
    console.error(err);
    $('loading').hidden = true;
    $('error').hidden = false;
    $('error').textContent = `Couldn't load the league: ${err.message}`;
  } finally {
    $('refresh').disabled = false;
    schedule();
  }
}

const currentWeek = () => Number(state.nfl.display_week ?? state.nfl.week) || 0;
const activeWeeks = () => state.league.playoffs.weeks.filter(w => w <= currentWeek());

// Loads one bracket week: lineups and points, and the NFL games' status.
async function loadWeek(week, first = false) {
  const wk = (state.weeks[week] ||= { week, matchups: null, games: null, proj: null, stats: null, scoring: state.league.scoring });
  if (week > currentWeek()) return wk; // not played yet: no lineups to show
  const settled = week < currentWeek() || week <= state.league.lastScoredWeek;
  if (settled && wk.matchups && wk.games && !first) return wk;
  const [m, games] = await Promise.all([
    loadMatchups(leagueId, week),
    loadScoreboard(state.league.season, week).catch(() => null),
  ]);
  wk.matchups = new Map((m || []).map(e => [e.roster_id, e]));
  if (games) wk.games = games;
  const allOver = wk.games?.games.length > 0 && wk.games.games.every(g => g.state === 'post');
  wk.decided = settled || allOver;
  wk.official = week <= state.league.lastScoredWeek;
  return wk;
}

async function loadProjectionsFor(week) {
  const wk = state.weeks[week];
  if (!wk || wk.proj) return;
  try { wk.proj = await loadProjections(state.league.season, week); } catch (e) { console.warn(e); }
}

async function loadStatsFor(week) {
  const wk = state.weeks[week];
  if (!wk) return;
  const live = !wk.decided;
  if (wk.stats && !live) return;
  try { wk.stats = await loadStats(state.league.season, week, live); } catch (e) { console.warn(e); }
}

function results() {
  const out = {};
  for (const wk of Object.values(state.weeks)) {
    if (!wk.matchups) continue;
    out[wk.week] = { decided: wk.decided, scores: Object.fromEntries([...wk.matchups].map(([id, e]) => [id, e.points || 0])) };
  }
  return out;
}

function brackets() {
  const r = results();
  const { playoffs, shitBowl, mediocreBowl } = state.league;
  return {
    playoffs: knockout({ seeds: state.seeds.playoffs, firstRound: playoffs.firstRound, weeks: playoffs.weeks }, r),
    shitbowl: knockout({ seeds: state.seeds.shitbowl, firstRound: shitBowl.firstRound, weeks: shitBowl.weeks, losingAdvances: true }, r),
    mediocre: series({ seeds: state.seeds.mediocre, weeks: mediocreBowl.weeks }, r),
  };
}

const bracketOf = id => Object.keys(state.seeds).find(k => state.seeds[k].includes(id)) || null;

// ---------- polling ----------

function weekGames(week) { return state?.weeks[week]?.games?.games || []; }

function schedule() {
  clearTimeout(timer);
  if (!state) return;
  const games = weekGames(currentWeek());
  const now = Date.now();
  const live = games.some(g => g.state === 'in');
  const soon = games.some(g => g.state === 'pre' && g.start - now < 15 * 60e3);
  const delay = live || soon ? LIVE_POLL : IDLE_POLL;
  state.pollEvery = delay;
  timer = setTimeout(tick, delay);
  renderStatus();
}

async function tick() {
  if (document.hidden) { schedule(); return; }
  try {
    const week = currentWeek();
    if (state.league.playoffs.weeks.includes(week)) await loadWeek(week);
    if (openGame && !state.weeks[openGame.week]?.decided) await loadStatsFor(openGame.week);
    state.loadedAt = new Date();
    render();
  } catch (e) {
    console.warn(e);
  }
  schedule();
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && state) tick(); });

// ---------- render ----------

function render() {
  renderStatus();
  renderMine();
  renderTabs();
  renderBracket();
  renderNfl();
  renderSeeds();
  renderNotes();
  if (openGame) renderMatchup();
}

function renderTeamSelect() {
  const { league } = state;
  if (!embedded) document.title = `${league.displayName} · Playoffs`;
  $('league-name').textContent = league.displayName;
  const img = $('league-avatar');
  if (league.avatar) { img.src = league.avatar; img.hidden = false; }
  const sorted = [...league.teams].sort((a, b) => a.name.localeCompare(b.name));
  $('my-team').innerHTML = '<option value="">— none —</option>' +
    sorted.map(t => `<option value="${t.id}"${String(t.id) === myTeam ? ' selected' : ''}>${esc(t.name)}</option>`).join('');
}

function roundName(week) {
  const k = state.league.playoffs.weeks.indexOf(week);
  return k < 0 ? '' : ['Round 1', 'Round 2', 'Finals'][k] || `Round ${k + 1}`;
}

function renderStatus() {
  if (!state) return;
  const week = currentWeek();
  const games = weekGames(week);
  const live = games.filter(g => g.state === 'in').length;
  const done = games.filter(g => g.state === 'post').length;
  const next = games.filter(g => g.state === 'pre').sort((a, b) => a.start - b.start)[0];
  const weeks = state.league.playoffs.weeks;
  let line;
  if (week < weeks[0]) line = `Regular season · the post-season starts in week ${weeks[0]}`;
  else if (week > weeks[weeks.length - 1]) line = 'Post-season complete';
  else line = `Week ${week} · ${roundName(week)} · ${done} of ${games.length || '–'} NFL games final`;
  $('league-sub').textContent = `${state.league.season} post-season · ${line}`;

  let chip;
  if (live) chip = `<span class="chip live"><i></i>Live · ${live} game${live > 1 ? 's' : ''} on</span>`;
  else if (next) chip = `<span class="chip">Next kickoff ${esc(kickoff(next.start))}</span>`;
  else if (games.length) chip = `<span class="chip">Week ${week} complete${state.weeks[week]?.official ? '' : " · awaiting Sleeper's final scoring"}</span>`;
  else chip = '';
  const every = state.pollEvery ? (state.pollEvery < 60e3 ? `${state.pollEvery / 1e3} s` : `${state.pollEvery / 60e3} min`) : '';
  $('status').innerHTML = `${chip}<span class="muted">Updated ${state.loadedAt ? esc(state.loadedAt.toLocaleTimeString()) : '…'}${every ? ` · refreshes every ${every}` : ''}</span>`;
}

// The selected team's current game, wherever it is.
function renderMine() {
  const el = $('mine');
  if (!myTeam) { el.hidden = true; return; }
  const id = Number(myTeam);
  const key = bracketOf(id);
  const t = team(id);
  if (!key) { el.hidden = false; el.innerHTML = `<b>${esc(t.name)}</b> isn't in a post-season bracket.`; return; }
  const b = brackets()[key];
  const games = key === 'mediocre' ? b.games : b.rounds.flatMap(r => r.games);
  const g = games.find(x => (x.a === id || x.b === id) && x.week === currentWeek()) || [...games].reverse().find(x => (x.a === id || x.b === id) && x.scoreA != null);
  const B = BRACKETS[key];
  let text = `<b>${esc(t.name)}</b> · ${B.emoji} ${B.name}, seed ${state.seeds[key].indexOf(id) + 1 + (key === 'mediocre' ? state.league.playoffs.teams : 0)}`;
  if (g && g.a != null && g.b != null) {
    const mine = g.a === id ? 'A' : 'B';
    const opp = team(mine === 'A' ? g.b : g.a);
    const my = g[`score${mine}`], their = g[`score${mine === 'A' ? 'B' : 'A'}`];
    if (my != null && (g.decided || my || their)) {
      const verb = g.decided ? (my > their ? 'beat' : my < their ? 'lost to' : 'tied with') : (my > their ? 'leading' : my < their ? 'trailing' : 'level with');
      text += ` · week ${g.week}: ${verb} ${esc(opp.name)} ${pts(my)}–${pts(their)}`;
    } else text += ` · week ${g.week} vs ${esc(opp.name)}`;
    el.innerHTML = `<button type="button" class="linkish" data-week="${g.week}" data-a="${g.a}" data-b="${g.b}">${text} <span aria-hidden="true">›</span></button>`;
  } else {
    el.innerHTML = text;
  }
  el.hidden = false;
}

function renderTabs() {
  for (const a of document.querySelectorAll('#bracket-tabs a')) a.setAttribute('aria-selected', String(a.dataset.tab === tab));
  root.dataset.bracket = tab;
}

function renderBracket() {
  const B = BRACKETS[tab];
  const all = brackets();
  const b = all[tab];
  $('bracket-title').textContent = `${B.emoji} ${B.name}`;
  $('bracket-blurb').textContent = B.blurb;
  let banner = '';
  if (tab === 'mediocre') {
    $('bracket').innerHTML = renderSeries(b);
    if (b.champion) banner = `😐 <b>${esc(team(b.champion).name)}</b> wins the Mediocre Bowl`;
  } else {
    $('bracket').innerHTML = `<div class="rounds">${b.rounds.map((r, k) => renderRound(r, k, B)).join('')}</div>`;
    if (b.champion) banner = tab === 'playoffs'
      ? `🏆 <b>${esc(team(b.champion).name)}</b> are the champions`
      : `💩 <b>${esc(team(b.champion).name)}</b> take the Shit Bowl`;
  }
  $('banner').hidden = !banner;
  $('banner').innerHTML = banner;
}

function renderRound(round, k, B) {
  const head = `<h3>${esc(B.rounds[k] || `Round ${k + 1}`)} <small>Week ${round.week}</small></h3>`;
  const byes = round.byes.map(id => {
    const t = team(id);
    return `<div class="bye ${isMe(id) ? 'mine' : ''}"><span class="seed">${state.seeds[B.key].indexOf(id) + 1}</span>${avatar(t, 'sm')}<span class="nm">${esc(t.name)}</span><span class="muted">Bye</span></div>`;
  });
  return `<section class="round">${head}<div class="games">${round.games.map(g => renderGame(g, B)).join('')}${byes.join('')}</div></section>`;
}

function gameState(g) {
  const wk = state.weeks[g.week];
  if (g.a == null || g.b == null) return { cls: 'pending', label: '' };
  if (g.decided) return { cls: 'final', label: wk?.official ? 'Final' : 'Final · awaiting Sleeper' };
  if (!wk?.matchups) return { cls: 'upcoming', label: `Week ${g.week}` };
  const la = lineupFor(g.week, g.a), lb = lineupFor(g.week, g.b);
  if (!la || !lb) return { cls: 'upcoming', label: '' };
  const toPlay = la.toPlay + lb.toPlay, playing = la.playing + lb.playing;
  if (!wk.games) return { cls: 'live', label: 'In progress' };
  if (playing === 0 && la.done + lb.done === 0) {
    const first = [...la.starters, ...lb.starters].map(p => p.game?.start).filter(Boolean).sort((x, y) => x - y)[0];
    return { cls: 'upcoming', label: first ? `Starts ${kickoff(first)}` : 'Upcoming' };
  }
  return { cls: 'live', label: `${playing ? `<span class="dot"></span>${playing} playing · ` : ''}${toPlay} to play` };
}

function lineupFor(week, id) {
  const wk = state.weeks[week];
  const entry = wk?.matchups?.get(id);
  if (!entry) return null;
  return lineup(entry, state.league.rosterPositions, wk);
}

function teamRow(g, side, B, st) {
  const id = side === 'A' ? g.a : g.b;
  const seed = side === 'A' ? g.seedA : g.seedB;
  if (id == null) {
    const label = g.pending === 'lowest' ? 'Lowest seed left' : B.losing ? 'Loser goes on' : 'Winner';
    return `<div class="side tbd"><span class="seed"></span><span class="av sm"></span><span class="nm">${label}</span><span class="score"></span></div>`;
  }
  const t = team(id);
  const score = side === 'A' ? g.scoreA : g.scoreB;
  const other = side === 'A' ? g.scoreB : g.scoreA;
  const lu = st.cls !== 'pending' ? lineupFor(g.week, id) : null;
  const ahead = score != null && other != null && score > other && st.cls !== 'upcoming';
  const adv = g.advancer === id;
  const mark = adv ? `<span class="adv" title="${B.losing ? 'Lost, so goes on' : 'Goes through'}">${B.losing ? '💩' : '✓'}</span>` : '';
  const proj = lu?.live != null && (st.cls === 'live' || st.cls === 'upcoming') ? `<small>proj ${pts1(lu.live)}</small>` : '';
  return `<div class="side ${ahead ? 'ahead' : ''} ${adv ? 'through' : ''} ${g.decided && !adv ? 'out' : ''} ${isMe(id) ? 'mine' : ''}">
    <span class="seed">${seed ?? ''}</span>${avatar(t, 'sm')}<span class="nm">${esc(t.name)}${mark}</span>
    <span class="score">${st.cls === 'upcoming' || score == null ? '' : pts(score)}${proj}</span></div>`;
}

function renderGame(g, B) {
  const st = gameState(g);
  const rows = teamRow(g, 'A', B, st) + teamRow(g, 'B', B, st);
  const meta = st.label ? `<div class="meta ${st.cls}">${st.label}</div>` : '';
  if (g.a == null || g.b == null || st.cls === 'upcoming' && !state.weeks[g.week]?.matchups) {
    return `<div class="game ${st.cls}">${rows}${meta}</div>`;
  }
  return `<button type="button" class="game ${st.cls}" data-week="${g.week}" data-a="${g.a}" data-b="${g.b}" aria-label="Open ${esc(team(g.a).name)} v ${esc(team(g.b).name)}, week ${g.week}">${rows}${meta}</button>`;
}

function renderSeries(s) {
  const [a, b] = state.seeds.mediocre;
  if (a == null || b == null) return '<p class="muted">No Mediocre Bowl this season.</p>';
  const B = BRACKETS.mediocre;
  const base = state.league.playoffs.teams;
  const head = `<div class="series-score">
    <div class="${isMe(a) ? 'mine' : ''}">${avatar(team(a))}<b>${esc(team(a).name)}</b><span class="muted">seed ${base + 1}</span></div>
    <div class="tally">${s.winsA}<span>–</span>${s.winsB}<small>${s.totalA || s.totalB ? `${pts(s.totalA)}–${pts(s.totalB)} pts` : 'best of three'}</small></div>
    <div class="${isMe(b) ? 'mine' : ''}">${avatar(team(b))}<b>${esc(team(b).name)}</b><span class="muted">seed ${base + 2}</span></div>
  </div>`;
  const games = s.games.map((g, k) => {
    const gg = { ...g, seedA: base + 1, seedB: base + 2, advancer: g.winner };
    return `<section class="round"><h3>Game ${k + 1} <small>Week ${g.week}</small></h3><div class="games">${renderGame(gg, B)}</div></section>`;
  });
  return head + `<div class="rounds">${games.join('')}</div>`;
}

// This week's NFL games: kickoff, live clock and score, or the final score.
function renderNfl() {
  const week = currentWeek();
  const games = [...weekGames(week)].sort((x, y) => x.start - y.start);
  $('nfl-card').hidden = !games.length;
  if (!games.length) return;
  const live = games.filter(g => g.state === 'in').length;
  const done = games.filter(g => g.state === 'post').length;
  $('nfl-title').textContent = `NFL games · week ${week}`;
  $('nfl-sub').textContent = `${done} of ${games.length} final${live ? ` · ${live} live` : ''}. Scores and clocks from ESPN.`;
  $('nfl').innerHTML = games.map(g => {
    const side = (t, other) => `<div class="nt ${g.state !== 'pre' && t.score > other.score ? 'ahead' : ''}"><b>${esc(t.team)}</b>${g.state === 'in' && g.possession && g.possession === t.espnId ? `<span class="ball" title="${g.redZone ? 'In the red zone' : 'Has the ball'}">${g.redZone ? '🔴' : '🏈'}</span>` : ''}<span>${g.state === 'pre' ? '' : t.score}</span></div>`;
    const when = g.state === 'pre' ? esc(kickoff(g.start))
      : g.state === 'post' ? (g.period > 4 ? 'Final/OT' : 'Final')
      : `<span class="dot"></span>${/half/i.test(g.detail) ? 'Half-time' : g.period > 4 ? `OT ${esc(g.displayClock)}` : `Q${g.period} ${esc(g.displayClock)}`}`;
    return `<div class="ngame ${g.state}">${side(g.away, g.home)}${side(g.home, g.away)}<div class="meta ${g.state === 'in' ? 'live' : ''}">${when}</div></div>`;
  }).join('');
}

function renderSeeds() {
  const key = tab;
  const ids = state.seeds[key];
  const notes = key === 'shitbowl' ? state.notes.shitbowl : state.notes.playoffs;
  const offset = key === 'mediocre' ? state.league.playoffs.teams : 0;
  const divName = id => state.league.divisions.find(d => d.id === team(id).divisionId)?.name || '';
  $('seeds').innerHTML = ids.map((id, k) => {
    const t = team(id);
    const rec = t.t ? `${t.w}-${t.l}-${t.t}` : `${t.w}-${t.l}`;
    const note = notes.get(id);
    return `<li class="${isMe(id) ? 'mine' : ''}"><span class="seed">${k + 1 + offset}</span>${avatar(t, 'sm')}<span><b>${esc(t.name)}</b> <span class="muted">${rec} · ${esc(divName(id))}${!hideManagers && t.owner ? ` · ${esc(t.owner)}` : ''}</span>${note ? `<small>${esc(note)}</small>` : ''}</span></li>`;
  }).join('');
}

function renderNotes() {
  $('notes').innerHTML = `<h3>How it works</h3>
    <ul>
      <li>Seeds come from the final regular-season standings, with the constitution's tiebreakers (Art. VI). Two tied teams: head-to-head, then division record if they share a division, then Breakdown (the all-play record). Three or more: division record if all share a division, otherwise straight to Breakdown, and the whole group is ranked on it in one go. The Shit Bowl uses the inverse of each step.</li>
      <li>A tied bracket game goes to the higher seed; in the Shit Bowl the lower seed number stays in.</li>
      <li>Scores are Sleeper's, pulled automatically every minute while an NFL game is live (every 5 minutes otherwise). Projections use Sleeper's projections and this league's scoring; during a game a player's projection shrinks with the time left. Game clocks come from ESPN.</li>
      <li>A round is settled once every NFL game of its week is over; Sleeper can still apply stat corrections until it closes the week.</li>
    </ul>
    <p>Add <code>?league=&lt;sleeper league id&gt;</code> to the URL for another Sleeper league.</p>`;
}

// ---------- matchup dialog ----------

function gameInfo(p) {
  const g = p.game;
  if (!p.team) return '';
  if (!g) return 'BYE';
  const home = g.home.team === p.team;
  const us = home ? g.home : g.away, them = home ? g.away : g.home;
  const vs = `${home ? 'vs' : '@'} ${them.team}`;
  if (g.state === 'pre') return `${vs} · ${kickoff(g.start)}`;
  if (g.state === 'post') {
    const r = us.score > them.score ? 'W' : us.score < them.score ? 'L' : 'T';
    return `${vs} · <b>${r}</b> ${us.score}–${them.score}`;
  }
  const when = /half/i.test(g.detail) ? 'Half' : g.period > 4 ? `OT ${g.displayClock}` : `Q${g.period} ${g.displayClock}`;
  const ball = g.possession && g.possession === us.espnId ? ` <span class="ball" title="${g.redZone ? 'In the red zone' : 'Has the ball'}">${g.redZone ? '🔴' : '🏈'}</span>` : '';
  return `${vs} · <span class="clock">${when}</span> · ${us.score}–${them.score}${ball}`;
}

function playerCell(p, side) {
  if (!p) return `<div class="pl ${side} none"></div>`;
  if (p.empty) return `<div class="pl ${side} empty"><div class="who"><b>Empty</b></div><div class="pp"><b>0.00</b></div></div>`;
  const inj = p.injury ? `<span class="inj inj-${esc(p.injury)}" title="${esc(p.injuryLong)}">${esc(p.injury)}</span>` : '';
  const proj = p.projected != null ? `proj ${pts1(p.projected)}` : '';
  return `<div class="pl ${side} st-${p.status}">
    <div class="who">
      <div class="name"><b class="nf">${esc(p.name)}</b><b class="ns">${esc(p.short)}</b>${inj}</div>
      <div class="sub"><span>${esc(p.position)}${p.position !== 'DEF' && p.team ? ` · ${esc(p.team)}` : ''}</span><span class="sep"> · </span><span class="gm">${gameInfo(p)}</span></div>
      ${p.line ? `<div class="line">${esc(p.line)}</div>` : ''}
    </div>
    <div class="pp"><b>${p.status === 'pre' ? '–' : pts(p.points)}</b><small>${proj}</small></div>
  </div>`;
}

function renderMatchup() {
  const { week, a, b } = openGame;
  const wk = state.weeks[week];
  const la = lineupFor(week, a), lb = lineupFor(week, b);
  const dlg = $('matchup');
  if (!la || !lb) { dlg.querySelector('.body').innerHTML = '<p class="muted">No lineups for this week yet.</p>'; return; }
  const ta = team(a), tb = team(b);
  const key = bracketOf(a);
  const B = BRACKETS[key];
  const seed = id => state.seeds[key].indexOf(id) + 1 + (key === 'mediocre' ? state.league.playoffs.teams : 0);
  const st = gameState({ week, a, b, decided: !!wk?.decided });
  const sideHead = (t, lu, side) => `<div class="th ${side} ${isMe(t.id) ? 'mine' : ''}">
      ${avatar(t)}<div><b>${esc(t.name)}</b><span class="muted">#${seed(t.id)} · ${t.w}-${t.l}${t.t ? `-${t.t}` : ''}</span></div>
      <div class="big">${pts(lu.points)}</div>
      <div class="muted small">${lu.projected != null ? `proj ${pts1(wk?.decided ? lu.projected : lu.live)}` : ''}${lu.toPlay + lu.playing ? ` · ${lu.playing ? `${lu.playing} playing, ` : ''}${lu.toPlay} to play` : ''}</div>
    </div>`;
  const rows = la.starters.map((p, k) => `<div class="prow">${playerCell(p, 'l')}<div class="slot">${esc(slotLabel(p.slot || lb.starters[k]?.slot))}</div>${playerCell(lb.starters[k], 'r')}</div>`);
  const nb = Math.max(la.bench.length, lb.bench.length);
  const bench = Array.from({ length: nb }, (_, k) => `<div class="prow bench">${playerCell(la.bench[k], 'l')}<div class="slot">${esc(slotLabel(la.bench[k]?.slot || lb.bench[k]?.slot || 'BN'))}</div>${playerCell(lb.bench[k], 'r')}</div>`);
  dlg.querySelector('.title').innerHTML = `${B.emoji} ${B.name} · week ${week} <span class="meta ${st.cls}">${st.label}</span>`;
  dlg.querySelector('.body').innerHTML = `
    <div class="mhead">${sideHead(ta, la, 'l')}<div class="vs">v</div>${sideHead(tb, lb, 'r')}</div>
    <div class="plist">${rows.join('')}</div>
    <h4>Bench</h4>
    <div class="plist">${bench.join('')}</div>
    ${wk?.stats ? '' : '<p class="muted small">Loading stat lines…</p>'}`;
}

const slotLabel = s => ({ FLEX: 'FLX', SUPER_FLEX: 'SF', REC_FLEX: 'RWF', WRRB_FLEX: 'W/R', BN: 'BN', IR: 'IR' }[s] || s || '');

async function openMatchup(week, a, b) {
  openGame = { week: Number(week), a: Number(a), b: Number(b) };
  const dlg = $('matchup');
  renderMatchup();
  if (!dlg.open) dlg.showModal();
  await Promise.all([loadProjectionsFor(openGame.week), loadStatsFor(openGame.week)]);
  if (openGame) renderMatchup();
}

// ---------- events ----------

root.addEventListener('click', e => {
  const btn = e.target.closest('[data-week][data-a][data-b]');
  if (btn) openMatchup(btn.dataset.week, btn.dataset.a, btn.dataset.b);
});
$('matchup').addEventListener('close', () => { openGame = null; });
$('matchup').addEventListener('click', e => { if (e.target === $('matchup')) $('matchup').close(); });
$('close-matchup').addEventListener('click', () => $('matchup').close());
$('my-team').addEventListener('change', e => {
  myTeam = e.target.value || null;
  try { myTeam ? localStorage.setItem(storeKey, myTeam) : localStorage.removeItem(storeKey); } catch { /* ignore */ }
  if (state) render();
});
$('refresh').addEventListener('click', async () => {
  if (!state) return loadAll();
  $('refresh').disabled = true;
  try {
    await Promise.all(activeWeeks().map(w => loadWeek(w, true)));
    if (openGame) await loadStatsFor(openGame.week);
    state.loadedAt = new Date();
    render();
  } finally { $('refresh').disabled = false; schedule(); }
});
window.addEventListener('hashchange', () => {
  const k = location.hash.slice(1);
  if (BRACKETS[k]) { tab = k; if (state) render(); }
});

loadAll();
