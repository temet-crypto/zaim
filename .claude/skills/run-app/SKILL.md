---
name: run-app
description: Start and use the ZAIM web wallet (this repo) on this computer with made up data, and find its check commands. Use before testing any screen or API change.
---

# Run ZAIM with made up data

From the repo root, each in its own shell. All three listen on 127.0.0.1 only.

    npm run walk:api     # made up API on 8787 (walk/server.mjs): no wallet, no chain, no network call
    npm run walk:site    # the app on 5199, /api proxied to 8787
    npm run walk:hands   # one browser on 9444: a 1280x800 computer page and a 390x844 phone page

Up when `curl -s 127.0.0.1:8787/api/__walk/scenario` answers `{"name":"full",...}`,
`curl -s -o /dev/null -w '%{http_code}' 127.0.0.1:5199/` prints 200, and
`~/.zaim-walk-hands` exists (the hands' secret, written when they start).
Plain `npm run dev` proxies nothing, so the app has no API: use walk:site.

## Needs
- `npm ci`. Playwright for the hands: the path in walk/hands.mjs, or set WALK_PLAYWRIGHT.
- No .env file and no keys. Any seed of 12 or more words opens the made up wallet.
  The AI tab needs the checksummed made up seed in walk/server.mjs's header (never fund it).

## Never from here
- zaimwallet.com or its servers: live wallets and real ZEC. Deploys are manual and separate.
- A real seed. The hands refuse any app address that is not local.

## Main job: sign in and see the wallet
1. Post steps to the hands:
   `curl -s 127.0.0.1:9444 -H "x-walk-secret: $(cat ~/.zaim-walk-hands)" --data-binary @steps.js`
   steps.js is the body of an async function with `desktop`, `phone`, `both(fn)`,
   `see(page)`, `shot(page, name)`, `faults(page)` and `log()` (walk/hands.mjs header).
2. Open http://127.0.0.1:5199/ on both pages: the blue band reads ZEC and a made up
   price, then the My Seed and New Wallet tabs.
3. Wrong input: fill `textarea.mp-input` with `one two three`, click `text=OPEN WALLET`:
   it says PASTE YOUR FULL SEED PHRASE.
4. Fill any 12 word seed, click OPEN WALLET: the Wallet screen shows 2.6526 ZEC,
   Send, Receive, Swap and the transactions.
5. `faults(page)` is `[]` and `log()` is empty on both pages.

Other states: `curl -s 127.0.0.1:8787/api/__walk/scenario -d '{"name":"down"}'`
(or empty, syncing, migrating, viewonly); set it back to full after.
`?walk=<screen>` opens a named screen, in dev only.

## Checks
- `npx vitest run` (JS tests) and `npm run build` (dist/ is git ignored). No lint or type step exists.
- API tests, in Docker (local Python can't build the pinned packages):
  `docker run --rm -v "$PWD":/r:ro -w /r -e PYTHONDONTWRITEBYTECODE=1 python:3.12-slim sh -c "pip install -q -r api/requirements.txt pytest >/dev/null 2>&1; python -m pytest -q -p no:cacheprovider tests"`
- The look: `node ~/.claude/ai-review/look.mjs --repo "$PWD" --live https://zaimwallet.com --wait .mp-band-blue http://127.0.0.1:5199/`

## What went wrong while learning it
- The secret file appears only once walk:hands is up: wait for it before posting.
- Long lived test processes get swept: start walk:api again if 8787 stops answering.
  The hands reopen their browser alone; sign ins are kept, the open screen is not.
- Two browsers at most on this computer: the hands' and one look run.

## Stop
    for p in 8787 5199 9444; do lsof -ti tcp:$p -sTCP:LISTEN | xargs kill 2>/dev/null; done
