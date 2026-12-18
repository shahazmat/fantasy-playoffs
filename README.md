# Playoffs

A static page that tracks our fantasy league's post-season live, using the Sleeper API. The league runs its own brackets, which Sleeper can't model, so the page works them out itself. There's no build step or backend (an optional script bundles it into one file, see below).

- **Three brackets:** the Playoffs (7 teams, seed 1 on a bye, re-seeded after the wild-card round), the Shit Bowl (the mirror image, where losing advances) and the Mediocre Bowl (the two teams in neither, best of three).
- **Live scores:** every matchup shows Sleeper's points, a live projection and how many players are still to play. While an NFL game is on, the page pulls from Sleeper every minute by itself (every 5 minutes otherwise).
- **Matchup breakdown:** select a matchup for both lineups player by player: points, projection, stat line, injury tag and the state of each player's NFL game, with the bench below.
- **This week's NFL games:** kickoff times, live clocks and scores.
- **Seeds:** the final regular-season seeding and how each tie was broken.

Seeding and tiebreakers follow the league constitution (Art. VI) and the 2026 format: 4 division winners plus 3 wild cards, weeks 15–17. The format lives in [`js/config.js`](js/config.js). Add `?weeks=12,13,14` to replay the brackets over other weeks, to preview how finished rounds look.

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

The page is built to also be served at https://tlgffl.pages.dev/playoff-picture/, inside the league record book ([shmauk/tlgffl](https://github.com/shmauk/tlgffl)), once the pull request adding it there is merged. There it uses the record book's page shell and shows team names only, never Sleeper display names or avatars (the record book never publishes managers' identities).

`node build.mjs --embed <dir>` writes the files that page uses (the modules, the scoped stylesheet and `body.html`, the markup) into tlgffl's `src/playoff-race/`. The **Sync to tlgffl** workflow (`.github/workflows/sync-tlgffl.yml`) does that on every push to `main` that changes the tracker, then opens a pull request on tlgffl (or updates the open one). A tlgffl maintainer merges it like any other change.

The workflow needs a repo secret, **`TLGFFL_TOKEN`**: a GitHub token that can push branches to shmauk/tlgffl and open pull requests there. Either:

- a **classic** token with the `public_repo` scope, made by any tlgffl maintainer (fine-grained tokens can't reach a repo owned by another personal account), or
- a **fine-grained** token made by shmauk, for shmauk/tlgffl only, with Contents and Pull requests set to read and write.

Add it under this repo's **Settings → Secrets and variables → Actions → New repository secret**. Without it the workflow skips the sync and says so in the run summary.

## Files

- `js/sleeper.js`: Sleeper API adapter for the regular season. It normalises the data, so another platform could be added alongside it.
- `js/race.js`: standings and the constitution's tiebreakers, which give the seeds.
- `js/bracket.js`: the three brackets, from the seeds and each week's scores.
- `js/live.js`: live lineups, points, stat lines and projections (Sleeper), NFL game status (ESPN).
- `js/app.js`: rendering and the once-a-minute refresh. `css/style.css` scopes every rule under `.pr`, so the page can sit inside another site.
- `js/config.js`: the league's bracket format.
- `build.mjs`: bundles everything into `dist/playoff-race.html`, or with `--embed` writes the files for tlgffl.
- `.github/workflows/sync-tlgffl.yml`: keeps tlgffl's copy up to date by pull request.
