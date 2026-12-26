"""Faults found by using every screen (the walk, 2026-12-25), pinned here.

Each one was a screen saying something that was not true: a payment that "may
still go through" after a plan that sent nothing, a request marked paid by
money that arrived a month earlier, a sell that could be sent twice, a failed
read shown as an empty wallet."""
import asyncio
import os
import tempfile
import time

import pytest
from fastapi import HTTPException

os.environ.setdefault("WALLET_DIR", tempfile.mkdtemp(prefix="zaim-walk-"))
os.environ.setdefault("ZCASH_CHAIN", "mainnet")

import api.main as m  # noqa: E402

WN = "zw_feedfacefeedface"


def run(coro):
    return asyncio.run(coro)


def session():
    os.makedirs(os.path.join(m.WDIR, WN), exist_ok=True)
    return {"wallet_name": WN}


def stub(monkeypatch, answers):
    """azec answered from a table keyed by command; an Exception value raises."""
    calls = []

    async def fake(wn, cmd, args=None):
        calls.append((cmd,) + tuple(args or []))
        v = answers.get(cmd, {"raw": "ok"})
        if isinstance(v, Exception):
            raise v
        return v

    monkeypatch.setattr(m, "azec", fake)
    return calls


class TestSpends:
    @pytest.mark.parametrize("cmd,args", [
        ("quicksend", ["[]"]), ("drain", ["now"]), ("migration", ["start", "ab" * 32]),
        ("migration", ["step"]), ("quickshield", None), ("drain", None),
    ])
    def test_a_send_is_a_spend(self, cmd, args):
        assert m._spends(cmd, args)

    @pytest.mark.parametrize("cmd,args", [
        ("drain", ["plan"]), ("migration", ["plan"]), ("migration", ["status"]),
        ("migration", ["cancel"]), ("balance", None), ("value_transfers", None),
    ])
    def test_a_read_or_a_stop_is_not(self, cmd, args):
        assert not m._spends(cmd, args)


class TestRequestPaid:
    def _one(self, monkeypatch, created, transfers):
        session()   # the wallet folder has to exist before a request is saved in it
        m._save_requests(WN, [{"id": "r1", "address": "zs1fresh", "zats": 25_000_000, "zec": 0.25,
                               "memo": "", "uri": "", "created": created, "paid": False, "txid": ""}])
        stub(monkeypatch, {"value_transfers": transfers})
        return run(m.request_list(session()))["requests"][0]

    def test_old_money_of_the_same_amount_does_not_pay_a_new_request(self, monkeypatch):
        now = time.time()
        old = [{"kind": "received", "value": 25_000_000, "txid": "a" * 64, "datetime": now - 30 * 86400}]
        assert self._one(monkeypatch, now, old)["paid"] is False

    def test_a_transfer_after_the_request_pays_it(self, monkeypatch):
        now = time.time()
        new = [{"kind": "received", "value": 25_000_000, "txid": "b" * 64, "datetime": now + 120}]
        r = self._one(monkeypatch, now, new)
        assert r["paid"] is True and r["txid"] == "b" * 64

    def test_the_request_address_pays_it_whatever_the_time(self, monkeypatch):
        now = time.time()
        hit = [{"kind": "received", "value": 25_000_000, "txid": "c" * 64, "datetime": now - 86400,
                "recipient_address": "zs1fresh"}]
        assert self._one(monkeypatch, now, hit)["paid"] is True

    def test_one_transfer_pays_one_request(self, monkeypatch):
        now = time.time()
        session()
        base = {"address": "", "zats": 5_000_000, "zec": 0.05, "memo": "", "uri": "", "paid": False, "txid": ""}
        m._save_requests(WN, [dict(base, id="newer", created=now - 10), dict(base, id="older", created=now - 100)])
        stub(monkeypatch, {"value_transfers": [
            {"kind": "received", "value": 5_000_000, "txid": "d" * 64, "datetime": now}]})
        got = {r["id"]: r["paid"] for r in run(m.request_list(session()))["requests"]}
        assert got == {"older": True, "newer": False}


class TestFailedReads:
    def test_transactions_say_when_the_read_failed(self, monkeypatch):
        m.wallet_cache.pop(WN, None)
        stub(monkeypatch, {"value_transfers": HTTPException(504, detail="Timeout")})
        assert run(m.get_transactions(session())) == {"transactions": [], "unread": True}

    def test_messages_say_when_the_read_failed(self, monkeypatch):
        stub(monkeypatch, {"value_transfers": HTTPException(504, detail="Timeout")})
        assert run(m.get_messages(session()))["unread"] is True

    def test_migration_status_does_not_call_a_failed_read_done(self, monkeypatch):
        stub(monkeypatch, {"balance": HTTPException(504, detail="Timeout")})
        out = run(m.migration_status(session()))
        assert out["needed"] is False and "error" in out


class TestMessages:
    def test_vault_and_sync_notes_are_not_conversation(self, monkeypatch):
        stub(monkeypatch, {"value_transfers": [
            {"kind": "received", "value": 10_000, "txid": "1" * 64, "memos": ["hello\nReply-to: zs1maraquillmaraquillmaraquill"], "status": "confirmed"},
            {"kind": "received", "value": 2_000_000, "txid": "2" * 64, "memos": ["ZAIM vault returned: Rooftop Gift"]},
            {"kind": "received", "value": 2_000_000, "txid": "3" * 64, "memos": ["ZAIM vault: You found it"]},
            {"kind": "sent", "value": 5_000_000, "txid": "4" * 64, "memos": ["zaim-vault:abc123"]},
            {"kind": "memo-to-self", "value": 10_000, "txid": "5" * 64, "memos": ["zaim-sync:v1:1/1:1:abc"]},
        ]})
        got = run(m.get_messages(session()))["messages"]
        assert [x["memo"] for x in got] == ["hello"]
        assert got[0]["from"] == "zs1maraquillmaraquillmaraquill" and got[0]["status"] == "confirmed"


class TestSellSwap:
    def _swap(self):
        m.swaps["s1"] = {"id": "s1", "user_id": WN, "direction": "sell", "status": "READY_TO_SEND",
                         "amount_units": "10000000", "deposit_address": "t1deposit", "quote": {}}
        return m.SwapExecuteReq(swap_id="s1")

    def test_an_unsure_send_cannot_be_sent_again(self, monkeypatch):
        monkeypatch.setattr(m, "save_swaps", lambda: None)
        stub(monkeypatch, {"quicksend": HTTPException(502, detail=m.OUTCOME_UNKNOWN)})
        with pytest.raises(HTTPException) as e:
            run(m.swap_execute(self._swap(), session()))
        assert e.value.status_code == 502
        assert m.swaps["s1"]["status"] == "DEPOSIT_SENT" and m.swaps["s1"]["unsure"] is True
        with pytest.raises(HTTPException) as again:
            run(m.swap_execute(m.SwapExecuteReq(swap_id="s1"), session()))
        assert again.value.status_code == 409

    def test_a_send_that_plainly_failed_can_be_tried_again(self, monkeypatch):
        monkeypatch.setattr(m, "save_swaps", lambda: None)
        stub(monkeypatch, {"quicksend": HTTPException(400, detail="Not enough ZEC for this amount plus the network fee")})
        with pytest.raises(HTTPException):
            run(m.swap_execute(self._swap(), session()))
        assert m.swaps["s1"]["status"] == "READY_TO_SEND"


class TestSellSwapOrder:
    """The swap leaves READY_TO_SEND before the ZEC does (review, 2026-12-25)."""

    def _swap(self):
        m.swaps["s2"] = {"id": "s2", "user_id": WN, "direction": "sell", "status": "READY_TO_SEND",
                         "amount_units": "10000000", "deposit_address": "t1deposit", "quote": {}}
        return m.SwapExecuteReq(swap_id="s2")

    def test_a_save_that_fails_after_the_send_keeps_the_send_on_record(self, monkeypatch):
        monkeypatch.setattr(m, "save_swaps", lambda: None)
        stub(monkeypatch, {"quicksend": {"txids": ["e" * 64]}, "save": HTTPException(503, detail="The wallet engine restarted. Try again")})
        monkeypatch.setattr(m, "_extract_txid", lambda r: "e" * 64)

        async def no_submit(*a, **k):
            return {}
        monkeypatch.setattr(m, "aintents", no_submit)
        out = run(m.swap_execute(self._swap(), session()))
        assert out["swap"]["status"] == "DEPOSIT_SENT" and out["swap"]["txid"] == "e" * 64
        assert out["swap"]["unsure"] is False
        with pytest.raises(HTTPException) as again:
            run(m.swap_execute(m.SwapExecuteReq(swap_id="s2"), session()))
        assert again.value.status_code == 409

    def test_the_state_is_written_before_the_send_starts(self, monkeypatch):
        seen = {}
        monkeypatch.setattr(m, "save_swaps", lambda: None)

        async def fake(wn, cmd, args=None):
            if cmd == "quicksend":
                seen["status"] = m.swaps["s2"]["status"]   # what a second press would meet
                raise HTTPException(504, detail="Timeout")
            return {"raw": "ok"}
        monkeypatch.setattr(m, "azec", fake)
        with pytest.raises(HTTPException):
            run(m.swap_execute(self._swap(), session()))
        assert seen["status"] == "DEPOSIT_SENT"

    def test_no_txid_puts_it_back_so_a_funded_retry_works(self, monkeypatch):
        monkeypatch.setattr(m, "save_swaps", lambda: None)
        stub(monkeypatch, {"quicksend": {"raw": "Insufficient funds"}})
        with pytest.raises(HTTPException) as e:
            run(m.swap_execute(self._swap(), session()))
        assert e.value.status_code == 400 and m.swaps["s2"]["status"] == "READY_TO_SEND"


class TestRequestPartPayment:
    def test_less_than_asked_at_the_request_address_leaves_it_open(self, monkeypatch):
        session()
        now = time.time()
        m._save_requests(WN, [{"id": "r9", "address": "zs1fresh", "zats": 25_000_000, "zec": 0.25,
                               "memo": "", "uri": "", "created": now, "paid": False, "txid": ""}])
        stub(monkeypatch, {"value_transfers": [
            {"kind": "received", "value": 1_000_000, "txid": "9" * 64, "datetime": now + 60, "recipient_address": "zs1fresh"}]})
        assert run(m.request_list(session()))["requests"][0]["paid"] is False


class TestRequestTwoInOneTransaction:
    def test_one_transaction_paying_two_request_addresses_settles_both(self, monkeypatch):
        session()
        now = time.time()
        base = {"zats": 5_000_000, "zec": 0.05, "memo": "", "uri": "", "paid": False, "txid": "", "created": now - 60}
        m._save_requests(WN, [dict(base, id="a", address="zs1first"), dict(base, id="b", address="zs1second")])
        stub(monkeypatch, {"value_transfers": [
            {"kind": "received", "value": 5_000_000, "txid": "7" * 64, "datetime": now, "recipient_address": "zs1first"},
            {"kind": "received", "value": 5_000_000, "txid": "7" * 64, "datetime": now, "recipient_address": "zs1second"}]})
        got = {r["id"]: r["paid"] for r in run(m.request_list(session()))["requests"]}
        assert got == {"a": True, "b": True}


class TestSellSwapNoTxid:
    def test_no_txid_and_no_known_reason_stays_sent_and_unsure(self, monkeypatch):
        monkeypatch.setattr(m, "save_swaps", lambda: None)
        m.swaps["s3"] = {"id": "s3", "user_id": WN, "direction": "sell", "status": "READY_TO_SEND",
                         "amount_units": "10000000", "deposit_address": "t1deposit", "quote": {}}
        stub(monkeypatch, {"quicksend": {"raw": "ok"}})   # success shaped, but no txid in it
        with pytest.raises(HTTPException) as e:
            run(m.swap_execute(m.SwapExecuteReq(swap_id="s3"), session()))
        assert e.value.status_code == 502
        assert m.swaps["s3"]["status"] == "DEPOSIT_SENT" and m.swaps["s3"]["unsure"] is True


class TestSellSwapStaysUnsure:
    def test_a_failure_with_no_named_reason_does_not_reopen_the_send(self, monkeypatch):
        monkeypatch.setattr(m, "save_swaps", lambda: None)
        m.swaps["s4"] = {"id": "s4", "user_id": WN, "direction": "sell", "status": "READY_TO_SEND",
                         "amount_units": "10000000", "deposit_address": "t1deposit", "quote": {}}
        stub(monkeypatch, {"quicksend": HTTPException(500, detail="CLI error: something the engine said")})
        with pytest.raises(HTTPException):
            run(m.swap_execute(m.SwapExecuteReq(swap_id="s4"), session()))
        assert m.swaps["s4"]["status"] == "DEPOSIT_SENT" and m.swaps["s4"]["unsure"] is True

    def test_still_catching_up_reopens_it(self, monkeypatch):
        monkeypatch.setattr(m, "save_swaps", lambda: None)
        m.swaps["s5"] = {"id": "s5", "user_id": WN, "direction": "sell", "status": "READY_TO_SEND",
                         "amount_units": "10000000", "deposit_address": "t1deposit", "quote": {}}
        stub(monkeypatch, {"quicksend": HTTPException(409, detail="Your wallet is still catching up with the network. Try again in a few minutes")})
        with pytest.raises(HTTPException):
            run(m.swap_execute(m.SwapExecuteReq(swap_id="s5"), session()))
        assert m.swaps["s5"]["status"] == "READY_TO_SEND"


class TestRequestAmountMatchNeedsProof:
    def _open(self, now):
        session()
        m._save_requests(WN, [{"id": "q1", "address": "zs1fresh", "zats": 7_000_000, "zec": 0.07,
                               "memo": "", "uri": "", "created": now, "paid": False, "txid": ""}])

    def test_no_time_on_the_transfer_is_not_a_match(self, monkeypatch):
        now = time.time(); self._open(now)
        stub(monkeypatch, {"value_transfers": [{"kind": "received", "value": 7_000_000, "txid": "8" * 64}]})
        assert run(m.request_list(session()))["requests"][0]["paid"] is False

    def test_no_transaction_id_is_not_a_match(self, monkeypatch):
        now = time.time(); self._open(now)
        stub(monkeypatch, {"value_transfers": [{"kind": "received", "value": 7_000_000, "datetime": now + 30}]})
        assert run(m.request_list(session()))["requests"][0]["paid"] is False


@pytest.fixture
def clean_signin_hits():
    m.signin_hits.clear()
    yield
    m.signin_hits.clear()


def test_a_made_up_forwarded_header_does_not_skip_the_sign_in_limit(clean_signin_hits):
    """nginx appends the real address to whatever X-Forwarded-For a visitor
    sends, so its first entry is the visitor's choice. The limit counts by
    X-Real-IP, which nginx sets itself. Headers as a request has them, so the
    lookup ignores case the way it does live."""
    from types import SimpleNamespace
    from starlette.datastructures import Headers

    def request(forwarded):
        return SimpleNamespace(client=None, headers=Headers(
            {"x-real-ip": "198.51.100.7", "x-forwarded-for": f"{forwarded}, 198.51.100.7"}))
    for attempt in range(m.SIGNIN_MAX_PER_IP):
        m.throttle_signin(request(f"203.0.113.{attempt}"))
    with pytest.raises(HTTPException) as refused:
        m.throttle_signin(request("203.0.113.250"))
    assert refused.value.status_code == 429
