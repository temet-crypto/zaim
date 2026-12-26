"""Engine canary: proves the live wallet engine can still follow mainnet.

Runs inside the production image (the image the live API runs), as nobody,
with a read only root and the wallet in memory. It makes a throwaway seed
offline, restores it a few hundred blocks below the tip, scans to the tip over
the mixnet, and prints one JSON line. The wallet never holds money and its seed
never touches a disk or the output.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import time

sys.path.insert(0, "/app/api")
import zingo_session as zs  # noqa: E402

CLI = os.environ.get("CANARY_CLI", "/app/zingo-cli")
NYM = os.environ.get("CANARY_NYM", "/app/nym-proxy")
SERVER = os.environ.get("CANARY_SERVER", "https://zec.rocks:443")
CHAIN = os.environ.get("CANARY_CHAIN", "mainnet")
BIRTHDAY = os.environ.get("CANARY_BIRTHDAY", "")
SCAN_LIMIT_SEC = int(os.environ.get("CANARY_SCAN_LIMIT_SEC", "600"))
# capacity.py keeps the session open this long after the scan, to measure what
# an open wallet costs the server while its owner is idle.
HOLD_SEC = int(os.environ.get("CANARY_HOLD_SEC", "0"))
POLL_SEC = 10
QUIT_SEC = 150
FULL = 100.0
UPGRADE_ERROR = "consensus branch id"
SEED_DIR, WALLET_DIR = "/tmp/canary-seed", "/tmp/canary-wallet"

started = time.time()
result = {"ok": False, "height": 0, "server_height": 0, "branch": "", "secs": 0,
          "step": "seed", "error": "", "upgrade_error": False}


def finish(code):
    result["secs"] = round(time.time() - started)
    for d in (SEED_DIR, WALLET_DIR):
        shutil.rmtree(d, ignore_errors=True)
    print(json.dumps(result), flush=True)
    sys.exit(code)


def fail(step, error):
    text = str(error)
    result.update(step=step, error=text[:300], upgrade_error=UPGRADE_ERROR in text.lower())
    finish(1)


for d in (SEED_DIR, WALLET_DIR):
    shutil.rmtree(d, ignore_errors=True)
    os.makedirs(d)
made = subprocess.run([CLI, "--chain", CHAIN, "--offline", "--data-dir", SEED_DIR, "recovery_info"],
                      capture_output=True, text=True, timeout=120)
found = re.search(r"seed phrase:\s*([a-z ]+)", made.stdout)
shutil.rmtree(SEED_DIR, ignore_errors=True)
if not found:
    fail("seed", f"no seed from recovery_info (exit {made.returncode})")
seed = found.group(1).strip()

argv = [CLI, "--chain", CHAIN, "--server", SERVER, "--data-dir", WALLET_DIR, "--nym-proxy", NYM]
if BIRTHDAY.isdigit():
    argv += ["--birthday", BIRTHDAY]
session = zs.Session(argv, dict(os.environ, ZINGO_SEED=seed), "canary")
del seed


def ask(step, command, args=None, timeout=600):
    result["step"] = step
    try:
        return session.run(command, args, timeout=timeout)
    except Exception as e:  # noqa: BLE001 - every failure becomes the one JSON line
        tail = " | ".join(list(session.stderr_tail)[-4:])
        session.close(QUIT_SEC)
        fail(step, f"{type(e).__name__}: {e} {tail}")


info = ask("server", "info")
if isinstance(info, dict):
    result["branch"] = str(info.get("consensus_branch_id", ""))
    result["server_height"] = int(info.get("latest_block_height") or 0)
deadline = time.time() + SCAN_LIMIT_SEC
while True:
    status = ask("scan", "sync", ["status"])
    if isinstance(status, dict) and float(status.get("percentage_total_outputs_scanned") or 0) >= FULL:
        break
    if time.time() > deadline:
        session.close(QUIT_SEC)
        fail("scan", f"the scan did not finish in {SCAN_LIMIT_SEC} seconds: {json.dumps(status)[:200]}")
    time.sleep(POLL_SEC)
height = ask("height", "height")
result["height"] = int(height.get("height") or 0) if isinstance(height, dict) else 0
if HOLD_SEC:
    result["step"] = "hold"
    print(json.dumps({"scanned": True, "secs": round(time.time() - started)}), flush=True)
    time.sleep(HOLD_SEC)
result["step"] = "quit"
session.close(QUIT_SEC)
result["ok"] = result["height"] > 0
finish(0 if result["ok"] else 1)
