#!/usr/bin/env python3
"""Measures how many open wallets the site server carries on the live engine.

Each open wallet is a zingo-cli session plus its Nym mixnet proxies, and those
keep cover traffic going whether or not anyone is looking. This opens N
throwaway mainnet wallets at once from the live image (the way watch.py's
canary does), holds them open, and samples their CPU and memory, the server's
load and the live API's response time. It starts only while nobody has a
wallet open, and stops early if someone signs in or memory runs low.

    capacity.py 1 2 4      the counts to try, in order

Rerun it after every engine change and put the result in watch.env as
WATCH_CAPACITY, so the watch warns before the server is overloaded.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import watch  # noqa: E402

SAMPLE_EVERY = 10
SAMPLES = 12
SCAN_LIMIT = 600
# Each wallet stays open this long after its own scan: past the slowest
# scan and the whole sampling window, so none quits while it is measured.
# Sampling ends with stop_all(), so the run never waits this out.
HOLD = SCAN_LIMIT + SAMPLES * SAMPLE_EVERY + 300
HEADROOM = 0.75            # plan for three quarters of the CPUs
MEM_RESERVE_MB = 600       # left for the API, nginx, Tor and the system
MEM_FLOOR_MB = 500         # stop early below this
PREFIX = "zaim-watch-load-"


def mem_available_mb() -> int:
    with open("/proc/meminfo") as f:
        for line in f:
            if line.startswith("MemAvailable:"):
                return int(line.split()[1]) // 1024
    return 0


def live_sessions(site: str) -> int:
    status, _, body = watch.http(site + "/api/health")
    try:
        return int(json.loads(body).get("engine_sessions", 0)) if status == 200 else -1
    except ValueError:
        return -1


def api_ms(site: str) -> float:
    started = time.time()
    status, _, _ = watch.http(site + "/api/health")
    return round((time.time() - started) * 1000) if status == 200 else -1


def stats(names: list[str]) -> dict[str, tuple[float, float]]:
    """CPU percent and MiB per running wallet. One that is quitting answers
    "--" or "0B": it counts as missing, never as a wallet that costs nothing."""
    rc, out = watch.docker("stats", "--no-stream", "--format", "{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}", *names)
    scale = {"KiB": 1 / 1024, "MiB": 1, "GiB": 1024}
    found = {}
    for line in out.splitlines() if rc == 0 else []:
        try:
            name, cpu, mem = line.split("|")
            used = mem.split("/")[0].strip()
            unit = next(u for u in scale if used.endswith(u))
            found[name] = (float(cpu.strip().rstrip("%")), float(used[: -len(unit)]) * scale[unit])
        except (ValueError, StopIteration):
            continue
    return found


def stop_all(names: list[str]) -> None:
    for name in names:
        watch.docker("rm", "-f", name)      # throwaway wallets in memory only


def measure(count: int, image: str, server: str, tip: int, site: str) -> dict:
    names = [f"{PREFIX}{i}" for i in range(count)]
    stop_all(names)
    procs, scanned = [], {}

    def follow(name: str, proc: subprocess.Popen) -> None:
        for line in proc.stdout:
            if '"scanned": true' in line:
                scanned[name] = time.time()

    try:     # whatever happens, no test wallet is left running on the live server
        for name in names:
            proc = subprocess.Popen(watch.canary_command(name, image, server, tip - watch.CANARY_LOOKBACK, HOLD),
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            procs.append(proc)
            threading.Thread(target=follow, args=(name, proc), daemon=True).start()
        started = time.time()
        while len(scanned) < count and time.time() - started < SCAN_LIMIT:
            if live_sessions(site) != 0 or mem_available_mb() < MEM_FLOOR_MB:
                return {"count": count, "error": "someone opened a wallet or memory ran low while scanning; stopped"}
            time.sleep(2)
        if len(scanned) < count:
            return {"count": count, "error": f"{count - len(scanned)} wallets did not finish scanning"}
        samples = []
        for _ in range(SAMPLES):
            if live_sessions(site) != 0:
                return {"count": count, "error": "someone opened a wallet; stopped"}
            if mem_available_mb() < MEM_FLOOR_MB:
                return {"count": count, "error": "memory ran low; stopped"}
            found = stats(names)
            if len(found) != count:
                return {"count": count, "error": f"{count - len(found)} wallets stopped while being measured"}
            samples.append({"cpu": sum(c for c, _ in found.values()), "mem": max(m for _, m in found.values()),
                            "load": os.getloadavg()[0], "api_ms": api_ms(site)})
            time.sleep(SAMPLE_EVERY)
    finally:
        stop_all(names)
        for proc in procs:
            try:
                proc.wait(timeout=watch.MINUTE)
            except subprocess.TimeoutExpired:
                proc.kill()
    mean = lambda key: round(sum(s[key] for s in samples) / len(samples), 1)  # noqa: E731
    return {"count": count, "scan_secs": round(max(scanned.values()) - started),
            "cpu_total_pct": mean("cpu"), "cpu_per_wallet_pct": round(mean("cpu") / count, 1),
            "mem_per_wallet_mb": round(max(s["mem"] for s in samples)), "load_1m": mean("load"),
            "api_ms": mean("api_ms"), "api_ms_worst": max(s["api_ms"] for s in samples)}


def main() -> int:
    counts = [int(a) for a in sys.argv[1:]] or [1, 2, 4]
    cfg = watch.load_settings(os.path.join(watch.HERE, "watch.env"))
    site = cfg["WATCH_SITE"].rstrip("/")
    if live_sessions(site) != 0:
        print("someone has a wallet open; try again later")
        return 1
    image = watch.live_image()
    tip, _ = watch.chain_tip({}, time.time())
    if not image or not tip:
        print("no live image or no chain tip")
        return 1
    baseline = {"mem_available_mb": mem_available_mb(), "load_1m": os.getloadavg()[0], "api_ms": api_ms(site)}
    print(json.dumps({"baseline": baseline}), flush=True)
    results = []
    for count in counts:
        result = measure(count, image, cfg["WATCH_LIGHT_SERVER"], tip, site)
        print(json.dumps(result), flush=True)
        results.append(result)
        if "error" in result:
            break
    good = [r for r in results if "error" not in r]
    if not good:
        return 1
    worst = max(good, key=lambda r: r["cpu_per_wallet_pct"])
    cpus = os.cpu_count() or 1
    by_cpu = int(cpus * 100 * HEADROOM // max(worst["cpu_per_wallet_pct"], 1))
    by_mem = int((baseline["mem_available_mb"] - MEM_RESERVE_MB) // max(worst["mem_per_wallet_mb"], 1))
    print(json.dumps({"capacity": min(by_cpu, by_mem), "by_cpu": by_cpu, "by_memory": by_mem, "cpus": cpus}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
