"""GeoVault faults found in the review of 2026-12-25, pinned here.

Each one could move or strand escrow money: a claim from "not a number" that
passed the distance check, dust with a copied memo arming a vault, a failed
scan giving up on a funded vault, a payout in flight lost to a restart, and a
vault gated to an address its owner had before NU8 that would never open."""
import asyncio
import json
import os
import time

import pytest
from fastapi import HTTPException

# conftest.py points WALLET_DIR at a fresh folder before this import, and the
# fixture below moves each test into its own.
os.environ.setdefault("ZCASH_CHAIN", "mainnet")

import api.main as m  # noqa: E402

ME = "zw_0a0a0a0a0a0a0a0a"
OTHER = "zw_0b0b0b0b0b0b0b0b"
ZS = "zs1" + "s" * 75
UA = "u1" + "u" * 170
O1 = "u1" + "o" * 104
ESC = "u1" + "e" * 104
TX = "ab" * 32
TX2 = "cd" * 32
NAN, INF = float("nan"), float("inf")


def run(coro):
    return asyncio.run(coro)


@pytest.fixture(autouse=True)
def fresh(monkeypatch, tmp_path):
    monkeypatch.setattr(m, "WDIR", str(tmp_path))
    monkeypatch.setattr(m, "GEO_FILE", str(tmp_path / "_geovaults.json"))
    monkeypatch.setattr(m, "VAULT_KEY_FILE", str(tmp_path / "_vault_key"))
    monkeypatch.setattr(m, "vaults", {})
    monkeypatch.setattr(m, "geo_hits", {})
    monkeypatch.setattr(m, "addr_locks", {})
    monkeypatch.setattr(m, "geo_lock", asyncio.Lock())
    monkeypatch.setattr(m, "reconcile_lock", asyncio.Lock())
    monkeypatch.setitem(m.escrow_addr, "ua", ESC)
    monkeypatch.setitem(m.escrow_addr, "z", ESC)

    async def up():
        return True
    monkeypatch.setattr(m, "ensure_escrow", up)
    yield


def me(meta=None):
    os.makedirs(os.path.join(m.WDIR, ME), exist_ok=True)
    path = m._meta_path(ME)
    if meta is None:
        if os.path.exists(path):
            os.remove(path)
    else:
        with open(path, "w") as f:
            json.dump(meta, f)
    return {"wallet_name": ME, "z_address": O1, "ua_address": UA}


def vault(vid="v1", **kw):
    now = time.time()
    v = {"id": vid, "creator_wn": OTHER, "creator_address": O1, "creator_ua": UA, "label": "Tokyo Drop",
         "lat": 35.0, "lng": 139.0, "radius": 50, "zats": 50_000_000, "funded_zats": 50_030_000,
         "message_enc": "", "target_address": "", "opens_at": now - 60, "closes_at": now + 3600,
         "status": "armed", "fund_txid": "", "created": now - 600, "claimed_wn": "", "claimed_address": "",
         "claim_txid": "", "claimed_at": 0, "attempts": []}
    v.update(kw)
    m.vaults[vid] = v
    return v


def stub(monkeypatch, answers):
    calls = []

    async def fake(wn, cmd, args=None):
        calls.append((wn, cmd) + tuple(args or []))
        a = answers.get(cmd, {"raw": "ok"})
        if isinstance(a, Exception):
            raise a
        return a
    monkeypatch.setattr(m, "azec", fake)
    return calls


def got(txid=TX, kind="received", status="confirmed", value=50_030_000, memo="zaim-vault:v1"):
    return {"txid": txid, "kind": kind, "status": status, "value": value, "memos": [memo]}


def claim(lat=35.0, lng=139.0, acc=0.0, vid="v1", s=None):
    return run(m.geovault_claim(vid, m.VaultClaimReq(lat=lat, lng=lng, accuracy=acc), s or me()))


def create(**kw):
    now = time.time()
    req = dict(label="Drop", lat=35.0, lng=139.0, radius=50, zec=0.5, message="",
               opens_at=now, closes_at=now + 3600, target_address="")
    req.update(kw)
    return run(m.geovault_create(m.VaultCreateReq(**req), me()))


class TestNotANumber:
    @pytest.mark.parametrize("lat,lng,acc", [(NAN, 139.0, 0), (35.0, NAN, 0), (INF, 139.0, 0),
                                             (35.0, 139.0, NAN), (35.0, 139.0, INF), (35.0, 139.0, -1)])
    def test_a_claim_from_nowhere_is_refused_before_the_distance_check(self, monkeypatch, lat, lng, acc):
        vault()
        calls = stub(monkeypatch, {})
        with pytest.raises(HTTPException) as e:
            claim(lat, lng, acc)
        assert e.value.status_code == 400
        assert m.vaults["v1"]["status"] == "armed" and calls == []

    @pytest.mark.parametrize("field", ["lat", "lng", "zec", "opens_at", "closes_at"])
    def test_a_vault_cannot_be_made_with_one(self, monkeypatch, field):
        stub(monkeypatch, {})
        with pytest.raises(HTTPException) as e:
            create(**{field: NAN})
        assert e.value.status_code == 400 and m.vaults == {}

    def test_nor_with_an_endless_window(self, monkeypatch):
        stub(monkeypatch, {})
        with pytest.raises(HTTPException):
            create(closes_at=INF)
        assert m.vaults == {}

    def test_nearby_refuses_it_too(self):
        with pytest.raises(HTTPException) as e:
            run(m.geovault_nearby(NAN, 139.0, 5, me()))
        assert e.value.status_code == 400


class TestFundingMatch:
    def test_the_vaults_own_confirmed_transfer_arms_it(self):
        assert m._funding_landed([got()], vault(status="funding"), set()) == TX

    @pytest.mark.parametrize("t", [
        got(status="mempool"),                       # not confirmed yet
        got(kind="sent"),                            # escrow paying out, not in
        got(memo="hello zaim-vault:v1"),             # the tag inside other text
        got(memo="zaim-vault:v12"),                  # another vault's tag
        got(value=50_029_999),                       # short of the funded amount
    ])
    def test_nothing_else_does(self, t):
        assert m._funding_landed([t], vault(status="funding"), set()) == ""

    def test_a_recorded_funding_txid_must_match(self):
        v = vault(status="funding", fund_txid=TX2)
        assert m._funding_landed([got(txid=TX)], v, set()) == ""
        assert m._funding_landed([got(txid=TX2)], v, set()) == TX2

    def test_a_transfer_already_counted_for_another_vault_does_not(self):
        assert m._funding_landed([got()], vault(status="funding"), {TX}) == ""


class TestTheSweep:
    def test_a_failed_scan_never_gives_up_on_a_vault(self, monkeypatch):
        vault(status="funding", created=time.time() - 3 * 3600)
        stub(monkeypatch, {"value_transfers": RuntimeError("engine down")})
        run(m.reconcile_vaults())
        assert m.vaults["v1"]["status"] == "funding"

    def test_a_good_scan_without_the_transfer_does_after_the_grace(self, monkeypatch):
        vault(status="funding", created=time.time() - 3 * 3600)
        stub(monkeypatch, {"value_transfers": []})
        run(m.reconcile_vaults())
        assert m.vaults["v1"]["status"] == "unfunded"

    def test_funding_that_lands_late_still_arms_it(self, monkeypatch):
        vault(status="unfunded", created=time.time() - 2 * 86400)
        stub(monkeypatch, {"value_transfers": [got()]})
        run(m.reconcile_vaults())
        v = m.vaults["v1"]
        assert v["status"] == "armed" and v["funded_by"] == TX

    def test_but_not_after_a_week(self, monkeypatch):
        vault(status="unfunded", created=time.time() - 8 * 86400)
        stub(monkeypatch, {"value_transfers": [got()]})
        run(m.reconcile_vaults())
        assert m.vaults["v1"]["status"] == "unfunded"

    def test_one_transfer_arms_one_vault(self, monkeypatch):
        vault("v1", status="funding")
        vault("v2", status="funding")
        both = {"txid": TX, "kind": "received", "status": "confirmed", "value": 100_060_000,
                "memos": ["zaim-vault:v1", "zaim-vault:v2"]}
        stub(monkeypatch, {"value_transfers": [both]})
        run(m.reconcile_vaults())
        assert sorted(v["status"] for v in m.vaults.values()) == ["armed", "funding"]

    def test_only_one_sweep_runs_at_a_time(self, monkeypatch):
        vault(status="funding")
        calls = stub(monkeypatch, {"value_transfers": [got()]})

        async def two_at_once():
            async with m.reconcile_lock:
                await m.reconcile_vaults()
        run(two_at_once())
        assert calls == [] and m.vaults["v1"]["status"] == "funding"

    def test_a_vault_that_changed_during_the_scan_is_left_alone(self, monkeypatch):
        v = vault(status="funding")

        async def fake(wn, cmd, args=None):
            if cmd == "value_transfers":
                v["status"] = "review"   # something else moved it meanwhile
                return [got()]
            return {"raw": "ok"}
        monkeypatch.setattr(m, "azec", fake)
        run(m.reconcile_vaults())
        assert v["status"] == "review" and "funded_by" not in v


class TestReview:
    def test_a_payout_in_flight_at_a_restart_waits_in_review(self, monkeypatch):
        with open(m.GEO_FILE, "w") as f:
            json.dump({"a": {"id": "a", "status": "claiming"}, "b": {"id": "b", "status": "refunding"},
                       "c": {"id": "c", "status": "armed"}}, f)
        m.load_vaults()
        assert (m.vaults["a"]["status"], m.vaults["a"]["review_of"]) == ("review", "claim")
        assert (m.vaults["b"]["status"], m.vaults["b"]["review_of"]) == ("review", "refund")
        assert m.vaults["c"]["status"] == "armed"

    def test_payout_and_refund_memos_end_naming_the_vault(self):
        memo = m._vault_memo("ZAIM vault: x\n\n" + "🙂" * 200, "v1")
        assert len(memo.encode()) <= 512
        assert memo.split("\n")[-1] == "#v1"

    def test_the_escrows_own_send_settles_a_claim(self, monkeypatch):
        vault(status="review", review_of="claim", claimed_wn=ME)
        sent = got(txid=TX2, kind="sent", value=50_000_000, memo="ZAIM vault: Tokyo Drop\n#v1")
        stub(monkeypatch, {"value_transfers": [sent]})
        run(m.reconcile_vaults())
        v = m.vaults["v1"]
        assert (v["status"], v["claim_txid"]) == ("claimed", TX2) and "review_of" not in v

    def test_and_a_refund(self, monkeypatch):
        vault(status="review", review_of="refund", refund_final="cancelled")
        sent = got(txid=TX2, kind="sent", value=50_000_000, memo="ZAIM vault returned: Tokyo Drop\n#v1")
        stub(monkeypatch, {"value_transfers": [sent]})
        run(m.reconcile_vaults())
        assert (m.vaults["v1"]["status"], m.vaults["v1"]["refund_txid"]) == ("cancelled", TX2)

    def test_a_marker_quoted_inside_a_message_proves_nothing(self, monkeypatch):
        vault(status="review", review_of="claim")
        sent = got(txid=TX2, kind="sent", value=50_000_000, memo="ZAIM vault: other\n\nsee #v1 too\n#v9")
        stub(monkeypatch, {"value_transfers": [sent]})
        run(m.reconcile_vaults())
        assert m.vaults["v1"]["status"] == "review"

    def test_without_proof_it_stays_for_a_person(self, monkeypatch):
        vault(status="review", review_of="claim")
        stub(monkeypatch, {"value_transfers": [got(txid=TX2, kind="sent", status="mempool", value=50_000_000,
                                                   memo="ZAIM vault: Tokyo Drop\n#v1")]})
        run(m.reconcile_vaults())
        assert m.vaults["v1"]["status"] == "review"

    def test_a_person_can_settle_it_either_way(self, monkeypatch):
        vault("p", status="review", review_of="claim", claimed_wn=ME, claimed_address=UA)
        vault("n", status="review", review_of="claim", claimed_wn=ME, claimed_address=UA, marked=True)
        stub(monkeypatch, {"value_transfers": []})
        run(m.admin_resolve_vault("p", m.VaultResolveReq(paid=True, txid=TX), True))
        run(m.admin_resolve_vault("n", m.VaultResolveReq(paid=False), True))
        assert (m.vaults["p"]["status"], m.vaults["p"]["claim_txid"]) == ("claimed", TX)
        assert (m.vaults["n"]["status"], m.vaults["n"]["claimed_wn"]) == ("armed", "")

    def test_a_vault_not_in_review_is_not_touched(self):
        vault(status="armed")
        with pytest.raises(HTTPException) as e:
            run(m.admin_resolve_vault("v1", m.VaultResolveReq(paid=True), True))
        assert e.value.status_code == 409

    def test_a_claim_on_a_vault_in_review_says_so(self, monkeypatch):
        vault(status="review", review_of="claim")
        stub(monkeypatch, {})
        with pytest.raises(HTTPException) as e:
            claim()
        assert e.value.status_code == 409 and "being checked" in e.value.detail


class TestGates:
    def test_a_vault_gated_to_my_address_from_before_nu8_still_opens_for_me(self, monkeypatch):
        vault(target_address=ZS)
        stub(monkeypatch, {})
        s = me({"z_address": O1, "ua_address": UA, "sapling_address": ZS})
        with pytest.raises(HTTPException) as e:
            claim(lat=36.0, s=s)   # far away on purpose: past the gate, stopped by distance
        assert "away" in e.value.detail

    def test_one_gated_to_someone_else_does_not(self, monkeypatch):
        vault(target_address="u1" + "x" * 104)
        stub(monkeypatch, {})
        with pytest.raises(HTTPException) as e:
            claim(s=me({"z_address": O1, "sapling_address": ZS}))
        assert "different wallet" in e.value.detail

    def test_mine_lists_a_vault_gated_to_my_old_address(self):
        vault(target_address=ZS)
        out = run(m.geovault_mine(me({"sapling_address": ZS})))
        assert [v["id"] for v in out["vaults"]] == ["v1"]

    def test_replacing_a_sapling_address_keeps_it_on_file(self, monkeypatch):
        me({"z_address": ZS, "t_address": "t1x", "ua_address": UA})

        async def fake(wn, cmd, args=None):
            return [{"encoded_address": O1}]
        monkeypatch.setattr(m, "azec", fake)
        run(m._read_addresses(ME))
        with open(m._meta_path(ME)) as f:
            saved = json.load(f)
        assert saved["z_address"] == O1 and saved["sapling_address"] == ZS


class TestMoneyGoesWhereItCan:
    def test_a_refund_to_a_creator_saved_as_sapling_goes_to_their_unified_address(self, monkeypatch):
        v = vault(status="refunding", creator_address=ZS, creator_ua=UA)
        calls = stub(monkeypatch, {"quicksend": {"txids": [TX]}})
        assert run(m._refund_vault(v, "cancelled"))
        sent = json.loads(next(c for c in calls if c[1] == "quicksend")[2])
        assert sent[0]["address"] == UA and sent[0]["memo"].endswith("\n#v1")

    def test_a_long_message_is_cut_to_fit_a_memo(self, monkeypatch):
        # the longest label and message allowed come to more than a memo holds
        vault(label="🙂" * 60, message_enc=m.enc_msg("🙂" * 100))
        calls = stub(monkeypatch, {"quicksend": {"txids": [TX]}})
        out = claim()
        memo = json.loads(next(c for c in calls if c[1] == "quicksend")[2])[0]["memo"]
        assert out["txid"] == TX and len(memo.encode()) <= 512 and memo.endswith("\n#v1")

    def test_a_message_too_long_in_bytes_is_refused_at_create(self, monkeypatch):
        stub(monkeypatch, {})
        with pytest.raises(HTTPException) as e:
            create(message="🙂" * 101)   # 101 letters, 404 bytes
        assert e.value.status_code == 400 and m.vaults == {}

    def test_a_funding_send_with_no_txid_and_no_failure_keeps_its_row(self, monkeypatch):
        stub(monkeypatch, {"quicksend": {"raw": "something new the engine printed"}})
        out = create()
        assert list(m.vaults.values())[0]["status"] == "funding"
        assert "arms by itself" in out["message"]

    def test_one_that_clearly_failed_first_leaves_none(self, monkeypatch):
        stub(monkeypatch, {"quicksend": {"raw": "Error: Propose send error. caused by: Invalid address"}})
        with pytest.raises(HTTPException):
            create()
        assert m.vaults == {}


class TestLimits:
    def test_claims_slow_down_after_twenty_in_ten_minutes(self, monkeypatch):
        vault()
        stub(monkeypatch, {})
        for _ in range(20):
            with pytest.raises(HTTPException) as e:
                claim(lat=36.0)
            assert e.value.status_code == 403
        with pytest.raises(HTTPException) as e:
            claim(lat=36.0)
        assert e.value.status_code == 429

    def test_nearby_slows_down_after_sixty_a_minute(self):
        for _ in range(60):
            run(m.geovault_nearby(35.0, 139.0, 5, me()))
        with pytest.raises(HTTPException) as e:
            run(m.geovault_nearby(35.0, 139.0, 5, me()))
        assert e.value.status_code == 429


class TestRefundsThatCannotLoop:
    def test_a_sapling_creator_with_no_unified_address_goes_to_review_not_round_and_round(self, monkeypatch):
        v = vault(status="refunding", creator_address=ZS, creator_ua="")
        calls = stub(monkeypatch, {"quicksend": {"txids": [TX]}})
        assert not run(m._refund_vault(v, "expired"))
        assert (v["status"], v["review_of"]) == ("review", "refund") and "Sapling" in v["review_why"]
        assert not any(c[1] == "quicksend" for c in calls)

    def test_their_open_wallet_file_gives_the_unified_address(self, monkeypatch):
        v = vault(status="refunding", creator_wn=ME, creator_address=ZS, creator_ua="")
        me({"z_address": ZS, "ua_address": UA})
        calls = stub(monkeypatch, {"quicksend": {"txids": [TX]}})
        assert run(m._refund_vault(v, "expired"))
        assert json.loads(next(c for c in calls if c[1] == "quicksend")[2])[0]["address"] == UA

    def test_a_cancel_takes_the_unified_address_from_the_creators_session(self, monkeypatch):
        vault(status="armed", creator_wn=ME, creator_address=ZS, creator_ua="")
        calls = stub(monkeypatch, {"quicksend": {"txids": [TX]}})
        run(m.geovault_cancel("v1", me()))
        assert json.loads(next(c for c in calls if c[1] == "quicksend")[2])[0]["address"] == UA
        assert m.vaults["v1"]["status"] == "cancelled"

    def test_a_save_that_fails_after_the_refund_went_out_does_not_rearm_it(self, monkeypatch):
        v = vault(status="refunding")
        stub(monkeypatch, {"quicksend": {"txids": [TX]}, "save": HTTPException(500, "CLI error")})
        assert run(m._refund_vault(v, "expired"))
        assert (v["status"], v["refund_txid"]) == ("expired", TX)

    def test_nor_after_a_payout(self, monkeypatch):
        vault()
        stub(monkeypatch, {"quicksend": {"txids": [TX]}, "save": HTTPException(500, "CLI error")})
        assert claim()["txid"] == TX
        assert m.vaults["v1"]["status"] == "claimed"

    @pytest.mark.parametrize("closes_in,final", [(3600, "cancelled"), (-60, "expired")])
    def test_a_review_row_from_before_review_of_settles_by_what_it_was(self, closes_in, final):
        v = vault(status="review", claimed_wn="", closes_at=time.time() + closes_in)
        m._settle_review(v, TX)
        assert (v["status"], v["refund_txid"]) == (final, TX)


class TestWaitWords:
    def test_a_slowed_claim_says_how_long_to_wait(self, monkeypatch):
        vault()
        stub(monkeypatch, {})
        for _ in range(20):
            with pytest.raises(HTTPException):
                claim(lat=36.0)
        with pytest.raises(HTTPException) as e:
            claim(lat=36.0)
        assert e.value.detail == "Too many tries. Try again in 10 minutes"


class TestNotPaidChecksFirst:
    @pytest.mark.parametrize("status", ["mempool", "transmitted", "confirmed"])
    def test_a_send_the_escrow_still_shows_keeps_it_from_going_back_on_the_shelf(self, monkeypatch, status):
        vault(status="review", review_of="claim", claimed_wn=ME, marked=True)
        stub(monkeypatch, {"value_transfers": [got(txid=TX2, kind="sent", status=status, value=50_000_000,
                                                   memo="ZAIM vault: Tokyo Drop\n#v1")]})
        with pytest.raises(HTTPException) as e:
            run(m.admin_resolve_vault("v1", m.VaultResolveReq(paid=False), True))
        assert e.value.status_code == 409 and m.vaults["v1"]["status"] == "review"

    def test_a_send_that_failed_does_not(self, monkeypatch):
        vault(status="review", review_of="claim", claimed_wn=ME, marked=True)
        stub(monkeypatch, {"value_transfers": [got(txid=TX2, kind="sent", status="failed", value=50_000_000,
                                                   memo="ZAIM vault: Tokyo Drop\n#v1")]})
        run(m.admin_resolve_vault("v1", m.VaultResolveReq(paid=False), True))
        assert m.vaults["v1"]["status"] == "armed"

    def test_an_escrow_it_cannot_read_changes_nothing(self, monkeypatch):
        vault(status="review", review_of="claim", claimed_wn=ME, marked=True)
        stub(monkeypatch, {"value_transfers": RuntimeError("engine down")})
        with pytest.raises(HTTPException) as e:
            run(m.admin_resolve_vault("v1", m.VaultResolveReq(paid=False), True))
        assert e.value.status_code == 503 and m.vaults["v1"]["status"] == "review"


class TestResolveSafety:
    def test_a_vault_whose_send_came_before_the_marker_needs_force(self, monkeypatch):
        vault(status="review", review_of="claim", claimed_wn=ME, claimed_address=UA)
        calls = stub(monkeypatch, {"value_transfers": []})
        with pytest.raises(HTTPException) as e:
            run(m.admin_resolve_vault("v1", m.VaultResolveReq(paid=False), True))
        assert e.value.status_code == 409 and "force" in e.value.detail
        assert calls == [] and m.vaults["v1"]["status"] == "review"

    def test_force_still_finds_an_old_send_by_its_address_and_amount(self, monkeypatch):
        vault(status="review", review_of="claim", claimed_wn=ME, claimed_address=UA)
        old = dict(got(txid=TX2, kind="sent", status="transmitted", value=50_000_000, memo="ZAIM vault: Tokyo Drop"),
                   recipient_address=UA)
        stub(monkeypatch, {"value_transfers": [old]})
        with pytest.raises(HTTPException) as e:
            run(m.admin_resolve_vault("v1", m.VaultResolveReq(paid=False, force=True), True))
        assert e.value.status_code == 409 and m.vaults["v1"]["status"] == "review"

    def test_force_with_no_such_send_puts_it_back(self, monkeypatch):
        vault(status="review", review_of="claim", claimed_wn=ME, claimed_address=UA)
        other = dict(got(txid=TX2, kind="sent", value=12_345, memo="hi"), recipient_address=UA)
        stub(monkeypatch, {"value_transfers": [other]})
        run(m.admin_resolve_vault("v1", m.VaultResolveReq(paid=False, force=True), True))
        assert (m.vaults["v1"]["status"], m.vaults["v1"]["claimed_wn"]) == ("armed", "")

    def test_a_vault_that_changed_while_the_escrow_was_read_is_left_alone(self, monkeypatch):
        v = vault(status="review", review_of="claim", claimed_wn=ME, marked=True, send_no=1)

        async def fake(wn, cmd, args=None):
            if cmd == "value_transfers":
                v["send_no"] = 2   # meanwhile: put back, opened again, in review again
                return []
            return {"raw": "ok"}
        monkeypatch.setattr(m, "azec", fake)
        with pytest.raises(HTTPException) as e:
            run(m.admin_resolve_vault("v1", m.VaultResolveReq(paid=False), True))
        assert e.value.status_code == 409 and "changed" in e.value.detail
        assert (v["status"], v["send_no"]) == ("review", 2)

    def test_a_vault_not_in_review_is_refused_before_any_scan(self, monkeypatch):
        vault(status="claiming", marked=True)
        calls = stub(monkeypatch, {"value_transfers": []})
        with pytest.raises(HTTPException) as e:
            run(m.admin_resolve_vault("v1", m.VaultResolveReq(paid=False), True))
        assert e.value.status_code == 409 and calls == []

    def test_every_payout_and_refund_gets_the_next_number_and_the_mark(self, monkeypatch):
        vault()
        stub(monkeypatch, {"quicksend": {"txids": [TX]}})
        claim()
        assert (m.vaults["v1"]["send_no"], m.vaults["v1"]["marked"]) == (1, True)
        vault("v2", creator_wn=ME, send_no=4)
        run(m.geovault_cancel("v2", me()))
        assert (m.vaults["v2"]["send_no"], m.vaults["v2"]["marked"]) == (5, True)


class TestMemoFits:
    def test_a_name_and_message_the_payout_memo_would_cut_are_refused(self, monkeypatch):
        calls = stub(monkeypatch, {})
        with pytest.raises(HTTPException) as e:
            create(label="\U0001F642" * 40, message="m" * 400)
        assert e.value.status_code == 400 and "do not fit" in e.value.detail
        assert not m.vaults and not any(c[1] == "quicksend" for c in calls)

    def test_the_longest_that_fits_is_paid_out_whole(self, monkeypatch):
        vault(label="L" * 40, message_enc=m.enc_msg("m" * 400))
        calls = stub(monkeypatch, {"quicksend": {"txids": [TX]}})
        claim()
        memo = json.loads(next(c for c in calls if c[1] == "quicksend")[2])[0]["memo"]
        assert memo == "ZAIM vault: " + "L" * 40 + "\n\n" + "m" * 400 + "\n#v1"

    def test_a_memo_of_exactly_512_bytes_goes_out_whole(self, monkeypatch):
        # 80 bytes of name in 60 letters: 12 + 80 + 2 + 400 + 18 = 512
        calls = stub(monkeypatch, {"quicksend": {"txids": [TX]}})
        vid = create(label="é" * 20 + "L" * 40, message="m" * 400)["vault"]["id"]
        m.vaults[vid]["status"] = "armed"
        run(m.geovault_claim(vid, m.VaultClaimReq(lat=35.0, lng=139.0, accuracy=0),
                             {"wallet_name": OTHER, "z_address": O1, "ua_address": UA}))
        memo = json.loads([c for c in calls if c[1] == "quicksend"][-1][2])[0]["memo"]
        assert len(memo.encode()) == 512 and memo.endswith("m" * 400 + "\n#" + vid)

    def test_one_byte_more_is_refused(self, monkeypatch):
        stub(monkeypatch, {})
        with pytest.raises(HTTPException) as e:
            create(label="é" * 21 + "L" * 39, message="m" * 400)
        assert e.value.status_code == 400 and "do not fit" in e.value.detail
