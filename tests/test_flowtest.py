"""ops/watch/flowtest.py: the parts that decide pass or fail."""
import importlib.util
import os
import sys

import pytest

HERE = os.path.dirname(__file__)
FLOW = os.path.join(HERE, "..", "ops", "watch", "flowtest.py")
spec = importlib.util.spec_from_file_location("flowtest", FLOW)
flow = importlib.util.module_from_spec(spec)
sys.modules["flowtest"] = flow
spec.loader.exec_module(flow)

FUNDED = {"confirmed_ironwood_balance": 4_000_000, "unconfirmed_ironwood_balance": 50_000,
          "confirmed_orchard_balance": 10_000, "total_ironwood_balance": 4_050_000}


class Clock:
    def __init__(self):
        self.now = 1_800_000_000.0

    def time(self):
        return self.now

    def sleep(self, secs):
        self.now += secs


def fake_balances(monkeypatch, answers):
    """Each read answers the next (syncing, balance); the last one repeats."""
    clock, reads = Clock(), []
    monkeypatch.setattr(flow, "clock", clock.time)
    monkeypatch.setattr(flow, "pause", clock.sleep)

    def api(method, path, token="", body=None, timeout=900):
        syncing, balance = answers[min(len(reads), len(answers) - 1)]
        reads.append(path)
        return 200, {"balance": balance, "syncing": syncing}
    monkeypatch.setattr(flow, "api", api)
    return clock, reads


def test_only_confirmed_coins_count():
    assert flow.confirmed_zats(FUNDED) == 4_010_000


def test_the_wallets_folder_is_read_without_the_apis_own_files(tmp_path, monkeypatch):
    for name in ("_sessions.json", "_escrow", "zw_abc.sealed", "zw_def", "new_123"):
        (tmp_path / name).write_text("")
    monkeypatch.setattr(flow, "WALLETS", str(tmp_path))
    assert flow.wallet_entries() == {"zw_abc.sealed", "zw_def", "new_123"}


def test_a_failed_answer_never_carries_an_address():
    with pytest.raises(flow.FlowFailed) as failed:
        flow.must("send", 400, {"detail": "cannot pay utest1" + "x" * 70})
    assert "send (answer 400" in str(failed.value) and "utest1" not in str(failed.value)


def test_a_scan_is_done_only_when_the_balance_holds_still(monkeypatch):
    stale, fresh = {"confirmed_ironwood_balance": 0}, FUNDED
    clock, reads = fake_balances(monkeypatch, [(None, stale), (None, stale), (42.0, stale), (None, fresh)])
    started = clock.now
    assert flow.synced("t", "scan") == fresh
    assert clock.now - started >= flow.SETTLE and len(reads) >= 4 + flow.QUIET_READS


def test_a_scan_that_never_finishes_fails(monkeypatch):
    fake_balances(monkeypatch, [(10.0, FUNDED)])
    with pytest.raises(flow.FlowFailed, match="still scanning"):
        flow.synced("t", "scan")


def test_it_never_starts_off_testnet(monkeypatch):
    def no_docker(*args, **kwargs):
        raise AssertionError("docker ran for a mainnet server")
    monkeypatch.setattr(flow, "docker", no_docker)
    monkeypatch.setattr(flow, "SERVER", "https://zec.rocks:443")
    with pytest.raises(flow.FlowFailed, match="testnet only"):
        flow.start_api()


def test_cleanup_takes_only_the_new_wallets_files(tmp_path, monkeypatch):
    seeds = {"f": {"seed": "alpha " * 24}, "g": {"seed": "bravo " * 24}}
    fresh = flow.wallet_prefix("charlie " * 24)
    test_f, test_g = flow.wallet_prefix(seeds["f"]["seed"]), flow.wallet_prefix(seeds["g"]["seed"])
    monkeypatch.setattr(flow, "WALLETS", str(tmp_path))
    before = {f"{test_f}.sealed", f"{test_g}.sealed"}
    for name in before | {test_f, f"{fresh}.sealed", "new_tmp", "_sessions.json"}:
        (tmp_path / name).write_text("")
    assert flow.throwaway_entries(before, [fresh], seeds) == {f"{fresh}.sealed", "new_tmp"}
    assert flow.throwaway_entries(before, [], seeds) == {"new_tmp"}


def test_the_folder_name_matches_the_apis():
    seed = "  Alpha " * 24
    norm = " ".join(seed.strip().lower().split())
    assert flow.wallet_prefix(seed) == "zw_" + flow.hashlib.sha256(("zaim-fp-v1:" + norm).encode()).hexdigest()[:16]


def test_a_sign_out_that_leaves_the_wallet_unsealed_fails(monkeypatch):
    monkeypatch.setattr(flow, "api", lambda *a, **k: (200, {"ok": True, "sealed": False}))
    with pytest.raises(flow.FlowFailed, match="stayed unsealed"):
        flow.sign_out("t", "sign out")
    monkeypatch.setattr(flow, "api", lambda *a, **k: (200, {"ok": True, "sealed": True}))
    flow.sign_out("t", "sign out")
