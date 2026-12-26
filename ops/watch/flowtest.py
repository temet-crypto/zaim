#!/usr/bin/env python3
"""ZAIM flow test: the real API and the real engine, end to end, on testnet.

Nightly from cron on the site server. It starts a private copy of the live API
image on testnet (its own wallets folder, a port on localhost only, nothing on
mainnet), then does what a person does:

  1. open the two test wallets that hold testnet coins
  2. create a wallet, sign out, and restore it from its seed
  3. send coins with a memo from one test wallet to the other
  4. see them arrive, with the memo, in the other wallet's history and inbox
  5. on Sundays, send a message (the fixed shape, padded kind)
  6. sign out of everything

The result goes to flow.json, which watch.py reads: it alerts on a failure,
on low test coins, and when the test stops running. Testnet coins have no
value. The two test wallets' seeds live in flow/seeds.json (600), nowhere else.

  flowtest.py            one run
  flowtest.py --setup    first time only: create the two test wallets and
                         print the address to send testnet coins to
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
FLOW_DIR = os.path.join(HERE, "flow")
WALLETS = os.path.join(FLOW_DIR, "wallets")
SEEDS = os.path.join(FLOW_DIR, "seeds.json")
RESULT = os.path.join(HERE, "flow.json")
RUNNING = os.path.join(HERE, "flow.running")
NAME = "zaim-flowtest"
PORT = 18080
BASE = f"http://127.0.0.1:{PORT}"
SERVER = os.environ.get("FLOW_SERVER", "https://testnet.zec.rocks:443")
ZATS_PER_ZEC = 100_000_000
SEND_ZATS = 10_000
LOW_FUNDS_ZATS = 300_000           # about ten nights of fees
MINUTE = 60
START_LIMIT = 2 * MINUTE
SYNC_LIMIT = 20 * MINUTE
# The test wallets scan every block since their last run: a day's worth in a
# minute or two, but weeks of them after a long gap (or on the first run).
CATCH_UP_LIMIT = 60 * MINUTE
ARRIVE_LIMIT = 30 * MINUTE
POLL = 15
SETTLE = 90                        # an open wallet scans its new blocks within this
QUIET_READS = 4                    # POLL apart: longer than the API's 30 second cache
STOP_GRACE = 150
SUNDAY = 6
FULL = 100.0
UID = f"{os.getuid()}:{os.getgid()}"
clock, pause = time.time, time.sleep     # tests swap these for a fake clock
# An answer's text goes into flow.json and from there into an alert: never an
# address, txid or key in it.
LONG_VALUE = re.compile(r"[A-Za-z0-9]{20,}")


class FlowFailed(Exception):
    pass


def log(line: str) -> None:
    print(f"{dt.datetime.now(dt.timezone.utc):%Y-%m-%d %H:%M:%S}Z flow: {line}", flush=True)


def docker(*args: str, timeout: int = 120) -> tuple[int, str]:
    p = subprocess.run(["docker", *args], capture_output=True, text=True, timeout=timeout)
    return p.returncode, (p.stdout if p.returncode == 0 else p.stderr).strip()


def api(method: str, path: str, token: str = "", body: dict | None = None, timeout: int = 900) -> tuple[int, dict]:
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read() or b"{}").get("detail", "")
        except ValueError:
            detail = ""
        return e.code, {"detail": str(detail)[:200]}
    except (urllib.error.URLError, OSError, ValueError) as e:
        return 0, {"detail": str(e)[:200]}


def must(step: str, status: int, reply: dict) -> dict:
    if status != 200:
        detail = LONG_VALUE.sub("[value]", str(reply.get("detail", "")))
        raise FlowFailed(f"{step} (answer {status}: {detail})")
    return reply


def start_api() -> None:
    if "testnet" not in SERVER:
        raise FlowFailed("start the test API (it runs on testnet only, never with real money)")
    rc, image = docker("inspect", "-f", "{{.Image}}", "zaim-api")
    if rc != 0:
        raise FlowFailed("find the live API image")
    docker("rm", "-f", NAME)          # only the flow test's own container
    os.makedirs(WALLETS, mode=0o700, exist_ok=True)
    rc, out = docker("run", "-d", "--rm", "--init", "--name", NAME, "--user", UID,
                     "--memory", "1500m", "--memory-swap", "1500m", "--cpus", "1.5", "--cpu-shares", "256",
                     "--pids-limit", "1024",
                     "--ulimit", "core=0", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
                     "--read-only", "--tmpfs", "/tmp:rw,nosuid,nodev,size=300m", "-e", "HOME=/tmp",
                     "-e", "ZCASH_CHAIN=testnet", "-e", f"LIGHTWALLETD_SERVER={SERVER}", "-e", f"ZAIM_SERVERS={SERVER}",
                     "-e", "WALLET_DIR=/app/wallets", "-e", "ZECWALLET_CLI=/app/zingo-cli", "-e", "ZAIM_CLI=/app/zingo-cli",
                     "-v", f"{WALLETS}:/app/wallets", "-p", f"127.0.0.1:{PORT}:8000", image)
    if rc != 0:
        raise FlowFailed(f"start the test API ({out[-200:]})")
    deadline = clock() + START_LIMIT
    while clock() < deadline:
        status, health = api("GET", "/api/health", timeout=10)
        if status == 200 and health.get("status") == "ok":
            return
        pause(3)
    raise FlowFailed("start the test API (no health answer)")


def stop_api() -> None:
    docker("stop", "-t", str(STOP_GRACE), NAME, timeout=STOP_GRACE + 60)


def wallet_entries() -> set[str]:
    """Wallet folders and sealed files only: the API's own _files stay."""
    names = os.listdir(WALLETS) if os.path.isdir(WALLETS) else []
    return {n for n in names if n.startswith(("zw_", "new_"))}


def wallet_prefix(seed: str) -> str:
    """The API's folder name for a seed's wallet: zw_ and its fingerprint."""
    norm = " ".join(seed.strip().lower().split())
    return "zw_" + hashlib.sha256(("zaim-fp-v1:" + norm).encode()).hexdigest()[:16]


def throwaway_entries(before: set[str], made: list[str], seeds: dict) -> set[str]:
    """What the run's new wallet left behind: files named for its own seed,
    and half made new_ folders. Never anything of the two test wallets."""
    keep = tuple(wallet_prefix(entry["seed"]) for entry in seeds.values())
    return {n for n in wallet_entries() - before
            if (n.startswith(tuple(made)) or n.startswith("new_")) and not n.startswith(keep)}


def remove_entries(names: set[str]) -> None:
    for name in names:
        path = os.path.join(WALLETS, name)
        if os.path.isdir(path):
            subprocess.run(["rm", "-rf", "--", path], check=False)
        elif os.path.exists(path):
            os.remove(path)


def confirmed_zats(balance: dict) -> int:
    return sum(int(v) for k, v in balance.items()
               if k.startswith("confirmed_") and k.endswith("_balance") and isinstance(v, int))


def synced(token: str, step: str, limit: int = SYNC_LIMIT) -> dict:
    """Waits until the wallet has scanned its new blocks, then returns its
    balance. The API shows progress only while a scan runs and nothing once it
    is done, and it answers from a cache it refreshes after 30 seconds. So done
    means: no progress and the same balance for QUIET_READS reads in a row
    (over a minute, so the cache was refreshed in between), at least SETTLE
    seconds after the wallet opened."""
    opened = clock()
    quiet, last = 0, None
    while True:
        reply = must(step, *api("GET", "/api/wallet/balance", token))
        progress, balance = reply.get("syncing"), reply.get("balance")
        still = (progress is None or float(progress) >= FULL) and balance and balance == last
        quiet = quiet + 1 if still else 0
        last = balance
        if quiet >= QUIET_READS and clock() - opened >= SETTLE:
            return balance
        if clock() - opened > limit:
            raise FlowFailed(f"{step} (still scanning after {limit // MINUTE} minutes)")
        pause(POLL)


def sign_out(token: str, step: str) -> None:
    """Signing out must seal the wallet: its keys never stay on disk in the clear."""
    if not must(step, *api("POST", "/api/wallet/logout", token)).get("sealed"):
        raise FlowFailed(f"{step} (the wallet stayed unsealed after sign out)")


def addresses_of(token: str, step: str) -> dict:
    reply = must(step, *api("GET", "/api/wallet/address", token))
    if not str(reply.get("ua_address", "")).startswith("utest1"):
        raise FlowFailed(f"{step} (no testnet address)")
    return {"ua": reply["ua_address"], "z": reply.get("z_address", "")}


def open_wallet(entry: dict, step: str) -> tuple[str, dict]:
    reply = must(step, *api("POST", "/api/wallet/open",
                            body={"seed_phrase": entry["seed"], "birthday": entry["birthday"]}))
    return reply["token"], addresses_of(reply["token"], step)


def create_wallet(step: str) -> dict:
    reply = must(step, *api("POST", "/api/wallet/create"))
    seed = reply.get("seed", {})
    if len(str(seed.get("seed", "")).split()) != 24 or not seed.get("birthday"):
        raise FlowFailed(f"{step} (no 24 word seed and birthday)")
    address = addresses_of(reply["token"], step)["ua"]
    return {"token": reply["token"], "seed": seed["seed"], "birthday": int(seed["birthday"]), "address": address}


def arrived(token: str, memo: str, step: str) -> None:
    deadline = clock() + ARRIVE_LIMIT
    while True:
        txs = must(step, *api("GET", "/api/wallet/transactions", token)).get("transactions", [])
        mined = [t for t in txs if isinstance(t, dict) and memo in json.dumps(t.get("memos") or t.get("memo") or "")
                 and str(t.get("status", "")).lower() in ("confirmed", "mined")]
        if mined:
            return
        if clock() > deadline:
            raise FlowFailed(f"{step} (not mined after {ARRIVE_LIMIT // MINUTE} minutes)")
        pause(POLL)


def in_inbox(token: str, text: str, senders: set[str], step: str) -> None:
    """The text is in the inbox, and when senders are given, it names one of
    the sender's addresses as where to reply."""
    deadline = clock() + ARRIVE_LIMIT
    while True:
        reply = must(step, *api("GET", "/api/messages", token))
        found = [m for m in reply.get("messages", []) if text in str(m.get("memo", ""))]
        if found and (not senders or any(m.get("from") in senders for m in found)):
            return
        if clock() > deadline:
            raise FlowFailed(f"{step} (not in the inbox after {ARRIVE_LIMIT // MINUTE} minutes)")
        pause(POLL)


def run_flow(seeds: dict, now: dt.datetime, before: set[str], made: list[str]) -> dict:
    facts: dict = {}
    step = "open the test wallets"
    tokens, addresses, balances = {}, {}, {}
    for name in ("f", "g"):
        tokens[name], addresses[name] = open_wallet(seeds[name], step)
    step = "scan the test wallets"
    for name in ("f", "g"):
        balances[name] = confirmed_zats(synced(tokens[name], step, CATCH_UP_LIMIT))
    facts["test_coins"] = sum(balances.values())
    facts["low_funds"] = facts["test_coins"] < LOW_FUNDS_ZATS
    facts["fund_address"] = addresses["f"]["ua"]   # where to send more test coins

    # Made after the test wallets reported the tip, a new wallet starts near
    # it, as on the live server. Made first, it would scan weeks of blocks.
    step = "create a wallet"
    fresh = create_wallet(step)
    made.append(wallet_prefix(fresh["seed"]))
    step = "sign out of the new wallet"
    sign_out(fresh["token"], step)
    remove_entries(throwaway_entries(before, made, seeds))   # so the open restores it from the chain
    step = "restore the new wallet from its seed"
    reply = must(step, *api("POST", "/api/wallet/open",
                            body={"seed_phrase": fresh["seed"], "birthday": fresh["birthday"]}))
    if addresses_of(reply["token"], step)["ua"] != fresh["address"]:
        raise FlowFailed(f"{step} (a different address came back)")
    synced(reply["token"], step)
    sign_out(reply["token"], step)
    del fresh

    sender = max(balances, key=balances.get)
    receiver = "g" if sender == "f" else "f"
    step = "send with a memo"
    if balances[sender] < SEND_ZATS * 2:
        raise FlowFailed(f"{step} (the test wallets are out of testnet coins)")
    memo = f"zaim flow test {now:%Y-%m-%d %H:%M}"
    must(step, *api("POST", "/api/wallet/send", tokens[sender],
                    {"to_address": addresses[receiver]["ua"], "amount": SEND_ZATS / ZATS_PER_ZEC, "memo": memo}))
    step = "see the payment arrive"
    arrived(tokens[receiver], memo, step)
    step = "read the memo in the inbox"
    in_inbox(tokens[receiver], memo, set(), step)
    if now.weekday() == SUNDAY:
        step = "send a message"
        text = f"zaim flow message {now:%Y-%m-%d}"
        must(step, *api("POST", "/api/message/send", tokens[sender],
                        {"to_address": addresses[receiver]["ua"], "message": text}))
        step = "read the message and who sent it"
        in_inbox(tokens[receiver], text, set(addresses[sender].values()) - {""}, step)
        facts["message"] = True
    step = "sign out of the test wallets"
    for name in ("f", "g"):
        sign_out(tokens[name], step)
    return facts


def setup() -> int:
    if os.path.exists(SEEDS):
        print("seeds.json exists; the test wallets are already set up")
        return 1
    start_api()
    try:
        seeds = {}
        for name in ("f", "g"):
            made = create_wallet("create a test wallet")
            seeds[name] = {"seed": made["seed"], "birthday": made["birthday"]}
            must("sign out", *api("POST", "/api/wallet/logout", made["token"]))
            if name == "f":
                print(f"send testnet coins to: {made['address']}")
        fd = os.open(SEEDS, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(seeds, f)
        print("saved the two test wallets to flow/seeds.json (600)")
    finally:
        stop_api()
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="ZAIM flow test on testnet")
    parser.add_argument("--setup", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    os.makedirs(FLOW_DIR, mode=0o700, exist_ok=True)
    if args.setup:
        return setup()
    with open(SEEDS) as f:
        seeds = json.load(f)
    started = time.time()
    now = dt.datetime.now(dt.timezone.utc)
    result = {"ts": int(started), "ok": False, "step": "start the test API", "secs": 0}
    with open(RUNNING, "w") as f:
        f.write(str(int(started)))
    before, made = wallet_entries(), []
    # Start with nobody signed in: sign ins a crashed run left behind would
    # count as live, and sign out then leaves the wallet unsealed.
    if os.path.exists(os.path.join(WALLETS, "_sessions.json")):
        os.remove(os.path.join(WALLETS, "_sessions.json"))
    try:
        start_api()
        result.update(run_flow(seeds, now, before, made))
        result.update(ok=True, step="done")
    except FlowFailed as e:
        result["step"] = str(e)
    except Exception as e:  # noqa: BLE001 - any crash is a failed run, said plainly
        result["step"] = f"the test itself crashed ({type(e).__name__})"
    finally:
        stop_api()
        remove_entries(throwaway_entries(before, made, seeds))   # after the API stopped writing, pass or fail
        result["secs"] = round(time.time() - started)
        with open(RESULT + ".part", "w") as f:
            json.dump(result, f)
        os.replace(RESULT + ".part", RESULT)
        os.remove(RUNNING)
    log(json.dumps(result))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
