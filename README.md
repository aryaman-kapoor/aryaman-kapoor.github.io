# aryaman-kapoor.github.io

Personal site for Aryaman Kapoor. Plain HTML, CSS and JavaScript on GitHub Pages.

- `index.html` main page. Nothing private lives in this repo.
- `server/` small Flask service on Render (free plan):
  - relays incoming texts to the assistant task
  - serves the private dashboard at `/login` and `/dashboard`
  - shows the day's outfit from `data/outfit.json`, with clothing photos from `data/photos/`
  - shows ranked project ideas from `data/ideas.json` and other saved ideas, by category, from `data/misc.json`
  - shows the packing checklist from `data/packing.json` (give each item an id that starts with `pack-`)
  - sends a sentence typed into the bar on Home to the texting assistant, and shows its answer
  - the planner behind Plan (`web/js/planner.js`): goals, tasks, habits, year in weeks, life wheel, reset, journal, bucket list and vision board, kept in `data/plan.json` with pictures in `data/board/`
  - `make_hash.py` makes the password hash (run it on your own computer)
  - `web/` the login page and the tabbed dashboard

## How the dashboard stays private

1. Sign in with a password. The server only holds a scrypt hash of it.
2. A new device gets a 6-digit code by text. After that the device is trusted for 30 days.
3. Dashboard data lives in a separate private repo. The server reaches it with a token for that one repo, stored in Render. It writes only `data/done.json` (ticks on saved ideas and packing), `data/asks.json` (sentences typed into the bar on Home), `data/plan.json` (the planner) and `data/board/` (vision board pictures).

All secrets are set in the Render dashboard (see `render.yaml` for the names). None are committed.
