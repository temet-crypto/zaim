// Moving funds from Orchard to Ironwood (NU6.3, ZIP 318).
//
// Modeled on Zodl's flow, because it is the one most Zcash users will have
// seen: two choices, a plan reviewed before anything moves, progress as
// "transfer N of M", and the address stays the same.
//
// What this screen must say plainly:
//   1. The private path is slow on purpose. Fixed-size transfers spread over
//      time are what make them look like everyone else's.
//   2. It only advances while the wallet is open. Keeping this screen open is
//      the equivalent of Zodl's "keep the app open".
//   3. Anything too small to move stays behind, and we show how much.

import { useCallback, useEffect, useState } from "react";
import { T, F } from "./styles/maxpain.js";
import { apiGet, apiPost } from "./api.js";
import { Head, Err } from "./ui.jsx";
import { takeSeed, canSpend, holdSeed } from "./ai/spendkey.js";

// Four decimals for the big numbers; small ones (fees, what stays behind)
// keep every digit so they never read as a false 0.0000.
const zec = (zats) => {
  const v = (zats || 0) / 1e8;
  return v !== 0 && Math.abs(v) < 0.001 ? v.toFixed(8).replace(/0+$/, "") : v.toFixed(4);
};

function when(unix) {
  if (!unix) return "";
  const d = new Date(unix * 1000);
  const mins = Math.round((d - Date.now()) / 60000);
  if (mins <= 1) return "any moment";
  if (mins < 90) return `in about ${mins} minutes`;
  return d.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
}

function Row({ k, v, color }) {
  return (
    <div className="mp-kv">
      <span className="mp-kv-key">{k}</span>
      <span className="mp-kv-val mono" style={{ color: color || T.black }}>{v}</span>
    </div>
  );
}

function Choice({ title, tag, body, onClick, primary, disabled }) {
  return (
    <button onClick={onClick} disabled={disabled} style={{
      display: "block", width: "100%", textAlign: "left", cursor: disabled ? "wait" : "pointer",
      background: primary ? T.teal : T.white, color: T.black,
      border: "none", borderBottom: `2px solid ${T.black}`, padding: "16px",
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 24, textTransform: "uppercase" }}>{title}</span>
        {tag && <span className="mp-lbl-sm">{tag}</span>}
      </div>
      <div style={{ fontFamily: F.body, fontSize: 15, lineHeight: 1.45, marginTop: 6 }}>{body}</div>
    </button>
  );
}

export default function Ironwood({ onBack }) {
  const [status, setStatus] = useState(null);
  const [plan, setPlan] = useState(null);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [pollErr, setPollErr] = useState("");   // from the 60s poll; clears when a poll works
  const [seedIn, setSeedIn] = useState("");

  const refresh = useCallback(async () => {
    try { setStatus(await apiGet("/migration/status")); setPollErr(""); } catch (e) { setPollErr(e.message); }
  }, []);

  // Polling does double duty: fresh progress, and the activity that keeps the
  // wallet open so the next window's transfers can be signed.
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 60_000);
    return () => clearInterval(id);
  }, [refresh]);

  const needsSeed = status?.view_only && !status?.unlocked && !canSpend();
  // The seed is held for later sends only after the server has accepted it:
  // holding a mistyped one would hide the box and reuse the typo everywhere.
  const seed = () => {
    if (!status?.view_only || status?.unlocked) return "";
    return takeSeed() || seedIn.trim();
  };

  const review = async (mode) => {
    if (needsSeed && !seedIn.trim()) { setErr("Enter your seed first"); return; }
    setBusy(true); setErr(""); setPlan(null);
    try {
      const typed = !takeSeed() && seedIn.trim();
      setPlan(await apiPost("/migration/plan", { mode, seed_phrase: seed() }));
      if (typed) { holdSeed(seedIn.trim()); setSeedIn(""); }
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const confirm = async () => {
    setBusy(true); setErr("");
    try {
      const r = await apiPost("/migration/start", { mode: plan.mode, plan_hash: plan.plan_hash || "", seed_phrase: seed() });
      if (r.mode === "immediate") setDone(r);
      setPlan(null);
      await refresh();
    } catch (e) {
      // A changed wallet invalidates the hash; plan again rather than guess.
      setErr(e.message);
      setPlan(null);
    }
    setBusy(false);
  };

  const cancel = async () => {
    setBusy(true); setErr("");
    try { await apiPost("/migration/cancel", {}); await refresh(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const head = <Head title="Ironwood" onBack={onBack} />;

  const shown = err || pollErr;
  const errBand = shown && <div className="mp-band" style={{ background: T.redTint }}><Err msg={shown} /></div>;

  if (!status) return (
    <div className="mp-scroll">{head}{errBand}
      {!shown && <div className="mp-band" aria-busy="true" aria-label="Checking your wallet"><div style={{ height: 44, width: "50%", background: T.faint }} /><div style={{ height: 12, width: "30%", background: T.faint, marginTop: 12 }} /></div>}
      {shown && <div style={{ padding: 16 }}><button className="mp-btn ghost" onClick={refresh}>TRY AGAIN</button></div>}
    </div>
  );

  // Immediate path finished.
  if (done) return (
    <div className="mp-scroll">{head}
      <div className="mp-band" style={{ background: T.teal }}>
        <div className="mp-lbl" style={{ marginBottom: 8 }}>On its way to Ironwood</div>
        <div className="mp-big" style={{ fontSize: 44 }}>{zec(done.migrated_zats)}</div>
        <div className="mp-lbl-sm" style={{ marginTop: 8 }}>ZEC. Network fee {zec(done.fee_zats)}</div>
      </div>
      {done.txids.map((t) => <div key={t} className="mp-band mp-band-w"><div className="mp-lbl-sm" style={{ color: T.blue, marginBottom: 4 }}>Transaction</div><div className="mp-mono" style={{ fontSize: 11 }}>{t}</div></div>)}
      <div style={{ padding: 16 }}><button className="mp-btn" onClick={onBack}>DONE</button></div>
    </div>
  );

  // Private path in progress.
  if (status.active && status.mode === "private") {
    const total = status.parts_total || 0;
    const sent = status.parts_confirmed || 0;
    const pct = status.value_total ? Math.round(100 * (status.value_migrated || 0) / status.value_total) : 0;
    const splitting = String(status.phase || "").startsWith("note splitting") || status.phase === "planned";
    // The server could not read the progress: say that, never "0 of 0 done".
    const blind = !!status.error || (!splitting && !total);
    return (
      <div className="mp-scroll">{head}{errBand}
        <div className="mp-band" style={{ paddingTop: 20, paddingBottom: 18 }}>
          {blind ? (
            <>
              <div className="mp-mid">MOVING, BUT WE CANNOT SEE HOW FAR</div>
              <div style={{ marginTop: 10 }}><Err msg={status.error || "Could not read the progress. Try again in a minute"} /></div>
            </>
          ) : (
            <>
              <div className="mp-lbl" style={{ marginBottom: 10 }}>{splitting ? "Getting ready" : "Moving privately"}</div>
              <div className="mp-big" style={{ fontSize: 44 }}>{splitting ? "STEP 1 OF 2" : `${sent} OF ${total}`}</div>
              {!splitting && (
                <div style={{ display: "flex", gap: 4, marginTop: 14 }} role="progressbar" aria-valuenow={sent} aria-valuemin={0} aria-valuemax={total} aria-label="Transfers done">
                  {Array.from({ length: Math.min(total, 24) }).map((_, i) => (
                    <div key={i} style={{ flex: 1, height: 14, border: `2px solid ${T.black}`, background: i < Math.round(sent * Math.min(total, 24) / total) ? T.teal : "transparent" }} />
                  ))}
                </div>
              )}
              {!splitting && <div className="mp-lbl-sm" style={{ marginTop: 8 }}>{zec(status.value_migrated)} of {zec(status.value_total)} ZEC moved, {pct}%</div>}
            </>
          )}
        </div>
        {status.next_window_unix && <Row k="Next transfer" v={when(status.next_window_unix)} color={T.blue} />}
        {status.finish_by_unix && <Row k="Done" v={when(status.finish_by_unix)} />}
        <div className="mp-band" style={{ background: T.blueTint }}>
          <div className="mp-note">Keep this screen open. Each transfer is signed when its time comes</div>
        </div>
        <div style={{ padding: 16 }}><button className="mp-btn ghost" disabled={busy} onClick={cancel}>STOP</button></div>
      </div>
    );
  }

  // The balance could not be read. Zero here would say "already moved".
  if (status.error && !status.needed) return (
    <div className="mp-scroll">{head}
      <div className="mp-band" style={{ background: T.redTint }}><Err msg={status.error} /></div>
      <div style={{ padding: 16 }}><button className="mp-btn ghost" onClick={refresh}>TRY AGAIN</button></div>
    </div>
  );

  // Nothing to move.
  if (!status.needed) return (
    <div className="mp-scroll">{head}{errBand}
      <div className="mp-band" style={{ background: T.teal }}>
        <div className="mp-big" style={{ fontSize: 44 }}>ALL MOVED</div>
        <div className="mp-quip" style={{ marginTop: 10 }}>
          {status.orchard_zats > 0
            ? `${zec(status.orchard_zats)} ZEC stays in the old pool. It is too small to be worth a fee, and you can still spend it.`
            : "New money lands in Ironwood by itself."}
        </div>
      </div>
      <div style={{ padding: 16 }}><button className="mp-btn" onClick={onBack}>DONE</button></div>
    </div>
  );

  // Review a plan.
  if (plan) {
    const priv = plan.mode === "private";
    return (
      <div className="mp-scroll">{head}{errBand}
        <div className="mp-band" style={{ paddingTop: 20, paddingBottom: 18 }}>
          <div className="mp-lbl" style={{ marginBottom: 10 }}>{priv ? "Private plan" : "One transfer, now"}</div>
          <div className="mp-big" style={{ fontSize: 44, color: T.teal }}>{zec(plan.migrated_zats)}</div>
          <div className="mp-lbl-sm" style={{ marginTop: 8 }}>ZEC moves</div>
        </div>
        <Row k="Transfers" v={priv ? `${plan.transfers}, spread over time` : `${plan.transfers}`} />
        {priv && plan.prep_transactions > 0 && <Row k="First, to yourself" v={`${plan.prep_transactions}`} />}
        <Row k={priv ? "Fees, about" : "Network fee"} v={`${zec(plan.fee_zats)} ZEC`} />
        {plan.stranded_zats > 0 && <Row k="Too small to move" v={`${zec(plan.stranded_zats)} ZEC`} />}
        <div className="mp-band" style={{ background: priv ? T.blueTint : T.redTint }}>
          <div className="mp-note">{priv ? "Keep this screen open while it runs. Your address stays the same" : "The amount shows on chain and can be tied to this wallet"}</div>
        </div>
        <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
          <button className="mp-btn blue" disabled={busy} onClick={confirm}>{busy ? "STARTING…" : "START"}</button>
          <button className="mp-btn ghost" disabled={busy} onClick={() => setPlan(null)}>BACK</button>
        </div>
      </div>
    );
  }

  // Choose a path.
  return (
    <div className="mp-scroll">{head}{errBand}
      <div className="mp-band" style={{ paddingTop: 20, paddingBottom: 18 }}>
        <div className="mp-lbl" style={{ marginBottom: 10 }}>In the old pool</div>
        <div className="mp-big" style={{ fontSize: 44 }}>{zec(status.orchard_zats)}</div>
        <div className="mp-quip-sm" style={{ marginTop: 12 }}>Zcash has a new pool, Ironwood. The old one takes no new money, so this needs to move.</div>
      </div>
      {needsSeed && (
        <div className="mp-band mp-band-w">
          <div className="mp-lbl-sm" style={{ marginBottom: 6, color: T.blue }}>Seed phrase, to move it</div>
          <textarea className="mp-input" rows={3} value={seedIn} onChange={(e) => setSeedIn(e.target.value)}
            placeholder="Your 24 words" autoComplete="off" autoCapitalize="none" spellCheck={false} style={{ width: "100%", resize: "none" }} />
        </div>
      )}
      <Choice primary title="Private" tag="OUR PICK" disabled={busy} onClick={() => review("private")}
        body="Many same size transfers over some hours. They look like everyone else's." />
      <Choice title="Right now" disabled={busy} onClick={() => review("immediate")}
        body="One transfer. Fast, but the amount shows on chain." />
      {busy && <div className="mp-band"><span className="mp-note">Working out the plan…</span></div>}
    </div>
  );
}
