# Playoff Race

A static page that tracks the playoff race for our fantasy league, using live data from the Sleeper API. There's no build step or backend (an optional script bundles it into one file, see below).

- **Playoff picture:** current seeds, records, division record, breakdown (all-play), form, projected wins, and odds to win the division, get the bye, and make the playoffs.
- **If the season ended today:** week-15 bracket.
- **Division standings:** games back, plus odds of winning and of finishing last.
- **What's at stake:** each team's playoff odds with a win vs. a loss this week.
- **Rooting guide:** pick your team to see who to cheer for in every game.
- **Shit Bowl:** a toggle switches every section to the inverse race (worst teams get in, inverse tiebreakers). A team can be in both.
- **Seed odds** heatmap and **remaining schedule** with strength of schedule.

Seeding and tiebreakers follow the league constitution (Art. VI), updated for the 7-team format: 4 division winners plus 3 wild cards, and only the #1 seed gets a bye. League-specific overrides live in [`js/config.js`](js/config.js).

## Run locally

ES modules need a web server (opening `index.html` as a file won't work):

```bash
python -m http.server 8765
```

Then open http://localhost:8765. Add `?league=<sleeper league id>` to view another Sleeper league.

## Host on GitHub Pages

Repo **Settings → Pages → Deploy from a branch → `main` / root**. The page fetches fresh data from Sleeper every time it's opened.

## Single-file version

To put the tracker in another repo or site, build a self-contained copy with the CSS and JS inlined (needs Node, no packages):

```bash
node build.mjs
```

This writes `dist/playoff-race.html` (or pass an output path: `node build.mjs ../other-repo/playoffs.html`). It's one file that works on any static host, including `?league=` and `#shitbowl`. Keep editing the files in `css/` and `js/` here, then rebuild to refresh the copy.

## On tlgffl.pages.dev

The tracker is also served at https://tlgffl.pages.dev/playoff-picture/, inside the league record book ([shmauk/tlgffl](https://github.com/shmauk/tlgffl)). There it uses the record book's page shell and shows team names only, never Sleeper display names or avatars (the record book never publishes managers' identities).

`node build.mjs --embed <dir>` writes the files that page uses (the modules, the scoped stylesheet and `body.html`, the markup) into tlgffl's `src/playoff-race/`. The **Sync to tlgffl** workflow (`.github/workflows/sync-tlgffl.yml`) does that on every push to `main` that changes the tracker, then opens a pull request on tlgffl (or updates the open one). A tlgffl maintainer merges it like any other change.

The workflow needs a repo secret, **`TLGFFL_TOKEN`**: a GitHub token that can push branches to shmauk/tlgffl and open pull requests there. Either:

- a **classic** token with the `public_repo` scope, made by any tlgffl maintainer (fine-grained tokens can't reach a repo owned by another personal account), or
- a **fine-grained** token made by shmauk, for shmauk/tlgffl only, with Contents and Pull requests set to read and write.

Add it under this repo's **Settings → Secrets and variables → Actions → New repository secret**. Without it the workflow skips the sync and says so in the run summary.

## Files

- `js/sleeper.js`: Sleeper API adapter. It normalises the data, so another platform could be added alongside it.
- `js/race.js`: standings, constitution tiebreakers, clinch/elimination checks, Monte Carlo simulation.
- `js/app.js`: rendering. `css/style.css` scopes every rule under `.pr`, so the tracker can sit inside another site.
- `js/config.js`: per-league overrides (playoff size, byes, first-round pairings).
- `build.mjs`: bundles everything into `dist/playoff-race.html`, or with `--embed` writes the files for tlgffl.
- `.github/workflows/sync-tlgffl.yml`: keeps tlgffl's copy up to date by pull request.
