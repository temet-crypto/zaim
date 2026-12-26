"""NU8 (mainnet block 3,685,000) closed the Sapling pool to new money: a
Sapling address can be paid only from Sapling funds. Every address ZAIM hands
out to be paid now carries an Orchard receiver, and a Sapling address saved
before NU8 is swapped out the first time the engine is up."""
import asyncio
import json
import os

import pytest

# conftest.py points WALLET_DIR at a fresh folder before this import.
os.environ.setdefault("ZCASH_CHAIN", "mainnet")

import api.main as m  # noqa: E402


@pytest.fixture(autouse=True)
def own_dir(monkeypatch, tmp_path):
    monkeypatch.setattr(m, "WDIR", str(tmp_path))
    monkeypatch.setattr(m, "addr_locks", {})

WN = "zw_0123456789abcdef"
ZS = "zs1" + "q" * 75
UA = "u1" + "w" * 170          # orchard + sapling receivers, the long one
O1 = "u1" + "a" * 104          # orchard only
O2 = "u1" + "b" * 104


def run(coro):
    return asyncio.run(coro)


def wallet(meta=None):
    os.makedirs(os.path.join(m.WDIR, WN), exist_ok=True)
    path = m._meta_path(WN)
    if meta is None:
        if os.path.exists(path):
            os.remove(path)
    else:
        with open(path, "w") as f:
            json.dump(meta, f)
    return {"wallet_name": WN}


def stub(monkeypatch, new_addresses=(O1, O2), fail=False):
    calls = []
    fresh = list(new_addresses)

    async def fake(wn, cmd, args=None):
        calls.append((cmd,) + tuple(args or []))
        if cmd == "new_address":
            if fail:
                raise RuntimeError("engine is not up")
            kind = (args or [""])[0]
            if kind == "z":
                return [{"encoded_address": ZS}]
            if kind == "oz":
                return [{"encoded_address": UA}]
            return [{"encoded_address": fresh.pop(0)}]
        if cmd == "t_addresses":
            return [{"encoded_address": "t1" + "c" * 33}]
        return {"raw": "ok"}

    monkeypatch.setattr(m, "azec", fake)
    return calls


class TestPayable:
    def test_a_sapling_address_gives_way_to_the_unified_one(self):
        assert m._payable(ZS, UA) == UA

    def test_an_orchard_address_stays(self):
        assert m._payable(O1, UA) == O1

    def test_sapling_with_nothing_better_is_left_for_the_caller(self):
        assert m._payable(ZS, "") == ZS

    @pytest.mark.parametrize("a", ["zs1abc", "ztestsapling1abc"])
    def test_both_networks_count_as_sapling(self, a):
        assert m._is_sapling(a)

    @pytest.mark.parametrize("a", ["u1abc", "utest1abc", "t1abc", "", None])
    def test_nothing_else_does(self, a):
        assert not m._is_sapling(a)


class TestReadAddresses:
    def test_a_new_wallet_derives_orchard_never_sapling(self, monkeypatch):
        wallet()
        calls = stub(monkeypatch)
        z, t, ua = run(m._read_addresses(WN))
        assert z == O1 and ua == UA and t.startswith("t1")
        assert ("new_address", "z") not in calls
        assert ("new_address", "o") in calls

    def test_a_sapling_address_saved_before_nu8_is_replaced_once(self, monkeypatch):
        wallet({"z_address": ZS, "t_address": "t1x", "ua_address": UA})
        stub(monkeypatch)
        assert run(m._read_addresses(WN))[0] == O1
        with open(m._meta_path(WN)) as f:
            saved = json.load(f)
        assert saved["z_address"] == O1 and saved["ua_address"] == UA and saved["t_address"] == "t1x"
        calls = stub(monkeypatch)
        assert run(m._read_addresses(WN))[0] == O1
        assert calls == []   # cached now: no second derivation

    def test_without_deriving_the_unified_address_stands_in(self, monkeypatch):
        wallet({"z_address": ZS, "t_address": "t1x", "ua_address": UA})
        calls = stub(monkeypatch)
        assert run(m._read_addresses(WN, derive=False))[0] == UA
        assert calls == []

    def test_an_engine_that_is_down_falls_back_to_the_unified_address(self, monkeypatch):
        wallet({"z_address": ZS, "t_address": "t1x", "ua_address": UA})
        stub(monkeypatch, fail=True)
        assert run(m._read_addresses(WN))[0] == UA
        with open(m._meta_path(WN)) as f:
            assert json.load(f)["z_address"] == ZS   # nothing half written


class TestOneDerivationAtATime:
    def test_two_requests_at_once_hand_out_one_address(self, monkeypatch):
        wallet({"z_address": ZS, "t_address": "t1x", "ua_address": UA})
        fresh, calls = [O1, O2], []

        async def slow(wn, cmd, args=None):
            calls.append((cmd,) + tuple(args or []))
            await asyncio.sleep(0.01)   # the engine takes a moment, so the two overlap
            return [{"encoded_address": fresh.pop(0)}]
        monkeypatch.setattr(m, "azec", slow)

        async def both():
            return await asyncio.gather(m._read_addresses(WN), m._read_addresses(WN))
        a, b = run(both())
        assert a[0] == b[0] == O1 and calls.count(("new_address", "o")) == 1
        with open(m._meta_path(WN)) as f:
            assert json.load(f)["z_address"] == O1

    def test_a_new_address_that_cannot_be_saved_is_not_handed_out(self, monkeypatch):
        wallet({"z_address": ZS, "t_address": "t1x", "ua_address": UA})
        stub(monkeypatch)

        def full(*a):
            raise OSError("disk full")
        monkeypatch.setattr(m, "_atomic_write_json", full)
        assert run(m._read_addresses(WN))[0] == UA

    def test_without_deriving_nothing_cached_starts_nothing(self, monkeypatch):
        wallet()
        calls = stub(monkeypatch)
        assert run(m._read_addresses(WN, derive=False)) == ("", "", "")
        assert calls == []

    def test_escrow_with_nothing_cached_goes_on_to_derive(self, monkeypatch):
        os.makedirs(os.path.join(m.WDIR, m.ESCROW_WN), exist_ok=True)
        monkeypatch.setattr(m, "ZINGO_SESSIONS", True)
        monkeypatch.setattr(m, "escrow_addr", {})
        calls = stub(monkeypatch)
        assert run(m.ensure_escrow())
        assert ("new_address", "o") in calls and m.escrow_addr["z"] == O1


class TestWhereMoneyIsSent:
    def test_a_request_gets_a_fresh_orchard_address(self, monkeypatch):
        s = wallet({"z_address": O1, "t_address": "t1x", "ua_address": UA})
        calls = stub(monkeypatch, new_addresses=(O2,))
        r = run(m.request_create(m.RequestCreateReq(amount=0.25, memo=""), s))
        rec = r.get("request", r)
        assert rec["address"] == O2
        assert ("new_address", "o") in calls and ("new_address", "z") not in calls

    def test_a_reply_address_in_a_message_is_payable(self, monkeypatch):
        stub(monkeypatch)
        monkeypatch.setattr(m, "TREASURY_ADDRESS", "")
        s = {"wallet_name": WN, "z_address": ZS, "ua_address": UA}
        out = run(m._apply_fees(s, "message", [{"address": O2, "amount": m.DUST, "memo": "hi"}]))
        outputs = out[0] if isinstance(out, tuple) else out
        memo = next(o["memo"] for o in outputs if o.get("address") == O2)
        assert memo.endswith("Reply-to: " + UA) and ZS not in memo

    def test_a_vault_claim_pays_the_unified_address(self):
        assert m._claim_addr({"z_address": ZS, "ua_address": UA}) == UA
        assert m._claim_addr({"z_address": O1, "ua_address": UA}) == O1

    def test_vault_money_goes_to_the_escrow_unified_address(self, monkeypatch):
        monkeypatch.setitem(m.escrow_addr, "z", ZS)
        monkeypatch.setitem(m.escrow_addr, "ua", UA)
        assert m._escrow_pay_addr() == UA

    def test_a_session_saved_with_a_sapling_address_is_refreshed(self, monkeypatch):
        wallet({"z_address": ZS, "t_address": "t1x", "ua_address": UA})
        stub(monkeypatch)
        monkeypatch.setattr(m, "save_sessions", lambda: None)
        s = {"wallet_name": WN, "z_address": ZS, "t_address": "t1x", "ua_address": UA}
        r = run(m.get_address(s))
        assert r["z_address"] == O1 and s["z_address"] == O1


class _Refuses:
    ready = True

    def __init__(self, text):
        self.text = text

    def run(self, command, args=None, timeout=None):
        raise m.zs.CommandFailed(self.text)


class TestPayingASaplingAddress:
    TEXT = ("Error: Send error.\ncaused by: Propose send error.\ncaused by: the Sapling pool "
            "accepts no new funds since NU8. Ask the recipient for an address with an Orchard "
            "or transparent receiver.")

    def test_says_plainly_what_to_ask_for(self):
        with pytest.raises(m.HTTPException) as e:
            m._zec_in_session(_Refuses(self.TEXT), WN, "quicksend", ["[]"])
        assert e.value.status_code == 400
        assert "starts with u1" in e.value.detail

    def test_is_never_reported_as_maybe_sent(self):
        with pytest.raises(m.HTTPException) as e:
            m._zec_in_session(_Refuses("Error: the Sapling pool accepts no new funds since NU8"), WN, "quicksend", ["[]"])
        assert e.value.detail != m.OUTCOME_UNKNOWN
