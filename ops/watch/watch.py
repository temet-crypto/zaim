#!/usr/bin/env python3
"""ZAIM watch: one pass of checks, with alerts to a phone through ntfy.

Three watchers, each covering what the others cannot see:

  site     the site server, from cron every 10 minutes: its containers, disk
           and memory, the live engine's build, the web server's certificate,
           an hourly engine canary on mainnet, the nightly testnet flow test,
           the relay server's heartbeat, the outside watcher's last run, and
           once a day the network upgrades upstream has scheduled and new
           engine releases.
  relay    the relay server, from cron every 10 minutes: the AI relay's loop,
           height and reply queue, its engine build, the site server's
           heartbeat, and the public site as a visitor sees it (pages, API,
           certificate, security headers, ports that must stay closed, SSH
           sign in, domain expiry).
  outside  GitHub Actions, hourly: speaks only when both servers have gone
           quiet, or when the relay server is quiet and the public site fails.

Alerts carry plain status lines only: never a seed, key, address, balance or
anything about a user. A failure alerts once it is confirmed, reminds every 12
hours while it lasts, and says when it is fixed. A weekly line says the watch
is on, so silence never means the watch died.

Standard library only. Settings come from a 600 env file (watch.env next to
this script) or, on GitHub, from WATCH_* secrets in the environment.
"""

from __future__ import annotations

import argparse
import datetime as dt
import fcntl
import hashlib
import hmac
import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from http.client import HTTPException

HERE = os.path.dirname(os.path.abspath(__file__))
UA = "zaim-watch/1"
MAX_BODY = 2_000_000
HTTP_TIMEOUT = 20

MINUTE, HOUR, DAY = 60, 3600, 86400
BEAT_EVERY = 19 * MINUTE            # each server's heartbeat to the other
BEAT_STALE = 60 * MINUTE            # a server is quiet after this long
BOTH_QUIET = 90 * MINUTE            # the outside watcher speaks after this long
BEAT_LOOKBACK = "3h"
REMIND_FAIL, REMIND_WARN = 12 * HOUR, 24 * HOUR
HOURLY, DAILY = 55 * MINUTE, 23 * HOUR
BLOCKS_BEHIND = 30                  # about 12 minutes of blocks
CANARY_LOOKBACK = 400               # blocks the canary scans below the tip
CANARY_TIMEOUT = 15 * MINUTE
CANARY_DEFER_MAX = 3 * HOUR         # a busy server delays the canary this long at most
SERVER_STUCK = 2 * HOUR
RELAY_LOOP_STALE = 10 * MINUTE
RELAY_ERRORS = 15                   # polls in a row, about 5 minutes
REPLY_LATE = 2 * HOUR
INFLIGHT_STUCK = 30 * MINUTE
FLOW_STALE = 30 * HOUR
FLOW_RUN_MAX = 2 * HOUR             # a flow test running longer than this has died
# Free text bound for an alert never carries an address, txid or key.
LONG_VALUE = re.compile(r"[A-Za-z0-9]{20,}")
OUTSIDE_STALE = 3 * HOUR
DISK_WARN, DISK_FAIL = 0.15, 0.08
MEM_WARN_MB = 300
LOAD_PER_CPU = 2.0
CERT_WARN_DAYS, CERT_FAIL_DAYS = 21, 10
DOMAIN_WARN_DAYS, DOMAIN_FAIL_DAYS = 45, 14
UPGRADE_FAIL_DAYS = 14
UPGRADE_REMIND_DAYS = (90, 60, 30, 14, 7, 3, 1)
WEEKLY_DAY, WEEKLY_HOUR = 6, 16     # Sunday, 16:00 UTC
NOTICE_KEEP = 400 * DAY
OUTBOX_KEEP, OUTBOX_MAX = DAY, 30   # alerts ntfy did not take wait here for the next pass
LATE_NOTE = 10 * MINUTE
MESSAGE_REFUSED = (400, 413, 422)   # ntfy refused this message itself: sending it again cannot work
HEX64 = re.compile(r"[0-9a-f]{64}")
LOG_MAX = 1_000_000
CLOSED_PORTS = (8000, 9050, 9051, 2375, 2376, 5432, 6379, 3000, 8080)
SAFE_SSH_METHODS = {"publickey"}
FALLBACK_BLOCK_SECS = 75
UPGRADE_ERROR = "consensus branch id"
IGNORED_UPGRADES = {"BEFOREOVERWINTER", "GENESIS", "ZFUTURE"}

SITE_CONTAINERS = ("zaim-api", "zaim-web", "zaim-tor")
RELAY_CONTAINER = "zai-relay-main"
CANARY_NAME = "zaim-watch-canary"
CERT_PATH = "/etc/letsencrypt/live/zaimwallet.com/fullchain.pem"
ENGINE_PATHS = {"zaim-api": ("/app/zingo-cli", "/app/nym-proxy"),
                RELAY_CONTAINER: ("/app/zingo-cli", "/usr/local/bin/nym-proxy")}
NAMES = {"zaim-api": "the wallet API", "zaim-web": "the web server", "zaim-tor": "the Tor service",
         RELAY_CONTAINER: "the AI relay"}

ZEBRA_CONSTANTS = ("https://raw.githubusercontent.com/ZcashFoundation/zebra/main/"
                   "zebra-chain/src/parameters/constants.rs")
LRZ_CONSENSUS = ("https://raw.githubusercontent.com/zcash/librustzcash/main/"
                 "components/zcash_protocol/src/consensus.rs")
ENGINE_RELEASES = "https://api.github.com/repos/zingolabs/zingolib/releases?per_page=10"
ENGINE_PR = "https://api.github.com/repos/zingolabs/zingolib/pulls/"
OUTSIDE_RUNS = ("https://api.github.com/repos/temet-crypto/zaim/actions/workflows/"
                "watch.yml/runs?per_page=5")
CHAIN_STATS = "https://api.blockchair.com/zcash/stats"
RDAP = "https://rdap.verisign.com/com/v1/domain/"


def log(line: str) -> None:
    print(f"{dt.datetime.now(dt.timezone.utc):%Y-%m-%d %H:%M:%S}Z {line}", flush=True)


# ---------------------------------------------------------------- settings

def load_settings(path: str) -> dict:
    cfg: dict = {}
    if path and os.path.isfile(path):
        if os.stat(path).st_mode & 0o077:
            os.chmod(path, 0o600)
            log("watch.env was readable by others; it is 600 now")
        with open(path) as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    key, value = line.split("=", 1)
                    cfg[key.strip()] = value.strip()
    cfg.update({k: v for k, v in os.environ.items() if k.startswith("WATCH_")})
    cfg.setdefault("WATCH_NTFY", "https://ntfy.sh")
    cfg.setdefault("WATCH_SITE", "https://zaimwallet.com")
    cfg.setdefault("WATCH_SWAP", "https://swap.zaimwallet.com")
    cfg.setdefault("WATCH_DOMAIN", "zaimwallet.com")
    cfg.setdefault("WATCH_SITE_IP", "167.71.88.58")
    cfg.setdefault("WATCH_RELAY_IP", "161.35.191.40")
    cfg.setdefault("WATCH_RELAY_STATE", "/var/lib/docker/volumes/zai-relay-main-data/_data/state")
    cfg.setdefault("WATCH_LIGHT_SERVER", "https://zec.rocks:443")
    cfg.setdefault("WATCH_CAPACITY", "0")
    return cfg


def load_engine() -> dict:
    with open(os.path.join(HERE, "engine.json")) as f:
        return json.load(f)


# ---------------------------------------------------------------- network

def http(url: str, method: str = "GET", data: bytes | None = None,
         headers: dict | None = None, timeout: int = HTTP_TIMEOUT) -> tuple[int, dict, bytes]:
    """Returns (status, headers, body); status 0 means no answer at all."""
    req = urllib.request.Request(url, data=data, method=method,
                                 headers={"User-Agent": UA, **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context()) as r:
            return r.status, {k.lower(): v for k, v in r.headers.items()}, r.read(MAX_BODY)
    except urllib.error.HTTPError as e:
        body = e.read(MAX_BODY) if e.fp else b""
        return e.code, {k.lower(): v for k, v in (e.headers or {}).items()}, body
    except (urllib.error.URLError, OSError, ValueError, HTTPException) as e:
        # HTTPException: a broken answer (bad status line, cut off body) is no answer.
        return 0, {}, str(e).encode()[:300]


def http_json(url: str) -> object | None:
    status, _, body = http(url, headers={"Accept": "application/json"})
    if status != 200:
        return None
    try:
        return json.loads(body)
    except ValueError:
        return None


def cert_days(host: str, sni: str, port: int = 443) -> float:
    """Days until the certificate served for `sni` runs out. Raises if invalid."""
    ctx = ssl.create_default_context()
    with socket.create_connection((host, port), timeout=HTTP_TIMEOUT) as raw:
        with ctx.wrap_socket(raw, server_hostname=sni) as tls:
            cert = tls.getpeercert()
    return (ssl.cert_time_to_seconds(cert["notAfter"]) - time.time()) / DAY


def served_cert(host: str, sni: str, port: int = 443) -> bytes:
    ctx = ssl.create_default_context()
    with socket.create_connection((host, port), timeout=HTTP_TIMEOUT) as raw:
        with ctx.wrap_socket(raw, server_hostname=sni) as tls:
            return tls.getpeercert(binary_form=True)


def port_open(host: str, port: int, timeout: float = 3) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def ssh_methods(host: str) -> set[str] | None:
    """The sign in methods an SSH server offers. Sends no credentials."""
    try:
        p = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "PreferredAuthentications=none",
                            "-o", "PubkeyAuthentication=no", "-o", "StrictHostKeyChecking=no",
                            "-o", "UserKnownHostsFile=/dev/null", "-o", "ConnectTimeout=10",
                            "-o", "LogLevel=ERROR", f"probe@{host}", "true"],
                           capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return None
    found = re.search(r"Permission denied \(([^)]*)\)", p.stderr)
    return set(found.group(1).split(",")) if found else None


def chain_tip(state: dict, now: float) -> tuple[int, float]:
    """The mainnet tip from an explorer that shares nothing with zec.rocks,
    and the chain's seconds per block. (0, …) when the explorer is down."""
    cached = state.get("tip", {})
    if now - cached.get("at", 0) < 5 * MINUTE and cached.get("height"):
        return cached["height"], cached.get("block_secs", FALLBACK_BLOCK_SECS)
    stats = http_json(CHAIN_STATS)
    data = stats.get("data") if isinstance(stats, dict) else None
    if not isinstance(data, dict) or not isinstance(data.get("blocks"), int):
        return 0, cached.get("block_secs", FALLBACK_BLOCK_SECS)
    per_day = data.get("blocks_24h")
    block_secs = DAY / per_day if isinstance(per_day, int) and per_day > 0 else FALLBACK_BLOCK_SECS
    state["tip"] = {"height": data["blocks"], "block_secs": block_secs, "at": now}
    return data["blocks"], block_secs


# ---------------------------------------------------------------- ntfy

def post(cfg: dict, topic: str, message: str, title: str = "",
         priority: str = "default", tags: str = "") -> int:
    """ntfy's answer: 200 sent, 0 no answer at all."""
    if cfg.get("WATCH_DRY") == "1":
        log(f"DRY [{priority}] {title}: {message} ({tags})")
        return 200
    headers = {k: v for k, v in (("Title", title), ("Priority", priority), ("Tags", tags)) if v}
    status, _, _ = http(f"{cfg['WATCH_NTFY'].rstrip('/')}/{topic}", "POST", message.encode(), headers)
    return status


def publish(cfg: dict, topic: str, message: str, title: str = "",
            priority: str = "default", tags: str = "") -> bool:
    return post(cfg, topic, message, title, priority, tags) == 200


def poll(cfg: dict, topic: str, since: str) -> list[dict] | None:
    status, _, body = http(f"{cfg['WATCH_NTFY'].rstrip('/')}/{topic}/json?poll=1&since={since}")
    if status != 200:
        return None
    events = []
    for line in body.decode("utf-8", "replace").splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if isinstance(event, dict) and event.get("event") == "message":
            events.append(event)
    return events


def sign(key: bytes, payload: dict) -> str:
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    return hmac.new(key, raw, hashlib.sha256).hexdigest()


def make_beat(key: bytes, role: str, ok: bool, now: float) -> str:
    payload = {"v": 1, "role": role, "ts": int(now), "ok": bool(ok)}
    return json.dumps({**payload, "sig": sign(key, payload)}, separators=(",", ":"))


def read_beat(key: bytes, text: str, now: float) -> dict | None:
    """A heartbeat only counts when its signature checks out: anyone who
    learns the topic can post to it, but cannot fake a server being alive."""
    try:
        beat = json.loads(text)
        if not isinstance(beat, dict):
            return None
        sig = beat.pop("sig", "")
        if (set(beat) != {"v", "role", "ts", "ok"} or beat["v"] != 1 or beat["role"] not in ("site", "relay")
                or type(beat["ts"]) is not int or type(beat["ok"]) is not bool):
            return None
        if not isinstance(sig, str) or not HEX64.fullmatch(sig) or not hmac.compare_digest(sig, sign(key, beat)):
            return None
    except Exception:  # noqa: BLE001 - anything on the topic (deep nesting too): drop it, never stop the pass
        return None
    if beat["ts"] > now + 5 * MINUTE:
        return None
    return beat


def latest_beats(cfg: dict, now: float) -> dict | None:
    events = poll(cfg, cfg["WATCH_BEAT_TOPIC"], BEAT_LOOKBACK)
    if events is None:
        return None
    key = bytes.fromhex(cfg["WATCH_BEAT_KEY"])
    best: dict = {}
    for event in events:
        beat = read_beat(key, event.get("message", ""), now)
        if beat and beat["ts"] > best.get(beat["role"], {}).get("ts", 0):
            best[beat["role"]] = beat
    return best


# ---------------------------------------------------------------- results

@dataclass
class Result:
    key: str
    level: str            # ok | warn | fail
    text: str = ""        # what is wrong, in plain words, safe to send
    fixed: str = ""       # what to say once it is fixed
    confirm: int = 2      # passes in a row before it alerts


def ok(key: str, fixed: str) -> Result:
    return Result(key, "ok", fixed=fixed)


def judge(results: list[Result], state: dict, now: float) -> list[tuple[str, str, str, str]]:
    """Turns this pass's results into alerts: (title, message, priority, tags)."""
    alerts = []
    checks = state.setdefault("checks", {})
    for r in results:
        c = checks.setdefault(r.key, {"bad": 0, "alerted": "", "last_alert": 0, "since": 0})
        if r.level == "ok":
            if c["alerted"]:
                alerts.append(("ZAIM Fixed", r.fixed or "That is fixed.", "default", ""))
            checks[r.key] = {"bad": 0, "alerted": "", "last_alert": 0, "since": 0, "fixed": r.fixed}
            continue
        if not c["bad"]:
            c["since"] = now
        c["bad"] += 1
        c["text"], c["fixed"] = r.text, r.fixed
        if c["bad"] < r.confirm:
            continue
        worse = r.level == "fail" and c["alerted"] == "warn"
        remind = REMIND_FAIL if r.level == "fail" else REMIND_WARN
        if not c["alerted"] or worse or now - c["last_alert"] >= remind:
            again = bool(c["alerted"]) and not worse
            hours = round((now - c["since"]) / HOUR)
            message = (f"Still, after {hours} hours: {r.text}" if again and hours else r.text)
            title, priority = ("ZAIM Problem", "high") if r.level == "fail" else ("ZAIM Warning", "default")
            alerts.append((title, message, priority, ""))
            c["alerted"], c["last_alert"] = r.level, now
    return alerts


def notice(state: dict, key: str, text: str, now: float) -> list[tuple[str, str, str, str]]:
    """A one time message, such as a new engine release."""
    seen = state.setdefault("notices", {})
    if key in seen:
        return []
    seen[key] = now
    return [("ZAIM Notice", text, "default", "")]


def due(state: dict, name: str, every: float, now: float) -> bool:
    last = state.setdefault("last", {})
    if now - last.get(name, 0) < every:
        return False
    last[name] = now
    return True


# ---------------------------------------------------------------- docker

def docker(*args: str, timeout: int = 60) -> tuple[int, str]:
    try:
        p = subprocess.run(["docker", *args], capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, str(e)
    return p.returncode, p.stdout if p.returncode == 0 else p.stderr


def first_up(text: str) -> str:
    """Capital first letter only: "the wallet API" becomes "The wallet API"."""
    return text[:1].upper() + text[1:]


def containers(names: tuple[str, ...], state: dict, now: float) -> tuple[list[Result], list]:
    results, alerts = [], []
    restarts = state.setdefault("restarts", {})
    for name in names:
        what = NAMES.get(name, name)
        rc, out = docker("inspect", "-f", "{{.State.Status}}|{{.RestartCount}}", name)
        status, _, count = out.strip().partition("|") if rc == 0 else ("missing", "", "0")
        if status != "running":
            results.append(Result(f"box.{name}", "fail", f"{first_up(what)} is not running ({status}).",
                                  f"{first_up(what)} runs again."))
            continue
        results.append(ok(f"box.{name}", f"{first_up(what)} runs again."))
        count = int(count) if count.isdigit() else 0
        if count > restarts.get(name, count):
            alerts += notice(state, f"restart.{name}.{count}.{int(now)}",
                             f"{first_up(what)} crashed and restarted by itself.", now)
        restarts[name] = count
    return results, alerts


def engine_build(container: str, engine: dict) -> Result:
    cli, nym = ENGINE_PATHS[container]
    rc, out = docker("exec", container, "sha256sum", cli, nym)
    what = NAMES[container]
    fixed = f"The engine in {what} is the tested build again."
    if rc != 0:
        return Result(f"engine.build.{container}", "fail", f"Could not read the engine build in {what}.", fixed)
    sums = {}
    for line in out.strip().splitlines():
        digest, _, path = line.partition(" ")
        sums[path.strip().lstrip("*")] = digest
    if sums.get(cli) != engine["zingo_cli_sha256"] or sums.get(nym) != engine["nym_proxy_sha256"]:
        return Result(f"engine.build.{container}", "fail",
                      f"The engine in {what} is not the tested build ({engine['engine']}). "
                      "Someone may have rolled it back.", fixed, confirm=1)
    return ok(f"engine.build.{container}", fixed)


# ---------------------------------------------------------------- box

def box_health(role: str) -> list[Result]:
    usage = shutil.disk_usage("/")
    free = usage.free / usage.total
    where = "site" if role == "site" else "relay"
    results = []
    disk_fixed = f"The {where} server has disk space again."
    if free < DISK_FAIL:
        results.append(Result("box.disk", "fail", f"The {where} server is almost out of disk ({free:.0%} free).",
                              disk_fixed))
    elif free < DISK_WARN:
        results.append(Result("box.disk", "warn", f"The {where} server is low on disk ({free:.0%} free).",
                              disk_fixed))
    else:
        results.append(ok("box.disk", disk_fixed))
    avail = 0
    try:
        with open("/proc/meminfo") as f:
            for line in f:
                if line.startswith("MemAvailable:"):
                    avail = int(line.split()[1]) // 1024
    except OSError:
        avail = MEM_WARN_MB
    mem_fixed = f"The {where} server has memory to spare again."
    results.append(Result("box.memory", "warn", f"The {where} server is low on memory ({avail} MB free).",
                          mem_fixed, confirm=3) if avail < MEM_WARN_MB else ok("box.memory", mem_fixed))
    load = os.getloadavg()[2]
    cpus = os.cpu_count() or 1
    load_fixed = f"The {where} server is no longer overloaded."
    results.append(Result("box.load", "warn", f"The {where} server has been overloaded for 15 minutes.",
                          load_fixed, confirm=3) if load > LOAD_PER_CPU * cpus else ok("box.load", load_fixed))
    return results


# ---------------------------------------------------------------- public site

def public_site(cfg: dict) -> tuple[list[Result], dict]:
    site = cfg["WATCH_SITE"].rstrip("/")
    results = []
    health: dict = {}
    page_fixed = "The site loads again."
    status, headers, body = http(site + "/")
    if status != 200:
        results.append(Result("site.page", "fail", f"The site does not load. It answers {status or 'nothing'}.",
                              page_fixed))
    elif not headers.get("content-type", "").startswith("text/html"):
        results.append(Result("site.page", "fail",
                              f"The site sends the wrong file type ({headers.get('content-type') or 'none'}), "
                              "so browsers show nothing.", page_fixed))
    else:
        text = body.decode("utf-8", "replace")
        script = re.search(r'/assets/[A-Za-z0-9_.-]+\.js', text)
        if 'id="root"' not in text or not script:
            results.append(Result("site.page", "fail", "The site page is missing the app.", page_fixed))
        else:
            s_status, s_headers, _ = http(site + script.group(0))
            if s_status != 200 or "javascript" not in s_headers.get("content-type", ""):
                results.append(Result("site.page", "fail", "The site loads but its app script does not.",
                                      page_fixed))
            else:
                results.append(ok("site.page", page_fixed))
    if status == 200:
        wanted = ("strict-transport-security", "content-security-policy", "x-content-type-options",
                  "x-frame-options")
        missing = [h for h in wanted if h not in headers]
        results.append(Result("site.headers", "fail", "The site lost security headers: " + ", ".join(missing) + ".",
                              "The site's security headers are back.", confirm=1) if missing
                       else ok("site.headers", "The site's security headers are back."))
    api_fixed = "The wallet API answers again."
    a_status, _, a_body = http(site + "/api/health")
    try:
        health = json.loads(a_body) if a_status == 200 else {}
    except ValueError:
        health = {}
    if not isinstance(health, dict) or health.get("status") != "ok" or not health.get("cli_available"):
        results.append(Result("site.api", "fail",
                              f"The wallet API is down. It answers {a_status or 'nothing'}.", api_fixed))
        health = {}
    else:
        results.append(ok("site.api", api_fixed))
    swap_fixed = "ZAIM Swap loads again."
    w_status, w_headers, _ = http(cfg["WATCH_SWAP"].rstrip("/") + "/")
    if w_status != 200 or not w_headers.get("content-type", "").startswith("text/html"):
        results.append(Result("swap.page", "fail", f"ZAIM Swap does not load. It answers {w_status or 'nothing'}.",
                              swap_fixed))
    else:
        results.append(ok("swap.page", swap_fixed))
    host = site.split("//", 1)[-1].split("/", 1)[0]
    tls_fixed = "The site certificate is renewed."
    try:
        days = min(cert_days(host, name) for name in (host, "www." + host))
        if days < CERT_FAIL_DAYS:
            results.append(Result("site.tls", "fail", f"The site certificate runs out in {days:.0f} days.",
                                  tls_fixed, confirm=1))
        elif days < CERT_WARN_DAYS:
            results.append(Result("site.tls", "warn", f"The site certificate runs out in {days:.0f} days.",
                                  tls_fixed, confirm=1))
        else:
            results.append(ok("site.tls", tls_fixed))
    except (OSError, ValueError, KeyError) as e:
        results.append(Result("site.tls", "fail", "The site certificate is not valid. Browsers will refuse it.",
                              tls_fixed) if isinstance(e, ssl.SSLCertVerificationError)
                       else Result("site.tls", "fail", "Could not check the site certificate.", tls_fixed))
    return results, health


def exposure(ip: str, where: str) -> Result:
    open_ports = [p for p in CLOSED_PORTS if port_open(ip, p)]
    fixed = f"No private ports are open on the {where} server now."
    if open_ports:
        return Result(f"exposure.{where}", "fail",
                      f"Port {', '.join(map(str, open_ports))} on the {where} server is open to the internet. "
                      "It should not be.", fixed, confirm=1)
    return ok(f"exposure.{where}", fixed)


def ssh_signin(ip: str, where: str) -> Result | None:
    methods = ssh_methods(ip)
    if methods is None:
        return None
    fixed = f"The {where} server takes SSH keys only again."
    if methods - SAFE_SSH_METHODS:
        return Result(f"ssh.{where}", "fail",
                      f"The {where} server lets people sign in over SSH without a key "
                      f"({', '.join(sorted(methods - SAFE_SSH_METHODS))}).", fixed, confirm=1)
    return ok(f"ssh.{where}", fixed)


def domain_expiry(domain: str) -> Result | None:
    data = http_json(RDAP + domain)
    if not isinstance(data, dict):
        return None
    for event in data.get("events", []):
        if isinstance(event, dict) and event.get("eventAction") == "expiration":
            try:
                ends = dt.datetime.fromisoformat(str(event["eventDate"]).replace("Z", "+00:00"))
            except (KeyError, ValueError):
                return None
            days = (ends - dt.datetime.now(dt.timezone.utc)).days
            fixed = f"The {domain} domain is renewed."
            if days <= 0:
                return Result("site.domain", "fail", f"The {domain} domain has run out. Renew it now.", fixed,
                              confirm=1)
            if days < DOMAIN_FAIL_DAYS:
                return Result("site.domain", "fail", f"The {domain} domain runs out in {days} days.", fixed, confirm=1)
            if days < DOMAIN_WARN_DAYS:
                return Result("site.domain", "warn", f"The {domain} domain runs out in {days} days. "
                              "Check that it renews.", fixed, confirm=1)
            return ok("site.domain", fixed)
    return None


# ---------------------------------------------------------------- site server

def cert_loaded(cfg: dict, state: dict, now: float) -> tuple[Result, list]:
    """certbot renews the certificate on disk, but nothing tells nginx, so it
    kept serving the old one (found 2026-12-26, eight days after a renewal).
    Reload nginx when the two differ."""
    host = cfg["WATCH_SITE"].split("//", 1)[-1].split("/", 1)[0]
    fixed = "The web server serves the renewed certificate."
    rc, pem = docker("exec", "zaim-web", "cat", CERT_PATH)
    first = re.search(r"-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----", pem, re.S) if rc == 0 else None
    if not first:
        return Result("site.cert_loaded", "fail", "Could not read the certificate on the site server.", fixed), []
    on_disk = ssl.PEM_cert_to_DER_cert(first.group(0))
    try:
        if served_cert("127.0.0.1", host) == on_disk:
            return ok("site.cert_loaded", fixed), []
    except OSError:
        pass
    rc_test, _ = docker("exec", "zaim-web", "nginx", "-t")
    if rc_test == 0:
        docker("exec", "zaim-web", "nginx", "-s", "reload")
        time.sleep(3)
    try:
        loaded = served_cert("127.0.0.1", host) == on_disk
    except OSError:
        loaded = False
    if loaded:
        return ok("site.cert_loaded", fixed), notice(state, f"cert.{hashlib.sha256(on_disk).hexdigest()[:16]}",
                                                      "Loaded the renewed site certificate.", now)
    return Result("site.cert_loaded", "fail", "The web server will not load the renewed certificate.",
                  fixed, confirm=1), []


def canary_command(name: str, image: str, server: str, birthday: int, hold: int = 0) -> list[str]:
    """A throwaway engine from the live image: nobody, no capabilities, a read
    only root, the wallet in memory, and limits that leave the server room."""
    return ["docker", "run", "--rm", "--init", "--name", name,
            "--memory", "600m", "--memory-swap", "600m", "--cpus", "1", "--cpu-shares", "256",
            "--pids-limit", "512", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only",
            "--tmpfs", "/tmp:rw,nosuid,nodev,size=300m", "--ulimit", "core=0",
            "--user", "65534:65534", "-e", "HOME=/tmp", "-e", f"CANARY_SERVER={server}",
            "-e", f"CANARY_BIRTHDAY={birthday if birthday > 0 else ''}", "-e", f"CANARY_HOLD_SEC={hold}",
            "-v", f"{os.path.join(HERE, 'canary.py')}:/canary.py:ro",
            "--entrypoint", "python3", image, "/canary.py"]


def live_image() -> str:
    rc, image = docker("inspect", "-f", "{{.Image}}", "zaim-api")
    return image.strip() if rc == 0 else ""


def run_canary(cfg: dict, tip: int, state: dict) -> dict:
    image = live_image()
    if not image:
        return {"ok": False, "step": "image", "error": "the live API container is missing"}
    docker("rm", "-f", CANARY_NAME)     # only the canary: a leftover from a pass that died
    birthday = tip - CANARY_LOOKBACK if tip else state.get("canary", {}).get("height", 0) - CANARY_LOOKBACK
    cmd = canary_command(CANARY_NAME, image, cfg["WATCH_LIGHT_SERVER"], birthday)
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=CANARY_TIMEOUT)
    except subprocess.TimeoutExpired:
        docker("rm", "-f", CANARY_NAME)
        return {"ok": False, "step": "timeout", "error": f"no answer in {CANARY_TIMEOUT // MINUTE} minutes"}
    for line in reversed(p.stdout.strip().splitlines()):
        try:
            out = json.loads(line)
        except ValueError:
            continue
        if isinstance(out, dict) and "ok" in out:
            return out
    return {"ok": False, "step": "start", "error": (p.stderr or p.stdout)[-300:]}


def canary_results(out: dict, tip: int, engine: dict, state: dict, now: float, light: str) -> list[Result]:
    fixed = "The wallet engine follows the chain again."
    if not out.get("ok"):
        if out.get("upgrade_error") or UPGRADE_ERROR in str(out.get("error", "")).lower():
            return [Result("engine.canary", "fail", "The network upgraded and the wallet engine does not know "
                           "the new rules. Nobody can sync or send until a new engine ships.", fixed, confirm=1)]
        where = {"seed": "making a test wallet", "server": "reaching the light server over the mixnet",
                 "scan": "scanning the newest blocks", "height": "reading its height",
                 "timeout": "finishing at all", "image": "finding the live image",
                 "start": "starting"}.get(out.get("step", ""), "running")
        return [Result("engine.canary", "fail", f"The wallet engine test failed while {where}.", fixed)]
    results = []
    branch = str(out.get("branch", "")).lower()
    branch_fixed = "The light server runs rules the engine knows again."
    if branch and branch not in engine["branch_ids"]:
        results.append(Result("engine.branch", "fail", f"The light server runs consensus rules (branch {branch}) "
                              "the wallet engine does not know. Ship a new engine.", branch_fixed, confirm=1))
    else:
        results.append(ok("engine.branch", branch_fixed))
    height, server_height = int(out.get("height", 0)), int(out.get("server_height", 0))
    if tip:
        behind = tip - height
        results.append(Result("engine.canary", "fail", f"The wallet engine is {behind} blocks behind the chain.",
                              fixed) if behind > BLOCKS_BEHIND else ok("engine.canary", fixed))
        lag = tip - server_height
        server_fixed = "The light server keeps up with the chain again."
        results.append(Result("engine.server", "fail", f"The light server ({light}) is {lag} blocks "
                              "behind the chain, so every wallet is behind.", server_fixed)
                       if server_height and lag > BLOCKS_BEHIND else ok("engine.server", server_fixed))
    else:
        results.append(ok("engine.canary", fixed))
        seen = state.setdefault("server_seen", {"height": 0, "at": now})
        if server_height > seen["height"]:
            state["server_seen"] = {"height": server_height, "at": now}
        stuck = now - state["server_seen"]["at"] > SERVER_STUCK
        results.append(Result("engine.server", "fail", "The light server has shown no new block for 2 hours.",
                              "The light server shows new blocks again.") if stuck
                       else ok("engine.server", "The light server shows new blocks again."))
    state["canary"] = {"height": height, "at": now, "secs": out.get("secs", 0)}
    return results


def flow_result(now: float) -> Result | None:
    path = os.path.join(HERE, "flow.json")
    fixed = "The nightly testnet test passes again."
    if not os.path.exists(path):
        return None
    try:
        with open(path) as f:
            flow = json.load(f)
    except (OSError, ValueError):
        return Result("flow.testnet", "fail", "The nightly testnet test left an unreadable result.", fixed, confirm=1)
    if now - flow.get("ts", 0) > FLOW_STALE:
        return Result("flow.testnet", "warn", "The nightly testnet test has not run for over a day.", fixed, confirm=1)
    if not flow.get("ok"):
        step = LONG_VALUE.sub("[value]", str(flow.get("step", "unknown")))[:200]
        return Result("flow.testnet", "fail", f"The nightly testnet test failed at: {step}.", fixed, confirm=1)
    if flow.get("low_funds"):
        return Result("flow.testnet", "warn", "The nightly testnet test is low on test coins. Send more to "
                      "fund_address in flow.json on the site server.", fixed, confirm=1)
    return ok("flow.testnet", fixed)


def flow_running(now: float) -> bool:
    """The flow test and the canary each run engines: never both at once on
    this two CPU server."""
    path = os.path.join(HERE, "flow.running")
    return os.path.exists(path) and now - os.path.getmtime(path) < FLOW_RUN_MAX


def outside_runs(now: float) -> Result | None:
    data = http_json(OUTSIDE_RUNS)
    fixed = "The outside watcher on GitHub runs again."
    runs = data.get("workflow_runs") if isinstance(data, dict) else None
    if not isinstance(runs, list):
        return None
    runs = [r for r in runs if isinstance(r, dict)]
    last = runs[0].get("created_at", "") if runs else ""
    try:
        age = now - dt.datetime.fromisoformat(last.replace("Z", "+00:00")).timestamp()
    except ValueError:
        age = OUTSIDE_STALE + 1
    if age > OUTSIDE_STALE:
        # GitHub turns a public repo's schedule off after 60 days with no commit.
        return Result("outside.runs", "warn", "The outside watcher on GitHub has stopped. It speaks only if "
                      "both servers go down, so turn it back on in the repo's Actions tab.", fixed, confirm=1)
    done = [r for r in runs if r.get("status") == "completed"]
    if done and done[0].get("conclusion") != "success":
        return Result("outside.runs", "warn", "The outside watcher on GitHub runs but fails. Open its last "
                      "run in the repo's Actions tab.", fixed, confirm=2)
    return ok("outside.runs", fixed)


def upgrades(engine: dict, tip: int, block_secs: float, state: dict, now: float) -> tuple[list, list]:
    """Network upgrades upstream has scheduled that the engine does not know.
    Zebra's table is what the network will do; librustzcash's is what wallet
    libraries can follow. Either one moving first is the signal."""
    sources, unread = [], []
    for label, url, parse in (("zebra", ZEBRA_CONSTANTS, parse_zebra), ("librustzcash", LRZ_CONSENSUS, parse_lrz)):
        status, _, body = http(url)
        nets = parse(body.decode("utf-8", "replace")) if status == 200 else {}
        if table_sound(nets, engine):
            sources.append(nets)
        else:
            unread.append(label)
    src_fixed = "The watch reads both network upgrade tables again."
    source = (Result("upgrade.source", "warn", f"The watch cannot read the network upgrade table in "
                     f"{' or '.join(unread)}. It may have moved. Until this is fixed, an upgrade could come "
                     "without a warning.", src_fixed) if unread else ok("upgrade.source", src_fixed))
    if not sources:
        return [source], []
    if not tip:
        # The explorer is down: the last height it gave, moved on by the clock,
        # is close enough to count days. Without any height, no all clear.
        cached = state.get("tip", {})
        if cached.get("height"):
            tip = int(cached["height"] + (now - cached.get("at", now)) / block_secs)
    results, alerts = [], []
    soonest = None
    for nets in sources:
        for net, table in nets.items():
            known = engine["upgrades"].get(net, {})
            for name, height in table.items():
                if name in IGNORED_UPGRADES or (height is not None and known.get(name) == height):
                    continue
                if height is None:
                    if name not in known:
                        alerts += notice(state, f"upgrade.dev.{name}", f"Upstream is preparing a network upgrade "
                                         f"({DISPLAY.get(name, name)}). It has no date yet. Plan a new engine "
                                         "for it.", now)
                    continue
                if net == "testnet":
                    alerts += notice(state, f"upgrade.testnet.{name}.{height}",
                                     f"Network upgrade {DISPLAY.get(name, name)} is set on testnet at block "
                                     f"{height:,}. Mainnet "
                                     "comes next, so start building the new engine now.", now)
                    continue
                days = (height - tip) * block_secs / DAY if tip else None
                shown = DISPLAY.get(name, name)
                if days is None:
                    alerts += notice(state, f"upgrade.main.{name}.{height}", f"Network upgrade {shown} is set for "
                                     f"mainnet block {height:,}. The wallet engine must ship before then or "
                                     "wallets stop syncing.", now)
                    continue
                if soonest is None or days < soonest[1]:
                    soonest = (shown, days, height)
                bucket = next((d for d in UPGRADE_REMIND_DAYS[::-1] if days <= d), None)
                if bucket is not None or not state.get("notices", {}).get(f"upgrade.main.{name}.{height}"):
                    key = f"upgrade.main.{name}.{height}" + (f".{bucket}" if bucket else "")
                    alerts += notice(state, key, f"Network upgrade {shown} is set for mainnet block {height:,}, "
                                     f"about {max(days, 0):.0f} days away. The wallet engine must ship "
                                     "before then or wallets stop syncing.", now)
    fixed = "The engine knows every scheduled network upgrade."
    if soonest and soonest[1] < UPGRADE_FAIL_DAYS:
        name, days, height = soonest
        text = (f"Network upgrade {name} went live at block {height:,} and the engine does not know it."
                if days <= 0 else f"Network upgrade {name} is {days:.0f} days away and the engine "
                "does not know it yet.")
        results.append(Result("upgrade.ready", "fail", text, fixed, confirm=1))
    elif tip:
        results.append(ok("upgrade.ready", fixed))
    return results + [source], alerts


def table_sound(nets: dict, engine: dict) -> bool:
    """A table counts only while it still lists the newest upgrade the engine
    knows, at the same height. A file that moved or changed shape reads as
    empty, and empty must never pass for all clear."""
    known = {k: v for k, v in engine["upgrades"].get("mainnet", {}).items() if isinstance(v, int)}
    newest = max(known, key=known.get) if known else None
    return bool(newest) and nets.get("mainnet", {}).get(newest) == known[newest]


DISPLAY: dict[str, str] = {}


def norm(name: str) -> str:
    """One key for zebra's NU6_1 and librustzcash's Nu6_1; DISPLAY keeps the
    spelling upstream uses, for messages."""
    key = re.sub(r"[^A-Z0-9]", "", name.upper())
    DISPLAY.setdefault(key, name)
    return key


def parse_zebra(text: str) -> dict:
    nets = {}
    for net in ("mainnet", "testnet"):
        block = re.search(r"pub mod %s \{(.*?)\n    \}" % net, text, re.S)
        if block:
            nets[net] = {norm(n): int(h.replace("_", "")) for n, h in
                         re.findall(r"pub const (\w+): Height = Height\(([\d_]+)\);", block.group(1))}
    return nets


def parse_lrz(text: str) -> dict:
    nets = {}
    for net, impl in (("mainnet", "MainNetwork"), ("testnet", "TestNetwork")):
        block = re.search(r"impl Parameters for %s \{(.*?)\n\}" % impl, text, re.S)
        if block:
            nets[net] = {norm(n): (int(h.replace("_", "")) if h else None) for n, _, h in
                         re.findall(r"NetworkUpgrade::(\w+) => (Some\(BlockHeight\(([\d_]+)\)\)|None)",
                                    block.group(1))}
    return nets


def engine_news(engine: dict, state: dict, now: float) -> list:
    alerts = []
    releases = http_json(ENGINE_RELEASES)
    if isinstance(releases, list):
        for rel in releases:
            if not isinstance(rel, dict):
                continue
            tag, when = str(rel.get("tag_name", "")), str(rel.get("published_at", ""))
            if tag.startswith("zingolib_v") and when > engine["engine_released"] and tag != engine["engine"]:
                kind = "test release" if rel.get("prerelease") else "release"
                alerts += notice(state, f"release.{tag}", f"New engine {kind}: {tag}. Build it, run the tests, "
                                 "then ship it before the next network upgrade.", now)
    pr = http_json(ENGINE_PR + str(engine["upstream_pr"]))
    if isinstance(pr, dict) and pr.get("state") == "closed":
        merged = bool(pr.get("merged"))
        alerts += notice(state, f"pr.{engine['upstream_pr']}.{'merged' if merged else 'closed'}",
                         f"Upstream {'merged' if merged else 'closed without merging'} the fix ZAIM carries as a "
                         f"patch (PR {engine['upstream_pr']}). "
                         + ("The next engine can drop that patch." if merged else "Keep the patch."), now)
    return alerts


# ---------------------------------------------------------------- relay server

def read_state_file(cfg: dict, name: str) -> object | None:
    path = os.path.join(cfg["WATCH_RELAY_STATE"], name)
    try:
        with open(path) as f:
            return json.load(f)
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        return {"unreadable": True}


def relay_results(cfg: dict, tip: int, now: float) -> list[Result]:
    results = []
    loop_fixed = "The AI relay polls the chain again."
    health = read_state_file(cfg, "health.json")
    if not isinstance(health, dict) or "ts" not in health:
        results.append(Result("relay.loop", "fail", "The AI relay writes no health report.", loop_fixed))
    elif now - health["ts"] > RELAY_LOOP_STALE:
        minutes = round((now - health["ts"]) / MINUTE)
        results.append(Result("relay.loop", "fail", f"The AI relay has not polled the chain for {minutes} minutes.",
                              loop_fixed))
    elif health.get("upgrade_error"):
        results.append(Result("relay.loop", "fail", "The network upgraded and the AI relay's engine does not know "
                              "the new rules. Paid questions get no answers until a new engine ships.",
                              loop_fixed, confirm=1))
    elif int(health.get("errors_in_a_row", 0)) >= RELAY_ERRORS:
        results.append(Result("relay.loop", "fail", "The AI relay keeps failing to reach the chain.", loop_fixed))
    else:
        results.append(ok("relay.loop", loop_fixed))
    tip_fixed = "The AI relay keeps up with the chain again."
    if isinstance(health, dict) and health.get("height") and tip:
        behind = tip - int(health["height"])
        results.append(Result("relay.tip", "fail", f"The AI relay is {behind} blocks behind the chain.", tip_fixed)
                       if behind > BLOCKS_BEHIND else ok("relay.tip", tip_fixed))
    queue = read_state_file(cfg, "reply_queue.json")
    late = [r for r in queue if isinstance(r, dict) and now - float(r.get("queued_at", now)) > REPLY_LATE] \
        if isinstance(queue, list) else []
    reply_fixed = "Paid AI replies go out again."
    results.append(Result("relay.replies", "fail", "Paid AI replies are not going out.", reply_fixed)
                   if late else ok("relay.replies", reply_fixed))
    ambiguous = read_state_file(cfg, "ambiguous.json")
    look_fixed = "No AI reply is waiting for a human look."
    results.append(Result("relay.ambiguous", "fail", "An AI reply needs a human look: its send may or may not "
                          "have gone out. See ambiguous.json on the relay server.", look_fixed, confirm=1)
                   if ambiguous else ok("relay.ambiguous", look_fixed))
    try:
        stuck = now - os.stat(os.path.join(cfg["WATCH_RELAY_STATE"], "inflight.json")).st_mtime > INFLIGHT_STUCK
    except OSError:
        stuck = False
    send_fixed = "The AI relay's sends finish again."
    results.append(Result("relay.inflight", "fail", f"An AI reply send has hung for over "
                          f"{round(INFLIGHT_STUCK / MINUTE)} minutes.", send_fixed)
                   if stuck else ok("relay.inflight", send_fixed))
    return results


# ---------------------------------------------------------------- beats

def beat_result(beats: dict | None, peer: str, now: float) -> Result | None:
    if beats is None:
        return None
    where = "site" if peer == "site" else "relay"
    fixed = f"The {where} server is back."
    last = beats.get(peer, {}).get("ts", 0)
    if now - last > BEAT_STALE:
        minutes = round((now - last) / MINUTE) if last else None
        return Result(f"beat.{peer}", "fail", f"The {where} server has gone quiet"
                      + (f": no heartbeat for {minutes} minutes." if minutes else "."), fixed)
    return ok(f"beat.{peer}", fixed)


def send_beat(cfg: dict, state: dict, role: str, healthy: bool, now: float) -> None:
    if now - state.get("last", {}).get("beat", 0) < BEAT_EVERY:
        return
    if publish(cfg, cfg["WATCH_BEAT_TOPIC"], make_beat(bytes.fromhex(cfg["WATCH_BEAT_KEY"]), role, healthy, now)):
        state.setdefault("last", {})["beat"] = now


# ---------------------------------------------------------------- passes

def site_pass(cfg: dict, engine: dict, state: dict, now: float, alerts: list) -> list:
    results, found = containers(SITE_CONTAINERS, state, now)
    alerts += found
    results += box_health("site")
    health = api_health(cfg)
    tip, block_secs = chain_tip(state, now)
    capacity = int(cfg["WATCH_CAPACITY"] or 0)
    sessions = int(health.get("engine_sessions", 0)) if health else 0
    if capacity:
        cap_fixed = "The wallet is back under its engine limit."
        results.append(Result("site.capacity", "warn", f"{sessions} people use the wallet at once, the most this "
                              "server carries. More will slow everyone down.", cap_fixed, confirm=2)
                       if sessions >= capacity else ok("site.capacity", cap_fixed))
    if due(state, "hourly", HOURLY, now):
        results.append(engine_build("zaim-api", engine))
        r, a = cert_loaded(cfg, state, now)
        results.append(r)
        alerts += a
        outside = outside_runs(now)
        if outside and cfg.get("WATCH_OUTSIDE", "1") == "1":
            results.append(outside)
    busy = capacity and sessions >= max(1, capacity - 1)
    deferred = now - state.get("last", {}).get("canary", 0) < HOURLY + CANARY_DEFER_MAX
    if now - state.get("last", {}).get("canary", 0) >= HOURLY and not (busy and deferred) \
            and not flow_running(now):
        state.setdefault("last", {})["canary"] = now
        out = run_canary(cfg, tip, state)
        log(f"canary {json.dumps(out)[:400]}")
        light = cfg["WATCH_LIGHT_SERVER"].split("//", 1)[-1].split(":", 1)[0]
        results += canary_results(out, tip, engine, state, now, light)
    flow = flow_result(now)
    if flow:
        results.append(flow)
    beats = latest_beats(cfg, now)
    beat = beat_result(beats, "relay", now)
    if beat:
        results.append(beat)
    if due(state, "daily", DAILY, now):
        r, a = upgrades(engine, tip, block_secs, state, now)
        results += r
        alerts += a + engine_news(engine, state, now)
        ssh = ssh_signin(cfg["WATCH_RELAY_IP"], "relay")
        if ssh:
            results.append(ssh)
    if due(state, "relay_ports", HOURLY, now):
        results.append(exposure(cfg["WATCH_RELAY_IP"], "relay"))
    return results


def api_health(cfg: dict) -> dict:
    """The API's own health reply, for its session count. The site server does
    not judge the public site: the relay server does that, as a visitor would."""
    status, _, body = http(cfg["WATCH_SITE"].rstrip("/") + "/api/health")
    try:
        health = json.loads(body) if status == 200 else {}
    except ValueError:
        health = {}
    return health if isinstance(health, dict) else {}


def relay_pass(cfg: dict, engine: dict, state: dict, now: float, alerts: list) -> list:
    results, found = containers((RELAY_CONTAINER,), state, now)
    alerts += found
    results += box_health("relay")
    tip, _ = chain_tip(state, now)
    results += relay_results(cfg, tip, now)
    site_results, _ = public_site(cfg)
    results += site_results
    beats = latest_beats(cfg, now)
    beat = beat_result(beats, "site", now)
    if beat:
        results.append(beat)
    if due(state, "hourly", HOURLY, now):
        results.append(engine_build(RELAY_CONTAINER, engine))
        results.append(exposure(cfg["WATCH_SITE_IP"], "site"))
    if due(state, "daily", DAILY, now):
        for extra in (domain_expiry(cfg["WATCH_DOMAIN"]), ssh_signin(cfg["WATCH_SITE_IP"], "site")):
            if extra:
                results.append(extra)
    return results


def outside_pass(cfg: dict) -> int:
    """GitHub keeps no state between runs, so the alert topic's own recent
    history says whether this was already sent."""
    now = time.time()
    beats = latest_beats(cfg, now)
    if beats is None:
        log("ntfy did not answer; nothing to judge")
        return 0
    site_age = now - beats.get("site", {}).get("ts", 0)
    relay_age = now - beats.get("relay", {}).get("ts", 0)
    log(f"outside: site beat {site_age / MINUTE:.0f} min ago, relay beat {relay_age / MINUTE:.0f} min ago")
    wanted = []
    if site_age > BOTH_QUIET and relay_age > BOTH_QUIET:
        wanted.append(("both-quiet", "Both ZAIM servers have gone quiet. Check DigitalOcean: the account, "
                       "billing, or a region outage."))
    elif relay_age > BOTH_QUIET:
        results, _ = public_site(cfg)
        wanted += [(r.key.replace(".", "-"), r.text) for r in results if r.level != "ok"]
    if not wanted:
        return 0
    history = poll(cfg, cfg["WATCH_ALERT_TOPIC"], "12h") or []
    sent = {t for event in history for t in (event.get("tags") or [])}
    for key, text in wanted:
        tag = f"k-{key}"
        if tag in sent:
            continue
        publish(cfg, cfg["WATCH_ALERT_TOPIC"], text + " (seen from GitHub)", "ZAIM Problem", "high", tag)
    return 0


def weekly(state: dict, role: str, results: list[Result], now: float) -> list:
    when = dt.datetime.fromtimestamp(now, dt.timezone.utc)
    week = f"{when:%G-W%V}"
    if when.weekday() != WEEKLY_DAY or when.hour < WEEKLY_HOUR or state.get("weekly") == week:
        return []
    state["weekly"] = week
    failing = [k for k, c in state.get("checks", {}).items() if c.get("alerted")]
    text = (f"ZAIM watch on the {role} server is on. All {len(state.get('checks', {}))} checks pass."
            if not failing else f"ZAIM watch on the {role} server is on. Still failing: {', '.join(failing)}.")
    return [("ZAIM Weekly", text, "low", "")]


def run_pass(cfg: dict, role: str) -> int:
    state_path = cfg.get("WATCH_STATE") or os.path.join(HERE, "state.json")
    try:
        with open(state_path) as f:
            state = json.load(f)
    except (OSError, ValueError):
        state = {}
    now = time.time()
    engine = load_engine()
    passes = {"site": site_pass, "relay": relay_pass}
    crash_fixed = f"The watch on the {role} server runs all its checks again."
    # Each pass adds its alerts to this list as it makes them: a notice is
    # marked as said when it is made, so it must reach deliver() even if a
    # later check in the same pass crashes.
    alerts: list = []
    try:
        results = passes[role](cfg, engine, state, now, alerts)
        results.append(ok(f"watch.{role}", crash_fixed))
    except Exception as e:  # noqa: BLE001 - one bad check or file must not stop the alerts, state and beat
        log(f"the {role} pass crashed: {type(e).__name__}: {str(e)[:200]}")
        results = [Result(f"watch.{role}", "fail", f"The watch on the {role} server hit an error "
                          f"({type(e).__name__}). Its other checks did not run.", crash_fixed)]
    alerts = judge(results, state, now) + alerts
    alerts += weekly(state, role, results, now)
    state["outbox"] = deliver(cfg, state.get("outbox", []) + [[*a, now] for a in alerts], now)
    healthy = not any(c.get("alerted") == "fail" for c in state.get("checks", {}).values())
    send_beat(cfg, state, role, healthy, now)
    cutoff = now - NOTICE_KEEP
    state["notices"] = {k: v for k, v in state.get("notices", {}).items() if v > cutoff}
    bad = sorted(r.key for r in results if r.level != "ok")
    log(f"{role}: {len(results)} checks, {len(bad)} not ok" + (f" ({', '.join(bad)})" if bad else ""))
    part = state_path + ".part"
    with open(part, "w") as f:
        json.dump(state, f)
    os.replace(part, state_path)
    return 0


def deliver(cfg: dict, outbox: list, now: float) -> list:
    """Sends each alert, oldest first, and returns the ones ntfy did not take.
    judge() has already counted them as said, so dropping one would silence a
    problem until its next reminder and lose a "fixed" or a notice for good.
    A late one says when it was first meant to go out."""
    for i, item in enumerate(outbox):
        try:
            title, message, priority, tags, at = item
        except (TypeError, ValueError):
            continue
        if now - at > OUTBOX_KEEP:
            log(f"alert dropped after a day unsent: {message}")
            continue
        late = now - at > LATE_NOTE
        text = message + (f" (from {dt.datetime.fromtimestamp(at, dt.timezone.utc):%H:%M} UTC)" if late else "")
        status = post(cfg, cfg["WATCH_ALERT_TOPIC"], text, title, priority, tags)
        if status == 200:
            log(f"alert sent [{priority}] {text}")
        elif status in MESSAGE_REFUSED:
            log(f"alert refused by ntfy ({status}), dropped: {text}")
        else:
            # ntfy is down, busy or set up wrong: one wait per pass, not one per alert, and the order holds.
            log(f"alert NOT SENT ({status}), kept for the next pass with {len(outbox) - i - 1} more: {text}")
            return outbox[i:][-OUTBOX_MAX:]
    return []


def trim_log(path: str) -> None:
    try:
        if os.path.getsize(path) > LOG_MAX:
            with open(path, "rb") as f:
                f.seek(-LOG_MAX // 2, os.SEEK_END)
                tail = f.read()
            with open(path, "wb") as f:
                f.write(tail)
    except OSError:
        pass


def main() -> int:
    parser = argparse.ArgumentParser(description="ZAIM watch: one pass of checks")
    parser.add_argument("--role", choices=("site", "relay", "outside"), required=True)
    parser.add_argument("--env", default=os.path.join(HERE, "watch.env"))
    parser.add_argument("--test-alert", action="store_true", help="send one test alert and stop")
    args = parser.parse_args()
    os.umask(0o077)
    cfg = load_settings(args.env)
    missing = [k for k in ("WATCH_ALERT_TOPIC", "WATCH_BEAT_TOPIC", "WATCH_BEAT_KEY") if not cfg.get(k)]
    if not missing and not HEX64.fullmatch(cfg["WATCH_BEAT_KEY"]):
        missing = ["WATCH_BEAT_KEY (64 hex characters)"]
    if missing:
        log("missing settings: " + ", ".join(missing))
        return 2
    if args.test_alert:
        sent = publish(cfg, cfg["WATCH_ALERT_TOPIC"], f"ZAIM watch on the {args.role} side can reach your phone.",
                       "ZAIM Test", "default", "")
        log("test alert " + ("sent" if sent else "NOT SENT"))
        return 0 if sent else 1
    if args.role == "outside":
        return outside_pass(cfg)
    lock = open(os.path.join(HERE, ".lock"), "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        log("another pass is still running")
        return 0
    trim_log(os.path.join(HERE, "cron.log"))
    return run_pass(cfg, args.role)


if __name__ == "__main__":
    sys.exit(main())
