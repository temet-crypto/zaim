"""ops/watch/watch.py: the parts that decide what reaches the phone."""
import importlib.util
import json
import os
import sys
import time

import pytest

HERE = os.path.dirname(__file__)
WATCH = os.path.join(HERE, "..", "ops", "watch", "watch.py")
spec = importlib.util.spec_from_file_location("watch", WATCH)
watch = importlib.util.module_from_spec(spec)
sys.modules["watch"] = watch       # dataclasses look their module up by name
spec.loader.exec_module(watch)

KEY = bytes(range(32))
NOW = 1_800_000_000.0
TIP = 3_720_000
BLOCK_SECS = 25.0
ENGINE = watch.load_engine()

ZEBRA = """
    pub mod mainnet {
        pub const BEFORE_OVERWINTER: Height = Height(1);
        pub const NU8: Height = Height(3_685_000);
        pub const NU9: Height = Height(%d);
    }
    pub mod testnet {
        pub const NU8: Height = Height(4_726_000);
    }
"""
LRZ = """
impl Parameters for MainNetwork {
    fn activation_height(&self, nu: NetworkUpgrade) -> Option<BlockHeight> {
        match nu {
            NetworkUpgrade::Nu8 => Some(BlockHeight(3_685_000)),
            #[cfg(zcash_unstable = "nutachyon")]
            NetworkUpgrade::NuTachyon => None,
        }
    }
}
impl Parameters for TestNetwork {
    fn activation_height(&self, nu: NetworkUpgrade) -> Option<BlockHeight> {
        match nu {
            NetworkUpgrade::Nu8 => Some(BlockHeight(4_726_000)),
            NetworkUpgrade::Nu9 => Some(BlockHeight(4_900_000)),
        }
    }
}
"""


def fake_http(pages):
    def http(url, *args, **kwargs):
        for part, body in pages.items():
            if part in url:
                return 200, {}, body.encode()
        return 404, {}, b""
    return http


def blocks_in(days):
    return int(days * watch.DAY / BLOCK_SECS)


# ---------------------------------------------------------------- beats

def test_a_signed_beat_reads_back():
    beat = watch.read_beat(KEY, watch.make_beat(KEY, "site", True, NOW), NOW)
    assert beat == {"v": 1, "role": "site", "ts": int(NOW), "ok": True}


@pytest.mark.parametrize("change", [
    lambda b: {**b, "ts": b["ts"] + 1},                 # replayed with a newer time
    lambda b: {**b, "role": "relay"},                   # claims to be the other server
    lambda b: {**b, "extra": 1},                        # carries more than a beat
    lambda b: {k: v for k, v in b.items() if k != "sig"},
])
def test_a_beat_changed_after_signing_is_refused(change):
    beat = json.loads(watch.make_beat(KEY, "site", True, NOW))
    assert watch.read_beat(KEY, json.dumps(change(beat)), NOW) is None


def test_a_beat_signed_with_another_key_or_from_the_future_is_refused():
    assert watch.read_beat(KEY, watch.make_beat(bytes(32), "site", True, NOW), NOW) is None
    future = NOW + watch.HOUR
    assert watch.read_beat(KEY, watch.make_beat(KEY, "site", True, future), NOW) is None
    assert watch.read_beat(KEY, "not json", NOW) is None


def test_a_quiet_peer_fails_and_an_unknown_answer_is_no_result():
    fresh = {"relay": {"ts": int(NOW - watch.MINUTE)}}
    stale = {"relay": {"ts": int(NOW - 2 * watch.BEAT_STALE)}}
    assert watch.beat_result(fresh, "relay", NOW).level == "ok"
    assert watch.beat_result(stale, "relay", NOW).level == "fail"
    assert watch.beat_result({}, "relay", NOW).level == "fail"
    assert watch.beat_result(None, "relay", NOW) is None


# ---------------------------------------------------------------- judging

def failing(confirm=2, level="fail"):
    return watch.Result("site.page", level, "The site does not load.", "The site loads again.", confirm)


def test_a_failure_alerts_once_confirmed_then_reminds_then_says_fixed():
    state = {}
    assert watch.judge([failing()], state, NOW) == []
    first = watch.judge([failing()], state, NOW + 600)
    assert [(t, p) for t, _, p, _ in first] == [("ZAIM Problem", "high")]
    assert watch.judge([failing()], state, NOW + 1200) == []
    later = watch.judge([failing()], state, NOW + 600 + watch.REMIND_FAIL)
    assert later[0][1].startswith("Still, after 12 hours")
    fixed = watch.judge([watch.ok("site.page", "The site loads again.")], state, NOW + watch.DAY)
    assert fixed == [("ZAIM Fixed", "The site loads again.", "default", "")]
    assert watch.judge([watch.ok("site.page", "The site loads again.")], state, NOW + watch.DAY) == []


def test_a_warning_that_turns_into_a_failure_alerts_again():
    state = {}
    assert watch.judge([failing(1, "warn")], state, NOW)[0][2] == "default"
    worse = watch.judge([failing(1)], state, NOW + 600)
    assert worse[0][2] == "high" and not worse[0][1].startswith("Still")


def test_a_one_pass_blip_never_alerts():
    state = {}
    assert watch.judge([failing()], state, NOW) == []
    assert watch.judge([watch.ok("site.page", "The site loads again.")], state, NOW + 600) == []


def test_a_notice_is_sent_once():
    state = {}
    assert len(watch.notice(state, "release.x", "New engine release.", NOW)) == 1
    assert watch.notice(state, "release.x", "New engine release.", NOW + 1) == []


def test_the_weekly_line_comes_once_on_sunday_afternoon():
    sunday = watch.dt.datetime(2026, 12, 27, 17, tzinfo=watch.dt.timezone.utc).timestamp()
    state = {"checks": {"site.page": {"alerted": ""}}}
    assert watch.weekly(state, "site", [], sunday - watch.DAY) == []
    line = watch.weekly(state, "site", [], sunday)
    assert line and "All 1 checks pass" in line[0][1]
    assert watch.weekly(state, "site", [], sunday + watch.HOUR) == []


# ---------------------------------------------------------------- upgrades

def test_upgrade_tables_parse_both_spellings_into_one_key():
    zebra = watch.parse_zebra(ZEBRA % 3_900_000)
    lrz = watch.parse_lrz(LRZ)
    assert zebra["mainnet"]["NU9"] == 3_900_000 and zebra["mainnet"]["NU8"] == 3_685_000
    assert lrz["mainnet"]["NUTACHYON"] is None and lrz["testnet"]["NU9"] == 4_900_000


def test_a_scheduled_upgrade_the_engine_lacks_is_announced_then_fails_near_the_date(monkeypatch):
    far = TIP + blocks_in(45)
    monkeypatch.setattr(watch, "http", fake_http({"zebra": ZEBRA % far, "librustzcash": LRZ}))
    state = {}
    results, alerts = watch.upgrades(ENGINE, TIP, BLOCK_SECS, state, NOW)
    texts = [a[1] for a in alerts]
    assert any("NU9 is set for mainnet block" in t and "about 45 days" in t for t in texts)
    assert any("on testnet at block 4,900,000" in t for t in texts)
    assert any("NuTachyon" in t and "no date yet" in t for t in texts)
    assert results[0].level == "ok"
    assert watch.upgrades(ENGINE, TIP, BLOCK_SECS, state, NOW)[1] == []
    near = TIP + blocks_in(5)
    monkeypatch.setattr(watch, "http", fake_http({"zebra": ZEBRA % near, "librustzcash": LRZ}))
    results, alerts = watch.upgrades(ENGINE, TIP, BLOCK_SECS, {}, NOW)
    assert results[0].level == "fail" and "5 days away" in results[0].text


def test_upgrades_the_engine_already_knows_say_nothing(monkeypatch):
    known = ZEBRA.replace("        pub const NU9: Height = Height(%d);\n", "")
    monkeypatch.setattr(watch, "http", fake_http({"zebra": known, "librustzcash": LRZ.replace(
        "            NetworkUpgrade::Nu9 => Some(BlockHeight(4_900_000)),\n", "").replace(
        "            #[cfg(zcash_unstable = \"nutachyon\")]\n            NetworkUpgrade::NuTachyon => None,\n", "")}))
    results, alerts = watch.upgrades(ENGINE, TIP, BLOCK_SECS, {}, NOW)
    assert alerts == [] and results[0].level == "ok"


# ---------------------------------------------------------------- engine

def canary(**changes):
    out = {"ok": True, "height": TIP, "server_height": TIP, "branch": "42e13092", "secs": 30}
    return {**out, **changes}


def levels(results):
    return {r.key: r.level for r in results}


def test_a_canary_at_the_tip_passes():
    state = {}
    assert set(levels(watch.canary_results(canary(), TIP, ENGINE, state, NOW, "zec.rocks")).values()) == {"ok"}
    assert state["canary"]["height"] == TIP


def test_an_upgrade_the_engine_lacks_fails_at_once_in_plain_words():
    out = {"ok": False, "step": "scan", "error": "invalid consensus branch id 0x1234abcd", "upgrade_error": True}
    (result,) = watch.canary_results(out, TIP, ENGINE, {}, NOW, "zec.rocks")
    assert result.level == "fail" and result.confirm == 1 and "network upgraded" in result.text


def test_a_lagging_engine_an_unknown_branch_and_a_stuck_server_each_fail():
    behind = watch.canary_results(canary(height=TIP - 100), TIP, ENGINE, {}, NOW, "zec.rocks")
    assert levels(behind)["engine.canary"] == "fail"
    branch = watch.canary_results(canary(branch="deadbeef"), TIP, ENGINE, {}, NOW, "zec.rocks")
    assert levels(branch)["engine.branch"] == "fail"
    lagging = watch.canary_results(canary(server_height=TIP - 100), TIP, ENGINE, {}, NOW, "zec.rocks")
    assert levels(lagging)["engine.server"] == "fail"
    state = {"server_seen": {"height": TIP, "at": NOW - 3 * watch.HOUR}}
    stuck = watch.canary_results(canary(), 0, ENGINE, state, NOW, "zec.rocks")
    assert levels(stuck)["engine.server"] == "fail"


# ---------------------------------------------------------------- relay

@pytest.fixture
def relay_dir(tmp_path):
    def write(name, value):
        (tmp_path / name).write_text(json.dumps(value))
    return tmp_path, write


def relay(path, tip=TIP, now=NOW):
    return levels(watch.relay_results({"WATCH_RELAY_STATE": str(path)}, tip, now))


def test_a_healthy_relay_passes(relay_dir):
    path, write = relay_dir
    write("health.json", {"ts": int(NOW), "ok": True, "errors_in_a_row": 0, "height": TIP})
    write("reply_queue.json", [])
    assert set(relay(path).values()) == {"ok"}


def test_relay_failures_each_name_themselves(relay_dir):
    path, write = relay_dir
    assert relay(path)["relay.loop"] == "fail"                       # no report yet
    write("health.json", {"ts": int(NOW - 2 * watch.RELAY_LOOP_STALE), "height": TIP})
    assert relay(path)["relay.loop"] == "fail"
    write("health.json", {"ts": int(NOW), "upgrade_error": True, "height": TIP - 500})
    found = relay(path)
    assert found["relay.loop"] == "fail" and found["relay.tip"] == "fail"
    write("health.json", {"ts": int(NOW), "height": TIP})
    write("reply_queue.json", [{"queued_at": NOW - 3 * watch.HOUR, "reply_addr": "u1secret"}])
    write("ambiguous.json", [{"reply_addr": "u1secret"}])
    found = relay(path)
    assert found["relay.replies"] == "fail" and found["relay.ambiguous"] == "fail"


def test_relay_alert_text_never_carries_what_the_state_files_hold(relay_dir):
    path, write = relay_dir
    write("health.json", {"ts": int(NOW), "height": TIP})
    write("reply_queue.json", [{"queued_at": NOW - 3 * watch.HOUR, "reply_addr": "u1secret", "memos": ["abc"]}])
    write("ambiguous.json", [{"reply_addr": "u1secret"}])
    results = watch.relay_results({"WATCH_RELAY_STATE": str(path)}, TIP, NOW)
    assert not any("u1secret" in r.text or "abc" in r.text for r in results)


# ---------------------------------------------------------------- outside

def test_the_outside_watcher_speaks_once_when_both_servers_are_quiet(monkeypatch):
    sent = []
    old = int(time.time() - 2 * watch.BOTH_QUIET)
    beats = [{"event": "message", "message": watch.make_beat(KEY, role, True, old)} for role in ("site", "relay")]
    history = []

    def poll(cfg, topic, since):
        return beats if topic == "beats" else history

    def publish(cfg, topic, message, title="", priority="default", tags=""):
        sent.append((message, tags))
        history.append({"event": "message", "tags": tags.split(",")})
        return True

    monkeypatch.setattr(watch, "poll", poll)
    monkeypatch.setattr(watch, "publish", publish)
    cfg = {"WATCH_BEAT_TOPIC": "beats", "WATCH_ALERT_TOPIC": "alerts", "WATCH_BEAT_KEY": KEY.hex()}
    watch.outside_pass(cfg)
    watch.outside_pass(cfg)
    assert len(sent) == 1 and "Both ZAIM servers" in sent[0][0] and "k-both-quiet" in sent[0][1]


# ---------------------------------------------------------------- flow test, outside runs, canary

def write_flow(tmp_path, monkeypatch, **flow):
    monkeypatch.setattr(watch, "HERE", str(tmp_path))
    (tmp_path / "flow.json").write_text(json.dumps({"ts": NOW, "ok": True, "step": "done", **flow}))


def test_a_failed_flow_names_the_step_but_never_an_address(tmp_path, monkeypatch):
    address = "utest1" + "q" * 60
    write_flow(tmp_path, monkeypatch, ok=False, step=f"send with a memo (answer 400: bad {address})")
    result = watch.flow_result(NOW)
    assert result.level == "fail" and "send with a memo" in result.text
    assert "utest1" not in result.text and "qqqq" not in result.text


def test_low_test_coins_warn_and_a_stale_flow_warns(tmp_path, monkeypatch):
    write_flow(tmp_path, monkeypatch, low_funds=True)
    assert watch.flow_result(NOW).level == "warn"
    write_flow(tmp_path, monkeypatch, ts=NOW - watch.FLOW_STALE - 1)
    assert watch.flow_result(NOW).level == "warn"
    write_flow(tmp_path, monkeypatch)
    assert watch.flow_result(NOW).level == "ok"


def test_the_canary_waits_only_for_a_live_flow_test(tmp_path, monkeypatch):
    monkeypatch.setattr(watch, "HERE", str(tmp_path))
    marker = tmp_path / "flow.running"
    assert not watch.flow_running(time.time())
    marker.write_text("1")
    assert watch.flow_running(time.time())
    os.utime(marker, (0, 0))
    assert not watch.flow_running(time.time())


def runs_page(*runs):
    return json.dumps({"workflow_runs": [
        {"created_at": watch.dt.datetime.fromtimestamp(ts, watch.dt.timezone.utc).isoformat(),
         "status": status, "conclusion": conclusion} for ts, status, conclusion in runs]})


def test_the_outside_watcher_is_checked_for_stopping_and_for_failing(monkeypatch):
    recent, old = NOW - watch.HOUR, NOW - watch.OUTSIDE_STALE - 1
    cases = [((recent, "completed", "success"),), ((recent, "in_progress", None), (old, "completed", "success")),
             ((old, "completed", "success"),), ((recent, "completed", "failure"),)]
    seen = []
    for runs in cases:
        monkeypatch.setattr(watch, "http", fake_http({"actions/workflows": runs_page(*runs)}))
        seen.append(watch.outside_runs(NOW).level)
    assert seen == ["ok", "ok", "warn", "warn"]


def test_test_engines_run_locked_down_and_behind_people():
    cmd = watch.canary_command("c", "sha256:abc", "https://zec.rocks:443", TIP)
    for flag in (["--cap-drop", "ALL"], ["--security-opt", "no-new-privileges"], ["--user", "65534:65534"],
                 ["--cpu-shares", "256"], ["--ulimit", "core=0"]):
        assert any(cmd[i:i + 2] == flag for i in range(len(cmd))), flag
    assert "--read-only" in cmd and "--privileged" not in cmd


def test_a_forged_beat_is_dropped_not_a_crash():
    good = json.loads(watch.make_beat(KEY, "site", True, NOW))
    for sig in ("é" * 64, "A" * 64, 12345, None, ["x"]):
        assert watch.read_beat(KEY, json.dumps({**good, "sig": sig}), NOW) is None
    for bad in ({**good, "ts": True}, {**good, "role": ["site"]}, {**good, "ok": "yes"}):
        assert watch.read_beat(KEY, json.dumps(bad), NOW) is None
    assert watch.read_beat(KEY, "[1, 2]", NOW) is None and watch.read_beat(KEY, "[" * 4000, NOW) is None
    assert watch.read_beat(KEY, json.dumps({**good, "sig": "\ud800" * 64}), NOW) is None
    assert watch.read_beat(KEY, json.dumps({**good, "role": "\ud800"}), NOW) is None
    assert watch.read_beat(KEY, json.dumps(good), NOW)["role"] == "site"


def test_an_alert_ntfy_did_not_take_goes_out_on_the_next_pass(monkeypatch):
    up = {"ok": False}
    sent = []
    def post(cfg, topic, message, title="", priority="default", tags=""):
        if up["ok"]:
            sent.append((title, message))
        return 200 if up["ok"] else 0
    monkeypatch.setattr(watch, "post", post)
    cfg = {"WATCH_ALERT_TOPIC": "t"}
    outbox = watch.deliver(cfg, [["ZAIM Problem", "The page is down.", "high", "", NOW]], NOW)
    assert len(outbox) == 1 and not sent
    up["ok"] = True
    assert watch.deliver(cfg, outbox, NOW + watch.HOUR) == []
    first_due = watch.dt.datetime.fromtimestamp(NOW, watch.dt.timezone.utc)
    assert sent[0] == ("ZAIM Problem", f"The page is down. (from {first_due:%H:%M} UTC)")
    assert watch.deliver(cfg, [["ZAIM Fixed", "Back.", "default", "", NOW - 2 * watch.DAY]], NOW) == []
    assert len(sent) == 1
    tries = []
    monkeypatch.setattr(watch, "post", lambda *a, **k: tries.append(a) or 503)
    queue = [["ZAIM Problem", f"Down {i}.", "high", "", NOW] for i in range(3)]
    assert watch.deliver(cfg, queue, NOW) == queue and len(tries) == 1
    monkeypatch.setattr(watch, "post", lambda cfg, topic, message, *a, **k: 400 if "0" in message else 200)
    assert watch.deliver(cfg, queue, NOW) == []
    monkeypatch.setattr(watch, "post", lambda *a, **k: 401)
    assert watch.deliver(cfg, queue, NOW) == queue


def test_no_explorer_height_means_no_all_clear(monkeypatch):
    monkeypatch.setattr(watch, "http", fake_http({"zebra": ZEBRA % 3_800_000, "librustzcash": LRZ}))
    results, alerts = watch.upgrades(ENGINE, 0, BLOCK_SECS, {}, NOW)
    assert not any(r.key == "upgrade.ready" for r in results)
    assert any("NU9" in a[1] and "3,800,000" in a[1] for a in alerts)
    state = {"tip": {"height": TIP, "at": NOW - watch.HOUR, "block_secs": BLOCK_SECS}}
    results, _ = watch.upgrades(ENGINE, 0, BLOCK_SECS, state, NOW)
    assert [r.level for r in results if r.key == "upgrade.ready"] == ["ok"]


def test_alert_titles_say_the_level_in_words_and_carry_no_emoji():
    state = {}
    fail = watch.Result("site.page", "fail", "Down.", "Up.", confirm=1)
    warn = watch.Result("site.tls", "warn", "Soon.", "Fine.", confirm=1)
    alerts = watch.judge([fail, warn], state, NOW)
    alerts += watch.judge([watch.ok("site.page", "Up.")], state, NOW + 60)
    alerts += watch.notice(state, "n", "News.", NOW)
    assert [a[0] for a in alerts] == ["ZAIM Problem", "ZAIM Warning", "ZAIM Fixed", "ZAIM Notice"]
    assert all(a[3] == "" for a in alerts)
    assert watch.first_up("the wallet API") == "The wallet API"


def test_an_expired_domain_says_so_in_plain_words(monkeypatch):
    gone = (watch.dt.datetime.now(watch.dt.timezone.utc) - watch.dt.timedelta(days=3)).isoformat()
    monkeypatch.setattr(watch, "http", fake_http({"rdap": json.dumps(
        {"events": [{"eventAction": "expiration", "eventDate": gone}]})}))
    result = watch.domain_expiry("example.com")
    assert result.level == "fail" and result.text == "The example.com domain has run out. Renew it now."


def test_a_crashing_check_still_alerts_saves_state_and_beats(tmp_path, monkeypatch):
    sent, beats = [], []
    def broken(*args):
        raise ValueError("a bad field")
    monkeypatch.setattr(watch, "site_pass", broken)
    monkeypatch.setattr(watch, "post", lambda cfg, topic, message, title="", *a, **k: sent.append(title) or 200)
    monkeypatch.setattr(watch, "send_beat", lambda cfg, state, role, healthy, now: beats.append(healthy))
    cfg = {"WATCH_STATE": str(tmp_path / "state.json"), "WATCH_ALERT_TOPIC": "t"}
    watch.run_pass(cfg, "site")
    watch.run_pass(cfg, "site")
    assert "ZAIM Problem" in sent and len(beats) == 2 and beats[-1] is False
    assert json.loads((tmp_path / "state.json").read_text())["checks"]["watch.site"]["alerted"] == "fail"


def test_an_upgrade_table_that_cannot_be_read_never_passes_for_all_clear(monkeypatch):
    moved = ZEBRA.replace("pub mod mainnet", "pub mod main_network") % 3_800_000
    monkeypatch.setattr(watch, "http", fake_http({"zebra": moved, "librustzcash": LRZ}))
    results, _ = watch.upgrades(ENGINE, TIP, BLOCK_SECS, {}, NOW)
    found = levels(results)
    assert found["upgrade.source"] == "warn" and found["upgrade.ready"] == "ok"
    assert "zebra" in next(r.text for r in results if r.key == "upgrade.source")
    monkeypatch.setattr(watch, "http", fake_http({}))
    results, alerts = watch.upgrades(ENGINE, TIP, BLOCK_SECS, {}, NOW)
    assert levels(results) == {"upgrade.source": "warn"} and alerts == []


def test_a_broken_http_answer_is_no_answer(monkeypatch):
    def broken(*args, **kwargs):
        raise watch.HTTPException("bad status line")
    monkeypatch.setattr(watch.urllib.request, "urlopen", broken)
    assert watch.http("https://example.com")[0] == 0


def test_a_notice_made_before_a_crash_still_goes_out(tmp_path, monkeypatch):
    sent = []
    def half(cfg, engine, state, now, alerts):
        alerts += watch.notice(state, "engine.release.v9.1", "A new engine is out.", now)
        raise ValueError("a later check broke")
    monkeypatch.setattr(watch, "site_pass", half)
    monkeypatch.setattr(watch, "post", lambda cfg, topic, message, title="", *a, **k: sent.append(message) or 200)
    monkeypatch.setattr(watch, "send_beat", lambda *a: None)
    watch.run_pass({"WATCH_STATE": str(tmp_path / "state.json"), "WATCH_ALERT_TOPIC": "t"}, "site")
    assert "A new engine is out." in sent
