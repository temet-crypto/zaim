import { useState, useEffect, useRef, useCallback } from "react";
import { QRCodeSVG } from "qrcode.react";
import { T, F } from "./styles/maxpain.js";
import { apiGet, apiPost } from "./api.js";
import { Head, Chevron, Err, CopyLink, LabelTip } from "./ui.jsx";

// ZAIM ⇄ the world — cross-chain swaps via NEAR Intents (1Click API).
// BUY:  pick an asset, get a quote, send the asset to a one-time deposit
//       address from any external wallet; ZEC lands in this wallet.
// SELL: pick an asset + destination address, confirm, and the backend sends
//       your ZEC to the swap's deposit address; the asset arrives at your
//       destination. All quotes and state live server-side.

const api = { get: apiGet, post: apiPost };

const ASSETS = [
  { key: "BTC", label: "BTC", chain: "bitcoin" },
  { key: "ETH", label: "ETH", chain: "ethereum" },
  { key: "SOL", label: "SOL", chain: "solana" },
  { key: "USDC", label: "USDC", chain: "solana" },
];

// What each state means to the person waiting, and how far along it is. The
// service's own codes (AWAITING_DEPOSIT and the rest) never reach the screen.
const STATUS = {
  AWAITING_DEPOSIT: { step: 0, text: "Waiting for your payment" },
  PENDING_DEPOSIT: { step: 0, text: "Waiting for your payment" },
  READY_TO_SEND: { step: 0, text: "Ready to send" },
  KNOWN_DEPOSIT_TX: { step: 1, text: "Payment seen" },
  DEPOSIT_SENT: { step: 1, text: "ZEC sent" },
  PROCESSING: { step: 2, text: "Swapping" },
  SUCCESS: { step: 3, text: "Done", good: true },
  INCOMPLETE_DEPOSIT: { step: 1, text: "Payment was too small", bad: true },
  REFUNDED: { step: 3, text: "Refunded", bad: true },
  FAILED: { step: 3, text: "Failed", bad: true },
  EXPIRED: { step: 3, text: "Quote ran out", bad: true },
  CANCELLED: { step: 3, text: "Cancelled" },
};
const said = (status, unsure) => (unsure && status === "DEPOSIT_SENT"
  // The send's fate is not known yet. "ZEC sent" would be a claim; this is not.
  ? { step: 0, text: "Checking the send" }
  : STATUS[status] || { step: 0, text: String(status || "").toLowerCase().replace(/_/g, " ") });

const TERMINAL = ["SUCCESS", "REFUNDED", "FAILED", "EXPIRED", "CANCELLED"];
const UNPAID = ["AWAITING_DEPOSIT", "PENDING_DEPOSIT"];
const HISTORY_FIRST = 5;

// Three boxes that fill as the swap moves: paid, swapping, delivered. One
// look tells where it is; the word beside them says it.
function Progress({ status, unsure }) {
  const s = said(status, unsure);
  const color = s.bad ? T.red : s.good ? T.teal : T.blue;
  return (
    <div style={{ padding: "14px 16px", borderBottom: `2px solid ${T.black}`, background: T.white }}>
      <div style={{ display: "flex", gap: 6 }} aria-hidden="true">
        {[1, 2, 3].map(n => (
          <div key={n} style={{ flex: 1, height: 12, border: `2px solid ${T.black}`, background: s.step >= n ? color : "transparent" }} />
        ))}
      </div>
      <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 22, textTransform: "uppercase", marginTop: 10, color: s.bad ? T.red : T.black }}>{s.text}</div>
    </div>
  );
}

export default function ZaimSwap({ onBack, onAnyCoin }) {
  const [mode, setMode] = useState("buy");
  const [asset, setAsset] = useState("SOL");
  const [amount, setAmount] = useState("");
  const [refundAddr, setRefundAddr] = useState("");
  const [destAddr, setDestAddr] = useState("");
  const [quote, setQuote] = useState(null);      // dry quote view
  const [swap, setSwap] = useState(null);        // live swap record
  const [history, setHistory] = useState([]);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const pollRef = useRef(null);

  const chain = ASSETS.find(a => a.key === asset)?.chain || "";

  const loadHistory = useCallback(async () => {
    try { const r = await api.get("/swap/list"); setHistory(r.swaps || []); } catch (e) { }
  }, []);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  // Poll the active swap while it's non-terminal and the tab is visible.
  useEffect(() => {
    if (!swap || TERMINAL.includes(swap.status)) return;
    if (swap.status === "READY_TO_SEND") return; // nothing to poll until executed
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await api.get(`/swap/status/${swap.id}`);
        if (r.swap) setSwap(r.swap);
        if (r.swap && TERMINAL.includes(r.swap.status)) loadHistory();
      } catch (e) { }
    };
    pollRef.current = setInterval(tick, 10000);
    return () => clearInterval(pollRef.current);
  }, [swap, loadHistory]);

  const reset = () => { setQuote(null); setSwap(null); setError(""); loadHistory(); };

  const ask = (dry) => api.post("/swap/quote", {
    direction: mode, asset, amount: String(amount),
    refund_address: refundAddr.trim(), recipient_address: destAddr.trim(), dry,
  });

  const getQuote = async () => {
    setError("");
    if (!amount || !(parseFloat(amount) > 0)) return setError("Enter an amount");
    if (mode === "buy" && !refundAddr.trim()) return setError(`Enter your ${chain} address`);
    if (mode === "sell" && !destAddr.trim()) return setError(`Enter the ${chain} address to pay`);
    setLoading(true);
    try { setQuote((await ask(true)).quote); } catch (e) { setError(e.message); }
    setLoading(false);
  };

  const confirm = async () => {
    setError(""); setLoading(true);
    try { const r = await ask(false); setSwap(r.swap); setQuote(null); loadHistory(); }
    catch (e) { setError(e.message); }
    setLoading(false);
  };

  // A send that failed in a way that may still have gone out comes back as an
  // error AND changes the swap on the server, so the swap is read again either
  // way: the send button must not survive a send that might have happened.
  const execute = async () => {
    setError(""); setLoading(true);
    try {
      const r = await api.post("/swap/execute", { swap_id: swap.id });
      setSwap(r.swap);
    } catch (e) {
      setError(e.message);
      try { const r = await api.get(`/swap/status/${swap.id}`); if (r.swap) setSwap(r.swap); } catch (e2) { }
    }
    setLoading(false);
  };

  const cancelSwap = async () => {
    setError(""); setLoading(true);
    try {
      const r = await api.post("/swap/cancel", { swap_id: swap.id });
      setSwap(r.swap); loadHistory();
    } catch (e) {
      setError(e.message);
      try { const r = await api.get(`/swap/status/${swap.id}`); if (r.swap) setSwap(r.swap); } catch (e2) { }
    }
    setLoading(false);
  };

  // ── active swap view ──────────────────────────────────────────────────────
  if (swap) {
    const q = swap.quote || {};
    const terminal = TERMINAL.includes(swap.status);
    const unpaid = UNPAID.includes(swap.status);
    const minsLeft = q.deadline ? Math.max(0, Math.round((new Date(q.deadline).getTime() - Date.now()) / 60000)) : null;
    const buy = swap.direction === "buy";
    return (
      <div className="mp-scroll">
        <Head title="Swap" onBack={reset} />
        <Progress status={swap.status} unsure={swap.unsure} />

        {buy && unpaid && (
          <>
            <div className="mp-band mp-band-w">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span className="mp-lbl-sm" style={{ color: T.blue }}>Send exactly, on {swap.chain}</span>
                <CopyLink text={String(q.amount_in)} />
              </div>
              <div className="mp-big" style={{ fontSize: 40, marginTop: 6 }}>{q.amount_in} {swap.asset}</div>
              <div className="mp-note" style={{ marginTop: 10 }}>You get about {q.amount_out} ZEC</div>
            </div>
            <div className="mp-band mp-band-w" style={{ textAlign: "center", paddingTop: 22, paddingBottom: 20 }}>
              <div style={{ display: "inline-block", padding: 10, border: `2px solid ${T.black}`, background: T.white, lineHeight: 0 }}>
                <QRCodeSVG value={swap.deposit_address} size={180} />
              </div>
              <div className="mp-mono" style={{ marginTop: 14, textAlign: "left" }}>{swap.deposit_address}</div>
              <div style={{ marginTop: 14 }}><CopyLink text={swap.deposit_address} label="Copy address" /></div>
            </div>
            <div className="mp-band">
              <div className="mp-note">One payment, the full amount.{minsLeft != null ? ` ${minsLeft} min left.` : ""} Pay late and it comes back to you</div>
            </div>
            <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
              <Err msg={error} />
              <button className="mp-btn ghost" onClick={cancelSwap} disabled={loading}>{loading ? "CANCELLING…" : "CANCEL SWAP"}</button>
            </div>
          </>
        )}

        {buy && !unpaid && !terminal && (
          <div className="mp-band">
            <div className="mp-quip">We saw your payment. About {q.amount_out} ZEC is on its way.</div>
          </div>
        )}

        {!buy && swap.status === "READY_TO_SEND" && (
          <>
            <div className="mp-band mp-band-w">
              <div className="mp-lbl-sm" style={{ color: T.blue }}>You send</div>
              <div className="mp-big" style={{ fontSize: 40, marginTop: 6 }}>{q.amount_in} ZEC</div>
              <div className="mp-note" style={{ marginTop: 12 }}>About {q.amount_out} {swap.asset} goes to</div>
              <div className="mp-mono" style={{ marginTop: 6 }}>{swap.recipient}</div>
            </div>
            <div className="mp-band" style={{ background: T.signout }}>
              <div className="mp-note" style={{ color: T.white }}>This sends real ZEC. It cannot be undone</div>
            </div>
            <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
              <Err msg={error} />
              <button className="mp-btn" onClick={execute} disabled={loading}>{loading ? "SENDING…" : "SEND NOW"}</button>
              <button className="mp-btn ghost" onClick={cancelSwap} disabled={loading}>CANCEL SWAP</button>
            </div>
          </>
        )}

        {!buy && swap.status !== "READY_TO_SEND" && !terminal && (
          <div className="mp-band">
            {swap.unsure ? (
              <div className="mp-quip">Your ZEC may have left. Do not send again. This settles by itself: the swap goes through, or the quote runs out and nothing moved.</div>
            ) : (
              <div className="mp-quip">Your ZEC is on its way to the swap. A couple of minutes, most days.</div>
            )}
            {error && <div style={{ marginTop: 12 }}><Err msg={error} /></div>}
            {swap.txid && <><div className="mp-lbl-sm" style={{ color: T.blue, marginTop: 14 }}>Transaction</div><div className="mp-mono" style={{ marginTop: 4, fontSize: 11 }}>{swap.txid}</div></>}
          </div>
        )}

        {terminal && (
          <>
            <div className="mp-band mp-band-w">
              {swap.status === "SUCCESS" ? (
                <>
                  <div className="mp-lbl-sm" style={{ color: T.blue }}>Delivered</div>
                  <div className="mp-big" style={{ fontSize: 40, color: T.teal, marginTop: 6, overflowWrap: "anywhere" }}>
                    {(swap.details && swap.details.amount_out) || q.amount_out} {buy ? "ZEC" : swap.asset}
                  </div>
                  {swap.details?.dest_tx && <div className="mp-mono" style={{ marginTop: 12, fontSize: 11 }}>{swap.details.dest_tx}</div>}
                </>
              ) : (
                <div className="mp-quip">
                  {swap.status === "CANCELLED" ? "Nothing moved." : swap.status === "REFUNDED" ? "It did not go through. Your money went back where it came from." : swap.status === "EXPIRED" ? "The quote ran out before any payment. Nothing moved." : "It did not go through. Nothing more will move."}
                </div>
              )}
            </div>
            <div style={{ padding: 16 }}><button className="mp-btn" onClick={reset}>NEW SWAP</button></div>
          </>
        )}
      </div>
    );
  }

  // ── quote form ────────────────────────────────────────────────────────────
  const shown = showAll ? history : history.slice(0, HISTORY_FIRST);
  return (
    <div className="mp-scroll">
      <Head title="Swap" onBack={onBack} />

      <div className="mp-tabs" role="tablist">
        {["buy", "sell"].map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} className="mp-tab" onClick={() => { setMode(m); setQuote(null); setError(""); }}
            style={mode === m ? { background: m === "buy" ? T.teal : T.red, color: m === "buy" ? T.black : T.white } : undefined}>
            {m === "buy" ? "Buy ZEC" : "Sell ZEC"}
          </button>
        ))}
      </div>

      <div className="mp-tabs" role="radiogroup" aria-label={mode === "buy" ? "Pay with" : "Get paid in"}>
        {ASSETS.map((a) => (
          <button key={a.key} role="radio" aria-checked={asset === a.key} className={`mp-tab sm${asset === a.key ? " on" : ""}`} onClick={() => { setAsset(a.key); setQuote(null); }}>{a.label}</button>
        ))}
      </div>

      <div className="mp-band" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <label>
          <div className="mp-lbl-sm" style={{ marginBottom: 6 }}>{mode === "buy" ? `You pay, ${asset}` : "You sell, ZEC"}</div>
          <input className="mp-input" type="number" inputMode="decimal" min="0" step="any" value={amount} onChange={e => { setAmount(e.target.value); setQuote(null); setError(""); }} placeholder="0.00" />
        </label>
        {mode === "buy" ? (
          <div>
            <LabelTip label={`Your ${chain} address`}>If the swap cannot finish, your {asset} goes back to this address.</LabelTip>
            <input className="mp-input" value={refundAddr} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={e => { setRefundAddr(e.target.value); setQuote(null); setError(""); }} placeholder="The wallet you pay from" aria-label={`Your ${chain} address`} />
          </div>
        ) : (
          <label>
            <div className="mp-lbl-sm" style={{ marginBottom: 6 }}>{chain} address to pay</div>
            <input className="mp-input" value={destAddr} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={e => { setDestAddr(e.target.value); setQuote(null); setError(""); }} placeholder={`Where your ${asset} goes`} />
          </label>
        )}
        <Err msg={error} />
        {!quote && <button className="mp-btn" onClick={getQuote} disabled={loading}>{loading ? "PRICING…" : "GET QUOTE"}</button>}
      </div>

      {quote && (
        <>
          <div className="mp-grid" style={{ borderTop: "none" }}>
            <div className="mp-cell"><div className="mp-cell-key">You {mode === "buy" ? "pay" : "sell"}</div><div className="mp-cell-val" style={{ overflowWrap: "anywhere" }}>{quote.amount_in}</div><div className="mp-lbl-sm" style={{ marginTop: 6 }}>${Number(quote.amount_in_usd || 0).toFixed(2)}</div></div>
            <div className="mp-cell"><div className="mp-cell-key">You get about</div><div className="mp-cell-val" style={{ color: T.teal, overflowWrap: "anywhere" }}>{quote.amount_out}</div><div className="mp-lbl-sm" style={{ marginTop: 6 }}>${Number(quote.amount_out_usd || 0).toFixed(2)}</div></div>
          </div>
          <div className="mp-band mp-band-w"><div className="mp-note">{quote.time_estimate_sec ? `About ${quote.time_estimate_sec} seconds. ` : ""}The price can move up to 1%</div></div>
          <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            <button className="mp-btn" onClick={confirm} disabled={loading}>{loading ? "LOCKING…" : "CONFIRM"}</button>
          </div>
        </>
      )}

      {onAnyCoin && mode === "buy" && !quote && (
        <button className="mp-action" style={{ width: "100%", border: "none", borderTop: `2px solid ${T.black}`, borderBottom: `2px solid ${T.black}`, textAlign: "left" }} onClick={onAnyCoin}>
          <span>
            <span className="mp-action-title" style={{ display: "block" }}>Any coin, any chain</span>
            <span className="mp-action-sub" style={{ display: "block" }}>OVER 30 CHAINS ON ZAIM SWAP</span>
          </span>
          <Chevron />
        </button>
      )}

      {history.length > 0 && (
        <>
          <div className="mp-section">Your Swaps</div>
          {shown.map(s => {
            const st = said(s.status, s.unsure);
            const buy = s.direction === "buy";
            return (
              <button key={s.id} className="mp-row" onClick={() => { setSwap(s); setError(""); }}>
                <div style={{ width: 64, height: 40, display: "flex", alignItems: "center", justifyContent: "center", background: buy ? T.teal : T.red, color: buy ? T.black : T.white, fontFamily: F.display, fontWeight: 800, fontSize: 13, flexShrink: 0 }}>{buy ? "BUY" : "SELL"}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontFamily: F.body, fontWeight: 600, fontSize: 15, overflowWrap: "anywhere" }}>{(s.quote || {}).amount_in} {buy ? s.asset : "ZEC"} for {(s.quote || {}).amount_out} {buy ? "ZEC" : s.asset}</div>
                  <div className={st.bad ? "mp-err" : "mp-lbl-sm"} style={{ marginTop: 3, fontSize: 10, letterSpacing: 1.5 }}>{st.text}</div>
                </div>
                <Chevron />
              </button>
            );
          })}
          {!showAll && history.length > HISTORY_FIRST && (
            <button className="mp-btn ghost" style={{ border: "none", borderBottom: `2px solid ${T.black}` }} onClick={() => setShowAll(true)}>SHOW ALL {history.length}</button>
          )}
        </>
      )}
      <div style={{ height: 12 }} />
    </div>
  );
}
