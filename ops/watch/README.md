# ZAIM watch

Three outages in 2026 ran for 9 to 24 days while `/api/health` said "ok": the
site served as the wrong file type (Aug 21), and the network upgrades NU7
(Nov 6) and NU8 (Dec 17) stopped the wallet engine. This folder is what now
notices, on its own, with nobody's computer on.

## What runs where

| Where | When | What |
| --- | --- | --- |
| Site server, cron | every 10 minutes | `watch.py --role site` |
| Relay server, cron | every 10 minutes | `watch.py --role relay` |
| Site server, cron | nightly, 09:40 UTC | `flowtest.py` |
| GitHub Actions | hourly | `watch.py --role outside` (`.github/workflows/watch.yml` on `main`) |

**Site server** checks its containers, disk, memory and load; that the live
engine is the tested build (`engine.json` hashes); that nginx serves the
certificate certbot last renewed (certbot renews on disk and nothing reloads
nginx, so the watch reloads it after `nginx -t`); the relay server's
heartbeat and its open ports; the outside watcher's last run; the nightly flow
test's result; and once an hour the **engine canary**: a throwaway mainnet
wallet, run from the live image as `nobody` with a read only root and the
wallet in memory, scans the newest blocks over the mixnet. It fails when the
engine cannot follow the chain, when the light server runs a consensus branch
the engine does not know, or when the engine or the light server lags an
independent explorer's tip. Once a day it reads the network upgrade tables in
zebra and librustzcash and warns when an upgrade is scheduled that
`engine.json` does not list, with the days left, and again at 90, 60, 30, 14,
7, 3 and 1 days; under 14 days it fails until a new engine ships. It also
tells you about new zingolib releases and the fate of upstream PR 3383.

**Relay server** checks the AI relay's loop (the relay writes
`/data/state/health.json` after every poll: time, errors in a row, wallet
height, and whether the error was an upgrade the engine does not know); its
height against the explorer's tip; replies that sit unsent for 2 hours; any
reply in `ambiguous.json` (a send whose outcome is unknown, which needs a
person); its engine build; and the public site as a visitor sees it: the page
and its app script with the right file types, the API, ZAIM Swap, the
certificate's days left, the security headers, ports that must stay closed,
SSH taking keys only, and the domain's expiry.

**Outside** (GitHub) reads both servers' heartbeats. It speaks only when both
have gone quiet (a DigitalOcean account or region problem), or when the relay
server is quiet and the public site fails, so you never get the same alert
twice.

**Flow test** starts a private copy of the live API image on testnet (its own
wallets folder, port 18080 on localhost only), opens two test wallets that
hold testnet coins, creates a wallet, signs out, restores it from its seed,
sends a payment with a memo from one test wallet to the other, waits for it
to be mined and to show in the other's history and inbox, and on Sundays
sends a message and checks who it says it is from. Every sign out must come
back sealed: a wallet's keys never stay on disk in the clear. The canary waits while it runs. Testnet
upgrades come before mainnet ones, so this is where an upgrade shows first.

## Alerts

They go to an ntfy topic, private by its random name. On your phone: install
**ntfy**, tap **+**, type the topic name (in `watch.env` on either server,
`WATCH_ALERT_TOPIC`), tap **Subscribe**.

- A failure alerts once confirmed (most checks: two passes in a row, 20
  minutes; security and upgrade checks at once), reminds every 12 hours while
  it lasts, and says when it is fixed. Warnings remind once a day.
- Sunday at 16:00 UTC each server sends one line saying the watch is on.
- Messages are plain status lines. They never hold a seed, key, address,
  balance, amount, or anything about a user.

## Security

- Standard library Python only; nothing to install, nothing to update.
- `watch.env` (600) holds the two topic names and the heartbeat key. Nothing
  secret is in this repo. GitHub has the same three as Actions secrets.
- Heartbeats are signed (HMAC SHA-256) and dated, so someone who learns the
  heartbeat topic cannot fake a server being alive or replay an old beat.
- The workflow has no token permissions and uses no third party actions.
- The canary and the flow test run with every capability dropped, no new
  privileges, a read only root, and memory, CPU and process limits. They get a
  quarter of a person's CPU share, so people always come first.
- The relay watch reads only `health.json`, `reply_queue.json`,
  `ambiguous.json` and `inflight.json`'s age. It never opens `seal.key` or
  the wallet.

## Install or update

Copy `watch.py canary.py engine.json flowtest.py capacity.py` into
`~/zaim-watch/` on each server (`canary.py` must be 644: the canary runs as
nobody), keep `watch.env` 600, then:

    # site server (ubuntu)
    3-59/10 * * * * /usr/bin/python3 /home/ubuntu/zaim-watch/watch.py --role site >> /home/ubuntu/zaim-watch/cron.log 2>&1
    40 9 * * * /usr/bin/python3 /home/ubuntu/zaim-watch/flowtest.py >> /home/ubuntu/zaim-watch/flow.log 2>&1
    # relay server (root)
    8-59/10 * * * * /usr/bin/python3 /root/zaim-watch/watch.py --role relay >> /root/zaim-watch/cron.log 2>&1

Call the interpreter, never the bare script: a copy without its executable
bit would fail before it runs, and nothing would alert.

`watch.py --role site --test-alert` sends one test message.
`WATCH_DRY=1` prints alerts instead of sending them.

## With every engine deploy

1. Update `engine.json`: the engine tag and release date, both sha256 hashes,
   the branch ids and the upgrade heights it knows.
2. Copy it to both servers.
3. Run `capacity.py 1 2 4` on the site server while nobody has a wallet open,
   and set `WATCH_CAPACITY` in its `watch.env` to the number it prints.

## Test coins

The flow test's two wallets hold testnet coins; their seeds are in
`~/zaim-watch/flow/seeds.json` on the site server (600) and nowhere else. When
the watch says they are low, send testnet coins to `fund_address` in
`~/zaim-watch/flow.json` on the site server.

## When the outside watcher stops

GitHub turns off a scheduled workflow in a public repo after 60 days without a
commit. The site server warns 3 hours after its last run, or when its runs
fail. Turn it back on: the repo on GitHub, **Actions**, **watch**, **Enable
workflow**.
