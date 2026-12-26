import ZAIMGeoVault from "./GeoVault.jsx";
import ZaimSwap from "./Swap.jsx";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import AdminDashboard from "./AdminDashboard";
import FeaturesScreen from "./Features.jsx";
import { T, F, MAXPAIN_CSS } from "./styles/maxpain.js";
import { apiGet, apiPost, readNotice, clearNotice } from "./api.js";
import AiTab from "./AiTab.jsx";
import Inscriptions from "./Inscriptions.jsx";
import Ironwood from "./Ironwood.jsx";
import { deriveAiMnemonic, deriveStoreKey } from "./ai/derive.js";
import { holdSeed, takeSeed, canSpend, forgetSeed } from "./ai/spendkey.js";
import { QRCodeSVG } from "qrcode.react";
import { Head, BackArrow, Chevron, Err, Toast, useToast, CopyLink, SeedWords, Info, LabelTip, short, preview, whenOf, dayLabel, looksLikeZcashAddress } from "./ui.jsx";

// four geometric primitives for the bottom nav (icon always white)
const Prim = {
  square: (s = 26, c = "#fff") => <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" fill={c} /></svg>,
  triangle: (s = 26, c = "#fff") => <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-7 10z" fill={c} /></svg>,
  circle: (s = 26, c = "#fff") => <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7" fill={c} /></svg>,
  diamond: (s = 26, c = "#fff") => <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l8 8-8 8-8-8z" fill={c} /></svg>,
  slash: (s = 26, c = "#fff") => <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4L9 20" stroke={c} strokeWidth="3" strokeLinecap="round" /></svg>,
};

const API = {
  token: () => localStorage.getItem("zaim_token"),
  post: apiPost,
  get: apiGet,
  createWallet: () => API.post("/wallet/create", {}),
  openWallet: (seed, birthday) => API.post("/wallet/open", { seed_phrase: seed, birthday: birthday || 0 }),
  openView: (ufvk, birthday) => API.post("/wallet/open_view", { ufvk, birthday: birthday || 0 }),
  spend: (seed, outputs, kind) => API.post("/wallet/send_with_seed", { seed_phrase: seed, outputs, kind: kind || "payment" }),
  logout: () => API.post("/wallet/logout", {}),
  getBalance: () => API.get("/wallet/balance"),
  getAddress: () => API.get("/wallet/address"),
  sendPayment: (to, amt, memo) => API.post("/wallet/send", { to_address: to, amount: amt, memo }),
  sendMessage: (to, msg) => API.post("/message/send", { to_address: to, message: msg }),
  getMessages: () => API.get("/messages"),
  getTransactions: () => API.get("/wallet/transactions"),
  health: () => API.get("/health"),
  getPrice: () => API.get("/price"),
  getSeed: () => API.get("/wallet/seed"),
  createRequest: (amount, memo) => API.post("/request/create", { amount, memo }),
  listRequests: () => API.get("/request/list"),
  syncPush: (contacts) => API.post("/sync/push", { contacts }),
  syncPull: () => API.get("/sync/pull"),
  fees: () => API.get("/fees"),
  listServers: () => API.get("/servers"),
  getServer: () => API.get("/settings/server"),
  setServer: (server) => API.post("/settings/server", { server }),
};

/** True when the server holds only a viewing key for this session. */
const viewOnly = () => localStorage.getItem("zaim_view_only") === "1";

/**
 * Spend from a view-only session. The server cannot sign, so the seed is sent
 * with the transaction and opens the spend wallet for 10 minutes after the last
 * send (server side SPEND_WINDOW_SEC), then it is sealed. Returns null if
 * the seed is not in memory — the caller is expected to ask for it, which is
 * what happens after a page reload.
 */
async function spendWithSeed(outputs, kind) {
  const seed = takeSeed();
  if (!seed) return null;
  return API.spend(seed, outputs, kind);
}

// ZIP-321 parser for the Send screen: paste a zcash: link from any wallet and
// the fields fill themselves. Memo arrives base64url encoded per the spec.
function parseZcashUri(s) {
  if (!s || !s.toLowerCase().startsWith("zcash:")) return null;
  const rest = s.slice(6);
  const [addr, query] = rest.split("?");
  if (!addr) return null;
  const out = { to: addr, amount: "", memo: "" };
  if (query) {
    for (const kv of query.split("&")) {
      const [k, v] = kv.split("=");
      if (k === "amount" && v) out.amount = v;
      if (k === "memo" && v) {
        try {
          const b64 = v.replace(/-/g, "+").replace(/_/g, "/");
          out.memo = atob(b64 + "=".repeat((4 - b64.length % 4) % 4));
        } catch (e) { }
      }
    }
  }
  return out;
}

// Dev log shown on the sign in screen. ZAIM entries only. Newest first. The
// first sentence is the headline; the rest opens on a tap. The newest entry's
// version is the version the app shows.
const ZAIM_LOG = [
  { d: "Dec 25 2026", v: "0.11.0", t: "We used every screen by hand and fixed what broke. The newest transactions now show first. A chat holds only that person's messages. A wallet that fails to load says so and no longer looks empty. A swap that may have sent cannot be sent twice. Less to read, bigger buttons, and a Receive screen with a code to scan." },
  { d: "Sep 16 2026", v: "0.10.0", t: "An AI tab, in preview. Ask a question and it is sealed on your device, sent from a separate AI account with its own seed, and answered inside a shielded memo only your browser can open. The relay and the AI provider read the question and never learn who asked. Our own server carries bytes it cannot read. Replies are padded to a fixed size and sent in batches with decoy traffic, so nothing on chain links a question to its answer." },
  { d: "Sep 15 2026", v: "0.9.4", t: "Security pass, and a Tor address. ZAIM now answers at a .onion, so you can reach it without your request crossing the open internet. Added a content security policy, a limit on sign in attempts, core dumps switched off, and a plain statement on the Features screen of exactly what our server can and cannot see. Also fixed a fault that had quietly served the site as a download instead of a page since August 21." },
  { d: "Aug 21 2026", v: "0.9.3", t: "New home. ZAIM moved to zaimwallet.com on a machine we run, with certificates that renew themselves. Sessions and wallets carried over untouched." },
  { d: "Jul 30 2026", v: "0.9.2", t: "Payment requests and chain synced contacts. Create a request any Zcash wallet can pay, with a fresh address every time so invoices cannot be linked. And your contact book can now follow your seed: encrypted memos written to yourself on the chain itself. New device, same seed, your people are there. No server copy, ever." },
  { d: "Jul 30 2026", v: "0.9.1", t: "Privacy and honesty pass. Fonts now load from our own server, so opening ZAIM tells nobody else you did. Messages thread by contact with a reply address inside the memo. Payment fees show before you send. Vault escrow now verifies funding on chain before a vault arms." },
  { d: "Jul 20 2026", v: "0.9.0", t: "New wallet engine. Built and tested ahead of the July 28 Ironwood network upgrade. Wallet infrastructure moved to a maintained server." },
  { d: "Jul 19 2026", v: "0.8.0", t: "Seed only sign in. No usernames, no passwords, no accounts. Signing out seals your wallet with encryption derived from your own seed." },
  { d: "Jul 18 2026", v: "0.7.0", t: "Cross chain swaps. Buy and sell ZEC with BTC, ETH, SOL or USDC through NEAR Intents. Unfunded swaps can be cancelled any time." },
  { d: "Jul 16 2026", v: "0.5.0", t: "Security hardening. Wallet isolation, safer file handling, and reliable payments and messages." },
];
const VERSION = ZAIM_LOG[0].v;

// The test copy can open on a named screen (?walk=swap), so every screen can
// be drawn for the look. Development only: a built site never reads it.
const WALK = import.meta.env.DEV ? new URLSearchParams(location.search).get("walk") : null;
const headline = (t) => { const i = t.indexOf(". "); return i < 0 ? [t, ""] : [t.slice(0, i + 1), t.slice(i + 2)]; };

// What we are working toward. Shown under the dev log. Newest plans first.
const ZAIM_UPCOMING = [
  { k: "KEYS", title: "Keys that never leave your device", t: "Today our server holds your wallet while you are signed in, and we say so plainly. The plan is to move signing into your browser, so we carry bytes and nothing more." },
  { k: "NODE", title: "Run our own node", t: "Right now your wallet talks to a shared Zcash server. We plan to run our own, so your addresses and activity pass through fewer hands." },
];

// Contacts live on THIS device only. No account, no server copy.
const Contacts = {
  list: () => { try { const c = JSON.parse(localStorage.getItem("zaim_contacts") || "[]"); return Array.isArray(c) ? c.filter(x => x && x.name && x.address) : []; } catch (e) { return []; } },
  save: (c) => { localStorage.setItem("zaim_contacts", JSON.stringify(c)); return c; },
  add: (name, address) => Contacts.save([...Contacts.list(), { name, address }]),
  has: (address) => Contacts.list().some(c => c.address === address),
};
const sameAddr = (a, b) => !!a && !!b && String(a).trim() === String(b).trim();

// ── shared bits ──────────────────────────────────────────────────────────────
// Transaction direction: a diagonal arrow, square ends, no rounding.
// In points down and left (into the wallet), out points up and right.
const TxArrow = ({ dir }) => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    {dir === "in"
      ? <path d="M16 4L4 16M4 7v9h9" stroke="currentColor" strokeWidth="3" strokeLinecap="square" strokeLinejoin="miter" />
      : <path d="M4 16L16 4M7 4h9v9" stroke="currentColor" strokeWidth="3" strokeLinecap="square" strokeLinejoin="miter" />}
  </svg>
);
const Avatar = ({ name, size = 44, unknown }) => (
  <div aria-hidden="true" style={{ width: size, height: size, background: unknown ? T.black : T.blue, color: T.white, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: F.display, fontWeight: 800, fontSize: Math.round(size * .45), flexShrink: 0 }}>{unknown ? "?" : String(name || "?").charAt(0).toUpperCase()}</div>
);
const Bar = ({ pct, color = T.teal, height = 10 }) => (
  <div style={{ height, border: `2px solid ${T.black}`, background: T.white }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
    <div style={{ height: "100%", width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} />
  </div>
);
const fmtZec = (v, dp = 4) => (Number(v) || 0).toFixed(dp);
const fmtUsd = (v) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState("open");
  const [seedIn, setSeedIn] = useState(""); const [birthday, setBirthday] = useState("");
  const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  const [seed, setSeed] = useState("");
  const [showLog, setShowLog] = useState(WALK === "log");
  const [openEntry, setOpenEntry] = useState(-1);
  const [showFeatures, setShowFeatures] = useState(WALK === "features");
  const [price, setPrice] = useState(null);
  const [notice] = useState(readNotice); // why the last session ended, if the server said
  useEffect(() => { clearNotice(); }, []);
  useEffect(() => {
    let alive = true;
    const load = async () => { try { const p = await API.getPrice(); if (alive) setPrice(p); } catch (e) { } };
    load();
    const iv = setInterval(load, 60000);
    return () => { alive = false; clearInterval(iv); };
  }, []);
  const submit = async () => {
    setError("");
    if (mode === "open" && seedIn.trim().split(/\s+/).length < 12) return setError("Paste your full seed phrase");
    setLoading(true);
    try {
      let res;
      if (mode === "create") {
        // Creating a wallet is the one moment the server necessarily handles a
        // seed: it generates the phrase. Sign in, below, does not.
        res = await API.createWallet();
      } else {
        const phrase = seedIn.trim().replace(/\s+/g, " ");
        const bd = parseInt(birthday) || parseInt(localStorage.getItem("zaim_birthday") || "0") || 0;
        // Signed in means able to send: the seed opens the wallet on the server
        // for this session, so nothing asks for it again until sign out or the
        // 30 minute idle seal (Dusty, 2026-09-30). The view-key path stays in
        // the API (open_view) but sign in no longer uses it.
        res = await API.openWallet(phrase, bd);
      }
      localStorage.setItem("zaim_token", res.token);
      if (res.view_only) localStorage.setItem("zaim_view_only", "1");
      else localStorage.removeItem("zaim_view_only");
      if (birthday) localStorage.setItem("zaim_birthday", String(parseInt(birthday)));
      // AI account: a second seed derived CLIENT-side from the one just typed.
      // Fire-and-forget; the tab works once it lands, and failure only means
      // the AI tab shows "open the AI account" later.
      try {
        const mainSeed = mode === "create" ? (res.seed?.seed || res.seed) : seedIn.trim().replace(/\s+/g, " ");
        const aiSeed = deriveAiMnemonic(mainSeed);
        // The store key never leaves the browser; it encrypts conversations and
        // the pending ephemeral keys that answers depend on.
        try { sessionStorage.setItem("zaim_ai_sk", Array.from(deriveStoreKey(aiSeed)).join(",")); } catch (e) { }
        const bd = parseInt(localStorage.getItem("zaim_ai_birthday") || "0") || 0;
        apiPost("/ai/open", { seed_phrase: aiSeed, birthday: bd })
          .then((r) => { if (r.height) localStorage.setItem("zaim_ai_birthday", String(r.height)); })
          .catch(() => {});
      } catch (e) { /* non-fatal */ }
      // Keep the new wallet's birthday: a later sign in sends it, so the server
      // scans from here instead of from 2018.
      if (res.seed && res.seed.birthday) localStorage.setItem("zaim_birthday", String(res.seed.birthday));
      if (res.seed) setSeed(typeof res.seed === "string" ? res.seed : (res.seed.seed || JSON.stringify(res.seed)));
      else onAuth();
    } catch (e) { setError(e.message); }
    setLoading(false);
  };
  if (showFeatures) return <FeaturesScreen onBack={() => setShowFeatures(false)} />;
  if (showLog) return (
    <div className="mp-scroll">
      <Head title="Dev Log" onBack={() => setShowLog(false)} />
      {ZAIM_LOG.map((e, i) => {
        const [head, rest] = headline(e.t);
        const open = openEntry === i;
        return (
          <div key={e.v} style={{ background: T.white, borderBottom: `2px solid ${T.black}` }}>
            <button className="mp-row" style={{ border: "none", alignItems: "flex-start", padding: "14px 16px" }} onClick={() => setOpenEntry(open ? -1 : i)} aria-expanded={open}>
              <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 15, letterSpacing: .5, padding: "4px 0", background: i === 0 ? T.blue : T.black, color: T.white, flexShrink: 0, width: 64, textAlign: "center" }}>{e.v}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontFamily: F.body, fontWeight: 600, fontSize: 16, lineHeight: 1.35 }}>{head}</span>
                <span className="mp-lbl-sm" style={{ display: "block", marginTop: 5 }}>{e.d}</span>
              </span>
              {rest && <span style={{ paddingTop: 4 }}><Chevron down={open} /></span>}
            </button>
            {open && rest && <div style={{ fontFamily: F.body, fontSize: 15, lineHeight: 1.55, padding: "0 16px 16px 92px" }}>{rest}</div>}
          </div>
        );
      })}

      <div className="mp-section">What It Runs On</div>
      {[
        ["NETWORK", "Zcash mainnet", "z.cash", "https://z.cash"],
        ["ENGINE", "zingolib wallet core", "github.com/zingolabs/zingolib", "https://github.com/zingolabs/zingolib"],
        ["SERVER", "zec.rocks lightwalletd", "zec.rocks", "https://zec.rocks"],
        ["SWAPS", "NEAR Intents", "near-intents.org", "https://near-intents.org"],
        ["CODE", "Read every line. MIT licensed", "github.com/temet-crypto/zaim", "https://github.com/temet-crypto/zaim"],
      ].map(([k, name, label, url]) => (
        <a key={k} href={url} target="_blank" rel="noreferrer" className="mp-row" style={{ background: T.white, textDecoration: "none", color: T.black }}>
          <span className="mp-lbl-sm" style={{ color: T.blue, flexShrink: 0, width: 64 }}>{k}</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontFamily: F.body, fontWeight: 600, fontSize: 15 }}>{name}</span>
            <span style={{ display: "block", fontFamily: F.mono, fontSize: 11, marginTop: 2, overflowWrap: "anywhere" }}>{label}</span>
          </span>
          <Chevron />
        </a>
      ))}

      <div className="mp-section">Coming Next</div>
      {ZAIM_UPCOMING.map((u) => (
        <div key={u.k} className="mp-row" style={{ background: T.white, alignItems: "flex-start" }}>
          <span className="mp-lbl-sm" style={{ color: T.blue, flexShrink: 0, width: 64, paddingTop: 3 }}>{u.k}</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontFamily: F.body, fontWeight: 600, fontSize: 15 }}>{u.title}</span>
            <span style={{ display: "block", fontFamily: F.body, fontSize: 15, lineHeight: 1.5, marginTop: 4 }}>{u.t}</span>
          </span>
        </div>
      ))}
    </div>
  );
  if (seed) return (
    <div className="mp-scroll">
      <div className="mp-band-blue" style={{ padding: "28px 16px 22px", borderBottom: `2px solid ${T.black}` }}>
        <div className="mp-big" style={{ fontSize: 44, color: T.white }}>SAVE<br />THESE NOW</div>
        <div className="mp-quip" style={{ marginTop: 12, color: T.white }}>The only way back in.</div>
      </div>
      <SeedWords phrase={seed} />
      <div className="mp-band mp-band-w" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <span className="mp-err" style={{ order: 0 }}>Whoever has these words has the wallet</span>
        <CopyLink text={seed} />
      </div>
      <div style={{ padding: 16 }}><button className="mp-btn" onClick={onAuth}>ALL SAVED</button></div>
    </div>
  );
  const up = price?.usd_24h_change == null ? null : price.usd_24h_change >= 0;
  return (
    <div className="mp-scroll">
      <div className="mp-band-blue" style={{ position: "relative", padding: "36px 16px", borderBottom: `2px solid ${T.black}`, display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
        <div style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%) rotate(18deg)", width: 3, height: 104, background: up == null ? T.white : (up ? T.teal : T.red) }} />
        <div className="mp-big" style={{ color: T.white, fontSize: 50, letterSpacing: -2 }}>ZAIM</div>
        {price?.usd != null && (
          <div style={{ textAlign: "right", paddingBottom: 6 }}>
            <div className="mp-lbl-sm" style={{ color: up == null ? T.white : (up ? T.teal : T.red) }}>ZEC</div>
            <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 50, color: T.white, letterSpacing: -2, lineHeight: .95 }}>{fmtUsd(price.usd)}</div>
          </div>
        )}
      </div>
      {notice && (
        <div className="mp-band" style={{ background: T.blueTint }}><span className="mp-note">{notice}</span></div>
      )}
      <div className="mp-tabs" role="tablist">
        {["open", "create"].map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} className={`mp-tab${mode === m ? " on" : ""}`} onClick={() => { setMode(m); setError(""); }}>
            {m === "open" ? "My Seed" : "New Wallet"}
          </button>
        ))}
      </div>
      {mode === "open" ? (
        <div className="mp-band" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <label>
            <div className="mp-lbl-sm" style={{ marginBottom: 6 }}>Seed phrase</div>
            <textarea className="mp-input" rows={4} value={seedIn} onChange={e => setSeedIn(e.target.value)} placeholder="Your 24 words" autoComplete="off" autoCapitalize="none" spellCheck={false} style={{ resize: "none", fontFamily: F.mono, fontSize: 14, lineHeight: 1.6 }} />
          </label>
          <label>
            <div className="mp-lbl-sm" style={{ marginBottom: 6 }}>Birthday height, optional</div>
            <input className="mp-input" type="number" inputMode="numeric" value={birthday} onChange={e => setBirthday(e.target.value)} placeholder="Speeds up a first restore" />
          </label>
          <Err msg={error} />
          <button className="mp-btn" onClick={submit} disabled={loading}>{loading ? "OPENING…" : "OPEN WALLET"}</button>
          {loading && <div className="mp-note" style={{ textAlign: "center" }}>A first restore can take minutes</div>}
        </div>
      ) : (
        <div className="mp-band" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="mp-quip">You see the 24 words once. Save them like money.</div>
          <Err msg={error} />
          <button className="mp-btn" onClick={submit} disabled={loading}>{loading ? "CREATING…" : "CREATE WALLET"}</button>
        </div>
      )}
      <div style={{ padding: "24px 16px 20px", display: "flex", flexDirection: "column", gap: 10 }}>
        <a className="mp-btn blue" href="https://swap.zaimwallet.com" style={{ display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none" }}>ZAIM SWAP</a>
        <button className="mp-btn ghost" onClick={() => setShowFeatures(true)}>FEATURES</button>
        <button className="mp-btn ghost" onClick={() => setShowLog(true)}>DEV LOG</button>
      </div>
    </div>
  );
}

// ZAIM Swap (swap.zaimwallet.com) sends people here as zaimwallet.com/#swap to
// pay a swap into their own wallet. NEAR Intents only pays Zcash to transparent
// addresses, so the payout lands in the open and ZAIM shields it (auto_shield,
// kept awake by the server's shield watch). The flag survives the sign in.
const SHIELD_FLOOR_ZATS = 20000;   // the server's auto_shield floor
const HANDOFF_KEY = "zaim_swap_handoff";
try {
  if (location.hash === "#swap") {
    sessionStorage.setItem(HANDOFF_KEY, "1");
    history.replaceState(null, "", location.pathname + location.search);
  }
} catch (e) { }
const handoffPending = () => { try { return sessionStorage.getItem(HANDOFF_KEY) === "1"; } catch (e) { return false; } };
const clearHandoff = () => { try { sessionStorage.removeItem(HANDOFF_KEY); } catch (e) { } };

function HandoffScreen({ onBack }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try {
      const r = await API.post("/swap/handoff", {});
      clearHandoff();
      window.location.href = r.url;
    } catch (e) { setErr(e.message || "Could not start the swap"); setBusy(false); }
  };
  const cancel = () => { if (busy) return; clearHandoff(); onBack(); };
  return (
    <div className="mp-scroll">
      <Head title="Swap" onBack={cancel} />
      <div className="mp-band-blue" style={{ padding: "28px 16px", borderBottom: `2px solid ${T.black}` }}>
        <div className="mp-big" style={{ fontSize: 40, color: T.white }}>SWAP INTO<br />THIS WALLET</div>
        <div className="mp-quip" style={{ marginTop: 12, color: T.white }}>It lands in the open. ZAIM shields it for you.</div>
      </div>
      <div className="mp-band mp-band-w"><div className="mp-note">Stay signed in for an hour, or it shields at your next sign in</div></div>
      <div className="mp-band" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Err msg={err} />
        <button className="mp-btn blue" disabled={busy} onClick={go}>{busy ? "OPENING…" : "CONTINUE"}</button>
        <button className="mp-btn ghost" disabled={busy} onClick={cancel}>CANCEL</button>
      </div>
    </div>
  );
}

// ── wallet ───────────────────────────────────────────────────────────────────
const zatsOf = (v) => (typeof v === "number" ? v : parseInt(v) || 0);
function readBalance(balance) {
  const b = (balance && (balance.balance || balance)) || {};
  const z = b.sapling_balance || b.spendable_sapling_balance || b.zbalance || b.verified_zbalance || 0;
  const t = zatsOf(b.transparent_balance || b.tbalance || b.t_balance || 0);
  const o = b.orchard_balance || b.spendable_orchard_balance || b.uabalance || 0;
  // Ironwood succeeds Orchard (NU6.3), and new shielded funds land there.
  // The server sums every shielded pool; older servers only knew these two.
  const shielded = b.shielded_balance != null ? zatsOf(b.shielded_balance) : zatsOf(z) + zatsOf(o);
  return { shielded, t, total: shielded + t, pending: zatsOf(b.pending_balance) };
}

// What one transfer is, worked out once and never written back onto the row.
function readTx(tx) {
  const rawVal = tx.value || tx.amount || 0;
  const zec = Math.abs(typeof rawVal === "number" ? rawVal / 1e8 : parseFloat(rawVal || 0) / 1e8);
  const kind = String(tx.kind || "").toLowerCase().replace(/[-_ ]/g, "");
  // A shield moves your own transparent funds into the shielded pool: not
  // money in, not money out, so it gets its own neutral row.
  const shield = kind === "shield";
  const self = kind.includes("self") || shield;
  const isIn = !self && !kind.startsWith("sen");
  // zingo v6 also reports calculated and transmitted for a send in flight.
  const failed = /^failed/i.test(String(tx.status || ""));
  const pending = !!tx.status && !failed && !/^confirmed/i.test(String(tx.status));
  let memo = (tx.memo || (Array.isArray(tx.memos) && tx.memos.length ? tx.memos[0] : "") || "").split("\nReply-to:")[0];
  if (memo.startsWith("zaim-sync:")) memo = "Contact backup";
  if (memo.startsWith("zaim-vault:")) memo = "Vault funding";
  const address = tx.recipient_address || tx.address || tx.toaddress || "";
  // A transfer that failed moved nothing. It never reads as sent or received.
  const title = failed ? "Failed" : shield ? "Shielded" : isIn ? "Received" : self ? "To yourself" : "Sent";
  return { zec, shield, self, isIn, pending, failed, memo, address, title, when: whenOf(tx) };
}

// The engine lists oldest first. People read newest first, with anything still
// in flight on top. Time orders two rows when both carry one; a row with no
// time (a failed send has no block) keeps the place the engine gave it.
function newestFirst(list) {
  const inFlight = (t) => !!t.status && !/^(confirmed|failed)/i.test(String(t.status));
  const when = (t) => Number(t.datetime) || 0;
  return list.map((t, i) => ({ t, i })).sort((a, b) => {
    const pa = inFlight(a.t), pb = inFlight(b.t);
    if (pa !== pb) return pa ? -1 : 1;
    const wa = when(a.t), wb = when(b.t);
    if (wa && wb && wa !== wb) return wb - wa;
    return b.i - a.i;
  }).map(x => x.t);
}

const TX_FIRST = 8;

function HomeScreen({ onNav }) {
  const [balance, setBalance] = useState(null); const [balDown, setBalDown] = useState(false);
  const [txs, setTxs] = useState([]); const [txDown, setTxDown] = useState(false);
  const [loaded, setLoaded] = useState(false); const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false); const [openTx, setOpenTx] = useState("");
  const [price, setPrice] = useState(null); const [now, setNow] = useState(Date.now());
  // The server decides whether inscriptions exist at all. Asking once here
  // keeps the entry point off the screen entirely rather than showing a button
  // that leads to an apology.
  const [inscriptionsOn, setInscriptionsOn] = useState(false);
  useEffect(() => {
    apiGet("/inscriptions/status").then(s => setInscriptionsOn(!!s.enabled)).catch(() => {});
  }, []);
  // Orchard funds to move, or a migration running: say so on the first screen,
  // the way Zodl prompts. Dismissable only by leaving; it returns next visit.
  const [migration, setMigration] = useState(null);
  useEffect(() => {
    apiGet("/migration/status").then(setMigration).catch(() => {});
  }, []);
  // The number already on screen stays there while a refresh runs. Only the
  // very first load has nothing to show.
  // One read at a time: a slow one is never raced, or thrown away, by the next.
  const flying = useRef(false);
  const refresh = useCallback(async () => {
    if (flying.current) return;
    flying.current = true;
    setBusy(true);
    try {
      const [b, t] = await Promise.allSettled([API.getBalance(), API.getTransactions()]);
      const balOk = b.status === "fulfilled" && !!b.value;
      if (balOk) { setBalance(b.value); setBalDown(false); } else setBalDown(true);
      // No answer, an answer that is not a list, or the empty list an older
      // server sends for a failed read while the balance failed too: none of
      // these is an empty wallet.
      const l = t.status === "fulfilled" && t.value ? t.value.transactions : null;
      const unread = !Array.isArray(l) || !!t.value.unread || (!balOk && l.length === 0);
      setTxDown(unread);
      if (!unread) setTxs(newestFirst(l));
    } finally {
      flying.current = false;
      setLoaded(true); setBusy(false);
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  const bal = readBalance(balance);
  // While the wallet is catching up, keep the number and the progress line fresh.
  const watching = !!balance && (balance.syncing != null || !!balance.swap_watch || bal.t >= SHIELD_FLOOR_ZATS || bal.pending > 0);
  useEffect(() => {
    if (!watching && !balDown) return;
    const t = setInterval(() => { if (!document.hidden) refresh(); }, 30_000);
    return () => clearInterval(t);
  }, [watching, balDown, refresh]);
  useEffect(() => {
    let alive = true;
    const loadPrice = async () => { try { const p = await API.getPrice(); if (alive) setPrice(p); } catch (e) { } };
    loadPrice();
    const poll = setInterval(loadPrice, 60000);   // refresh price every minute
    const tick = setInterval(() => setNow(Date.now()), 1000); // drive "updated Xs ago"
    return () => { alive = false; clearInterval(poll); clearInterval(tick); };
  }, []);
  const fmtAgo = (updatedAt) => {
    if (!updatedAt) return "";
    const s = Math.max(0, Math.floor(now / 1000 - updatedAt));
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    return `${Math.floor(s / 3600)}h ago`;
  };
  const usd = price?.usd;
  const chg = price?.usd_24h_change;
  const known = !!balance;
  const shown = showAll ? txs : txs.slice(0, TX_FIRST);
  return (
    <div className="mp-scroll">
      <Head title="Wallet" right={
        <button className="mp-icon" onClick={refresh} aria-label="Refresh">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M1 4v6h6M23 20v-6h-6" stroke={busy ? T.blue : T.black} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><path d="M20.49 9A9 9 0 005.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 013.51 15" stroke={busy ? T.blue : T.black} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      } />
      <div className="mp-band" style={{ paddingTop: 20, paddingBottom: 18 }}>
        {known ? (
          <>
            <div className="mp-big">{fmtZec(bal.total / 1e8)}</div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
              <span className="mp-lbl">ZEC</span>
              {usd != null && bal.total > 0 && <span style={{ fontFamily: F.mono, fontSize: 13 }}>{fmtUsd(bal.total / 1e8 * usd)}</span>}
            </div>
          </>
        ) : balDown ? (
          <>
            <div className="mp-mid">COULD NOT LOAD YOUR WALLET</div>
            <div className="mp-quip-sm" style={{ marginTop: 8 }}>Your money is where you left it. This is us, not the chain.</div>
            <button className="mp-btn ghost" style={{ marginTop: 14 }} onClick={refresh} disabled={busy}>{busy ? "TRYING…" : "TRY AGAIN"}</button>
          </>
        ) : (
          <div aria-busy="true" aria-label="Loading your balance">
            <div style={{ height: 58, width: "62%", background: T.faint }} />
            <div style={{ height: 12, width: "34%", background: T.faint, marginTop: 14 }} />
          </div>
        )}
        {known && balDown && <div className="mp-err" style={{ marginTop: 10 }}>Could not refresh. Showing the last balance we read</div>}
        {known && balance.syncing != null && (
          <div style={{ marginTop: 14 }}>
            <Bar pct={balance.syncing} color={T.blue} />
            <div className="mp-note" style={{ marginTop: 6, color: T.blue }}>Catching up, {Math.floor(balance.syncing)}%. Sending opens at 100</div>
          </div>
        )}
        {known && (bal.t >= SHIELD_FLOOR_ZATS
          ? <div className="mp-note" style={{ marginTop: 10, color: T.blue }}>Some came in transparent. Shielding soon</div>
          : balance.swap_watch ? <div className="mp-note" style={{ marginTop: 10, color: T.blue }}>Waiting for your swap to land</div> : null)}
        {known && bal.pending > 0 && <div className="mp-note" style={{ marginTop: 10, color: T.blue }}>{fmtZec(bal.pending / 1e8)} ZEC confirming</div>}
      </div>
      {known && bal.t > 0 && (
        <div className="mp-grid" style={{ borderTop: "none" }}>
          <div className="mp-cell"><div className="mp-cell-key">Shielded</div><div className="mp-cell-val" style={{ color: T.teal }}>{fmtZec(bal.shielded / 1e8)}</div></div>
          <div className="mp-cell"><div className="mp-cell-key">Transparent</div><div className="mp-cell-val">{fmtZec(bal.t / 1e8)}</div></div>
        </div>
      )}
      <div className="mp-tabs">
        <button className="mp-tab sm" style={{ background: T.black, color: T.white }} onClick={() => onNav("send")}>Send</button>
        <button className="mp-tab sm" style={{ background: T.teal }} onClick={() => onNav("receive")}>Receive</button>
        <button className="mp-tab sm on" onClick={() => onNav("swap")}>Swap</button>
      </div>
      {migration && (migration.needed || migration.active) && (
        <button className="mp-action blue" style={{ width: "100%", border: "none", borderBottom: `2px solid ${T.black}`, textAlign: "left" }} onClick={() => onNav("ironwood")}>
          <span>
            <span className="mp-action-title" style={{ display: "block" }}>{migration.active ? "Moving to Ironwood" : "Move to Ironwood"}</span>
            <span className="mp-action-sub" style={{ display: "block" }}>
              {migration.active
                ? (migration.parts_total ? `${migration.parts_confirmed || 0} OF ${migration.parts_total} DONE` : "UNDER WAY")
                : `${fmtZec(migration.orchard_zats / 1e8)} ZEC IN THE OLD POOL`}
            </span>
          </span>
          <Chevron color={T.white} />
        </button>
      )}
      {usd != null && (
        <div className="mp-kv" style={{ background: T.white }}>
          <span className="mp-kv-key">ZEC price{price.updated_at ? `, ${fmtAgo(price.updated_at)}` : ""}</span>
          <span style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
            {chg != null && <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 16, color: chg >= 0 ? T.teal : T.red }}>{chg >= 0 ? "UP" : "DOWN"} {Math.abs(chg).toFixed(2)}%</span>}
            <span className="mp-kv-val">{fmtUsd(usd)}</span>
          </span>
        </div>
      )}
      <div className="mp-section">Transactions</div>
      {txDown && txs.length === 0 ? (
        <div className="mp-band" style={{ textAlign: "center" }}><span className="mp-quip">{loaded ? "Could not load these. Try again in a minute." : "Loading…"}</span></div>
      ) : !loaded ? (
        [0, 1, 2].map(i => (
          <div key={i} className="mp-row" aria-hidden="true">
            <div style={{ width: 64, height: 40, background: T.faint, flexShrink: 0 }} />
            <div style={{ flex: 1 }}><div style={{ height: 14, width: "40%", background: T.faint }} /><div style={{ height: 10, width: "70%", background: T.faint, marginTop: 7 }} /></div>
            <div style={{ height: 18, width: 64, background: T.faint }} />
          </div>
        ))
      ) : txs.length === 0 ? (
        <div className="mp-band" style={{ textAlign: "center" }}><span className="mp-quip">Tap Receive to get your first ZEC.</span></div>
      ) : shown.map((tx, i) => {
        const x = readTx(tx);
        // One transaction can pay several people, so the txid alone is not a row.
        const id = [tx.txid || "row", x.address, tx.value, x.title].join(":");
        const open = openTx === id;
        return (
          <div key={id + ":" + i} style={{ borderBottom: `2px solid ${T.black}`, background: open ? T.white : "transparent" }}>
            <button className="mp-row" style={{ border: "none" }} onClick={() => setOpenTx(open ? "" : id)} aria-expanded={open}>
              <div style={{ width: 64, height: 40, display: "flex", alignItems: "center", justifyContent: "center", background: x.failed ? T.white : x.self ? T.black : x.isIn ? T.teal : T.red, color: x.failed ? T.red : x.self ? T.white : x.isIn ? T.black : T.white, border: x.failed ? `2px solid ${T.red}` : "none", fontFamily: F.display, fontWeight: 800, fontSize: 13, letterSpacing: .5, flexShrink: 0 }} aria-hidden="true">{x.failed ? "FAILED" : x.shield ? "SHIELD" : x.self ? "SELF" : <TxArrow dir={x.isIn ? "in" : "out"} />}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: F.body, fontWeight: 600, fontSize: 15 }}>{x.title}{x.pending && <span className="mp-lbl-sm" style={{ marginLeft: 8, color: T.blue }}>Pending</span>}</div>
                {(x.memo || x.address) && !open && <div style={{ fontFamily: F.mono, fontSize: 11, lineHeight: 1.4, marginTop: 3, overflowWrap: "anywhere" }}>{x.memo ? preview(x.memo, 22) : short(x.address, 8, 5)}</div>}
              </div>
              <div style={{ textAlign: "right", flexShrink: 0 }}>
                <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 19, color: x.failed || x.self ? T.black : x.isIn ? T.teal : T.red, whiteSpace: "nowrap" }}>{fmtZec(x.zec)}</div>
                {x.when && <div className="mp-lbl-sm" style={{ marginTop: 3, letterSpacing: .5 }}>{dayLabel(x.when)}</div>}
              </div>
              <Chevron down={open} />
            </button>
            {open && (
              <div style={{ padding: "0 16px 14px 92px", display: "flex", flexDirection: "column", gap: 10 }}>
                {x.memo && <div style={{ fontFamily: F.body, fontSize: 15, lineHeight: 1.45, overflowWrap: "anywhere" }}>{x.memo}</div>}
                {x.address && <div><div className="mp-lbl-sm" style={{ color: T.blue, marginBottom: 3 }}>{x.isIn ? "At" : "To"}</div><div className="mp-mono" style={{ fontSize: 11 }}>{x.address}</div></div>}
                {tx.txid && <div><div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><span className="mp-lbl-sm" style={{ color: T.blue }}>Transaction</span><CopyLink text={tx.txid} /></div><div className="mp-mono" style={{ fontSize: 11, marginTop: 3 }}>{tx.txid}</div></div>}
              </div>
            )}
          </div>
        );
      })}
      {!showAll && txs.length > TX_FIRST && (
        <button className="mp-btn ghost" style={{ border: "none", borderBottom: `2px solid ${T.black}` }} onClick={() => setShowAll(true)}>SHOW ALL {txs.length}</button>
      )}
      {inscriptionsOn && (
        <button className="mp-action" style={{ width: "100%", border: "none", borderBottom: `2px solid ${T.black}`, textAlign: "left" }} onClick={() => onNav("inscriptions")}>
          <span className="mp-action-title">Inscriptions</span>
          <Chevron />
        </button>
      )}
      <div style={{ height: 12 }} />
    </div>
  );
}

function ReceiveScreen({ onBack, onRequest }) {
  const [addr, setAddr] = useState(null); const [err, setErr] = useState("");
  const [which, setWhich] = useState("z");
  const load = useCallback(() => {
    setErr("");
    API.getAddress().then(a => setAddr({ z: a.z_address || a.ua_address || "", t: a.t_address || "" })).catch(e => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  const value = addr ? addr[which] : "";
  return (
    <div className="mp-scroll">
      <Head title="Receive" onBack={onBack} />
      {addr && addr.t && (
        <div className="mp-tabs" role="tablist">
          <button role="tab" aria-selected={which === "z"} className={`mp-tab sm${which === "z" ? " on" : ""}`} onClick={() => setWhich("z")}>Shielded</button>
          <button role="tab" aria-selected={which === "t"} className={`mp-tab sm${which === "t" ? " on" : ""}`} onClick={() => setWhich("t")}>Transparent</button>
        </div>
      )}
      <div className="mp-band mp-band-w" style={{ textAlign: "center", paddingTop: 22, paddingBottom: 20 }}>
        {err ? <><Err msg={err} /><button className="mp-btn ghost" style={{ marginTop: 12 }} onClick={load}>TRY AGAIN</button></> : (
          <>
            <div style={{ display: "inline-block", padding: 10, border: `2px solid ${T.black}`, background: T.white, lineHeight: 0 }}>
              {value ? <QRCodeSVG value={value} size={196} /> : <div style={{ width: 196, height: 196, background: T.faint }} aria-busy="true" aria-label="Loading your address" />}
            </div>
            <div className="mp-mono" style={{ marginTop: 14, fontSize: 12, textAlign: "left", minHeight: 36 }}>{value}</div>
            {value && <div style={{ marginTop: 14 }}><CopyLink text={value} label="Copy address" /></div>}
          </>
        )}
      </div>
      {which === "t" && <div className="mp-band"><div className="mp-note">Anyone can see what arrives here. ZAIM shields it within minutes</div></div>}
      <div style={{ padding: 16 }}><button className="mp-btn ghost" onClick={onRequest}>REQUEST AMOUNT</button></div>
    </div>
  );
}

function SendScreen({ onBack }) {
  const [to, setTo] = useState(""); const [amount, setAmount] = useState(""); const [memo, setMemo] = useState("");
  const [loading, setLoading] = useState(false); const [result, setResult] = useState(null); const [error, setError] = useState("");
  const [feeBps, setFeeBps] = useState(0); const [have, setHave] = useState(null); const [usd, setUsd] = useState(null);
  const contacts = useMemo(() => Contacts.list(), []);
  // True while the amount and memo came from a pasted payment link. They were
  // meant for that link's address, so they go when the address changes.
  const [linked, setLinked] = useState(false);
  const pick = (address) => {
    if (linked) { setAmount(""); setMemo(""); setLinked(false); }
    setTo(address); setError("");
  };
  // A reload leaves the session able to read but not to spend, so the seed is
  // asked for again at the moment it is actually needed.
  const [askSeed, setAskSeed] = useState(false); const [seedForSend, setSeedForSend] = useState("");
  // The server discloses its fee; the screen repeats it BEFORE the send button.
  useEffect(() => { API.health().then(h => setFeeBps(h.fee_bps || 0)).catch(() => { }); }, []);
  useEffect(() => { API.getBalance().then(b => setHave(readBalance(b).shielded)).catch(() => { }); }, []);
  useEffect(() => { API.getPrice().then(p => setUsd(p.usd)).catch(() => { }); }, []);
  const amt = parseFloat(amount);
  const send = async () => {
    if (!to.trim()) return setError("Enter an address");
    if (!looksLikeZcashAddress(to)) return setError("That does not look like a Zcash address");
    if (!amount || !(amt > 0)) return setError("Enter an amount");
    setLoading(true); setError("");
    // What is being sent, fixed now: the form can change while it goes.
    const sendTo = to.trim(), sendAmount = amount;
    try {
      // A view-only session has no spend authority on the server, by
      // construction. The seed opens it for a 10 minute window.
      let r;
      if (viewOnly()) {
        r = await spendWithSeed([{ address: sendTo, amount: amt, memo }], "payment");
        if (!r) { setAskSeed(true); setLoading(false); return; }
      } else {
        r = await API.sendPayment(sendTo, amt, memo);
      }
      setResult({ ...r, sentTo: sendTo, sentAmount: sendAmount });
    } catch (e) { setError(e.message); }
    setLoading(false);
  };
  if (result) return (
    <div className="mp-scroll">
      <Head title="Sent" onBack={onBack} />
      <div className="mp-band-blue" style={{ padding: "40px 16px", borderBottom: `2px solid ${T.black}` }}>
        <div className="mp-big" style={{ color: T.white }}>{result.sentAmount}</div>
        <div className="mp-lbl" style={{ color: T.white, marginTop: 12 }}>ZEC on its way</div>
        {result.fee_zec > 0 && <div className="mp-lbl-sm" style={{ color: T.white, marginTop: 8 }}>App fee {Number(result.fee_zec).toFixed(6)} ZEC</div>}
      </div>
      <div className="mp-band mp-band-w">
        <div className="mp-lbl-sm" style={{ color: T.blue, marginBottom: 4 }}>To</div>
        <div className="mp-mono">{result.sentTo}</div>
      </div>
      <div style={{ padding: 16 }}><button className="mp-btn" onClick={onBack}>DONE</button></div>
    </div>
  );
  return (
    <div className="mp-scroll">
      <Head title="Send" onBack={onBack} />
      {contacts.length > 0 && (
        <div style={{ display: "flex", gap: 12, padding: "12px 16px", overflowX: "auto", borderBottom: `2px solid ${T.black}`, background: T.white, scrollbarWidth: "none" }}>
          {contacts.map((c, i) => {
            const on = sameAddr(c.address, to);
            return (
              <button key={i} onClick={() => pick(c.address)} aria-pressed={on} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", width: 56, flexShrink: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: 5 }}>
                <span style={{ outline: on ? `3px solid ${T.black}` : "none", outlineOffset: 2 }}><Avatar name={c.name} /></span>
                <span className="mp-lbl-sm" style={{ letterSpacing: .5 }}>{preview(c.name.split(" ")[0], 7)}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="mp-band" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <label>
          <div className="mp-lbl-sm" style={{ marginBottom: 6 }}>To</div>
          <input className="mp-input" value={to} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={e => {
            const uri = parseZcashUri(e.target.value.trim());
            if (uri) { setTo(uri.to); setAmount(uri.amount || ""); setMemo(uri.memo || ""); setLinked(!!(uri.amount || uri.memo)); setError(""); }
            else pick(e.target.value);
          }} placeholder="Address or zcash: link" />
        </label>
        <label>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
            <span className="mp-lbl-sm">Amount, ZEC</span>
            {have != null && <span className="mp-lbl-sm">{fmtZec(have / 1e8)} to spend</span>}
          </div>
          <input className="mp-input" type="number" inputMode="decimal" min="0" step="any" value={amount} onChange={e => { setAmount(e.target.value); setError(""); }} placeholder="0.0000" />
          {have != null && amt > have / 1e8 && <div style={{ marginTop: 6 }}><Err msg="That is more than you have" /></div>}
          {(amt > 0 && (usd != null || feeBps > 0)) && (
            <div className="mp-note" style={{ marginTop: 6 }}>
              {usd != null && fmtUsd(amt * usd)}{usd != null && feeBps > 0 && ", "}{feeBps > 0 && <span style={{ color: T.blue }}>plus a {(feeBps / 100).toFixed(2)}% app fee on top</span>}
            </div>
          )}
        </label>
        <label>
          <div className="mp-lbl-sm" style={{ marginBottom: 6 }}>Memo, optional</div>
          <input className="mp-input" value={memo} onChange={e => setMemo(e.target.value)} maxLength={400} placeholder="A note for them" />
        </label>
        {askSeed && (
          <div style={{ border: `2px solid ${T.black}`, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <LabelTip label="Seed phrase">Your seed signs this payment and opens sending for ten minutes. Then the wallet is locked again.</LabelTip>
            <textarea className="mp-input" rows={3} value={seedForSend} onChange={e => setSeedForSend(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false}
              placeholder="Your 24 words" style={{ resize: "none", fontFamily: F.mono, fontSize: 13, lineHeight: 1.6 }} />
            <button className="mp-btn" disabled={loading} onClick={() => {
              if (seedForSend.trim().split(/\s+/).length < 12) return setError("Paste your full seed phrase");
              holdSeed(seedForSend);
              setSeedForSend(""); setAskSeed(false); setError("");
              send();
            }}>SEND NOW</button>
          </div>
        )}
        <Err msg={error} />
        {!askSeed && <button className="mp-btn" onClick={send} disabled={loading}>{loading ? "SENDING…" : "SEND"}</button>}
      </div>
    </div>
  );
}

function RequestScreen({ onBack }) {
  const [amount, setAmount] = useState(""); const [memo, setMemo] = useState("");
  const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  const [current, setCurrent] = useState(null);   // the request being shown
  const [past, setPast] = useState([]);
  // The newest answer decides what is paid. One that comes back late, after a
  // newer one was asked for, is dropped.
  const asked = useRef(0);
  const loadPast = useCallback(() => {
    const mine = ++asked.current;
    API.listRequests().then(r => { if (mine === asked.current) setPast(r.requests || []); }).catch(() => { });
  }, []);
  useEffect(() => {
    loadPast();
    const t = setInterval(() => { if (!document.hidden) loadPast(); }, 30000);
    return () => clearInterval(t);
  }, [loadPast]);
  const create = async () => {
    if (!amount || !(parseFloat(amount) > 0)) return setError("Enter an amount");
    setLoading(true); setError("");
    try { const r = await API.createRequest(parseFloat(amount), memo.trim()); setCurrent(r.request); setAmount(""); setMemo(""); loadPast(); }
    catch (e) { setError(e.message); }
    setLoading(false);
  };
  // The open request follows the list, so it turns to paid while it is on screen.
  const live = current && (past.find(r => r.id === current.id) || current);
  if (live) return (
    <div className="mp-scroll">
      <Head title="Request" onBack={() => setCurrent(null)} />
      <div style={{ padding: "24px 16px", borderBottom: `2px solid ${T.black}`, background: live.paid ? T.teal : T.blue, color: live.paid ? T.black : T.white }}>
        <div className="mp-lbl" style={{ marginBottom: 8 }}>{live.paid ? "Paid" : "Asking for"}</div>
        <div className="mp-big" style={{ fontSize: 44 }}>{fmtZec(live.zec)} ZEC</div>
        {live.memo && <div style={{ fontFamily: F.body, fontSize: 15, marginTop: 10 }}>{live.memo}</div>}
      </div>
      {!live.paid && (
        <div className="mp-band mp-band-w" style={{ textAlign: "center", paddingTop: 22, paddingBottom: 20 }}>
          <div style={{ display: "inline-block", padding: 10, border: `2px solid ${T.black}`, background: T.white, lineHeight: 0 }}>
            <QRCodeSVG value={live.uri} size={196} />
          </div>
          <div style={{ marginTop: 16 }}><CopyLink text={live.uri} label="Copy link" /></div>
        </div>
      )}
      {live.paid && live.txid && (
        <div className="mp-band mp-band-w">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><span className="mp-lbl-sm" style={{ color: T.blue }}>Transaction</span><CopyLink text={live.txid} /></div>
          <div className="mp-mono" style={{ fontSize: 11, marginTop: 4 }}>{live.txid}</div>
        </div>
      )}
      <div style={{ padding: 16 }}><button className="mp-btn" onClick={() => setCurrent(null)}>DONE</button></div>
    </div>
  );
  return (
    <div className="mp-scroll">
      <Head title="Request" onBack={onBack} />
      <div className="mp-band" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <label>
          <div className="mp-lbl-sm" style={{ marginBottom: 6 }}>Amount, ZEC</div>
          <input className="mp-input" type="number" inputMode="decimal" min="0" step="any" value={amount} onChange={e => { setAmount(e.target.value); setError(""); }} placeholder="0.0000" />
        </label>
        <div>
          <LabelTip label="Note, optional">Whoever pays sees this note with the request.</LabelTip>
          <input className="mp-input" value={memo} onChange={e => setMemo(e.target.value)} maxLength={200} placeholder="What is this for" aria-label="Note, optional" />
        </div>
        <Err msg={error} />
        <button className="mp-btn" onClick={create} disabled={loading}>{loading ? "MAKING…" : "MAKE REQUEST"}</button>
      </div>
      {past.length > 0 && <>
        <div className="mp-section">Your Requests</div>
        {past.map(r => (
          <button key={r.id} className="mp-row" onClick={() => setCurrent(r)}>
            <div style={{ width: 64, height: 40, display: "flex", alignItems: "center", justifyContent: "center", background: r.paid ? T.teal : T.blue, color: r.paid ? T.black : T.white, fontFamily: F.display, fontWeight: 800, fontSize: 13, flexShrink: 0 }}>{r.paid ? "PAID" : "OPEN"}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: F.body, fontWeight: 600, fontSize: 15 }}>{fmtZec(r.zec)} ZEC</div>
              {r.memo && <div style={{ fontFamily: F.mono, fontSize: 11, lineHeight: 1.4, marginTop: 2, overflowWrap: "anywhere" }}>{preview(r.memo, 22)}</div>}
            </div>
            <div className="mp-lbl-sm" style={{ letterSpacing: .5 }}>{dayLabel(new Date(r.created * 1000))}</div>
            <Chevron />
          </button>
        ))}
      </>}
      <div style={{ height: 12 }} />
    </div>
  );
}

// ── messages ─────────────────────────────────────────────────────────────────
// A shielded memo carries no sender unless the sender writes one in. ZAIM adds
// a reply address to what it sends, so a thread is: what I sent to an address,
// and what came back naming it. A memo that names nobody belongs to no thread;
// those sit together under "No reply address" instead of being shown in every
// chat, where a stranger's payment note read as a line from a friend.
const NOBODY = "__nobody__";
const msgOrder = (m) => {
  const d = Number(m.datetime) || 0, h = Number(m.height) || 0;
  return m.txid === "pending" || (!d && !h) ? Infinity : (d || h);
};
const notNote = (m) => m.memo && !/^(zaim-vault:|zaim-sync:|ZAIM vault:|ZAIM vault returned:)/.test(m.memo);
const threadKey = (m) => (m.sent ? m.to : (m.from || NOBODY));
const msgPending = (m) => m.txid === "pending" || (!!m.status && !/^(confirmed|failed)/i.test(String(m.status)));

function MessengerScreen({ onNav }) {
  const [contacts, setContacts] = useState(Contacts.list);
  const [messages, setMessages] = useState(null); const [down, setDown] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [nn, setNn] = useState(""); const [na, setNa] = useState(""); const [err, setErr] = useState("");
  const [chain, setChain] = useState(undefined);   // undefined = not asked yet, null = nothing on chain, number = backup time
  const [syncing, setSyncing] = useState(false); const [asking, setAsking] = useState(false);
  const [toast, say] = useToast(3200);
  useEffect(() => {
    const load = () => API.getMessages()
      .then(r => { setMessages((r.messages || []).filter(notNote)); setDown(!!r.unread); })
      .catch(() => setDown(true));
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 25000);
    return () => clearInterval(t);
  }, []);
  // Pull is free (reading your own memos). Merge chain contacts into local;
  // local entries win on address collisions.
  useEffect(() => {
    API.syncPull().then(r => {
      if (!r.found) { setChain(null); return; }
      setChain(r.ts);
      const local = Contacts.list();
      const have = new Set(local.map(c => c.address));
      const incoming = (r.contacts || []).filter(c => c && c.address && c.name && !have.has(c.address));
      if (incoming.length) {
        setContacts(Contacts.save([...local, ...incoming]));
        say(`${incoming.length} contact${incoming.length > 1 ? "s" : ""} restored`);
      }
    }).catch(() => { });
  }, []);
  // Push writes the book to the chain as one transaction of encrypted memos.
  // It spends dust, so it only ever happens on an explicit, confirmed tap.
  const push = async () => {
    setAsking(false); setSyncing(true);
    try { const r = await API.syncPush(Contacts.list()); setChain(r.ts); say("Backed up"); }
    // e.message is already plain words (see api.js).
    catch (e) { say(e.message || "Could not back up. Try again", "error"); }
    setSyncing(false);
  };
  const add = () => {
    const name = nn.trim(), address = na.trim();
    if (!name || !address) return setErr("Enter a name and an address");
    if (!looksLikeZcashAddress(address)) return setErr("That does not look like a Zcash address");
    if (Contacts.has(address)) return setErr("You already have that address");
    setContacts(Contacts.add(name, address)); setShowAdd(false); setNn(""); setNa(""); setErr("");
  };
  const threads = useMemo(() => {
    const by = new Map();
    for (const m of messages || []) {
      const k = threadKey(m);
      const t = by.get(k) || { key: k, last: null, n: 0, incoming: 0 };
      t.n += 1; if (!m.sent) t.incoming += 1;
      if (!t.last || msgOrder(m) >= msgOrder(t.last)) t.last = m;
      by.set(k, t);
    }
    const rows = contacts.map(c => ({ contact: c, ...(by.get(c.address) || { last: null, n: 0 }) }));
    // People who wrote first, with a reply address, and are not saved yet.
    for (const [k, t] of by) {
      if (k === NOBODY || !t.incoming || contacts.some(c => c.address === k)) continue;
      rows.push({ contact: { name: short(k, 8, 6), address: k, unsaved: true }, ...t });
    }
    const at = (r) => (r.last ? msgOrder(r.last) : -1);
    rows.sort((a, b) => { const x = at(a), y = at(b); return x === y ? 0 : y - x; });
    const nobody = by.get(NOBODY);
    if (nobody) rows.push({ contact: { name: "No reply address", address: NOBODY, nobody: true }, ...nobody });
    return rows;
  }, [contacts, messages]);
  return (
    <div className="mp-scroll">
      <Toast msg={toast.msg} type={toast.type} />
      <Head title="Messages" right={
        <button className="mp-icon" onClick={() => { setShowAdd(!showAdd); setErr(""); }} aria-label="Add contact" aria-expanded={showAdd}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ transform: showAdd ? "rotate(45deg)" : "none" }}><path d="M12 5v14M5 12h14" stroke={T.blue} strokeWidth="2.5" strokeLinecap="round" /></svg>
        </button>
      } />
      {showAdd && (
        <div className="mp-band mp-band-w" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <input className="mp-input" value={nn} onChange={e => setNn(e.target.value)} placeholder="Name" aria-label="Name" />
          <input className="mp-input" value={na} onChange={e => setNa(e.target.value)} placeholder="Their shielded address" aria-label="Their shielded address" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          <Err msg={err} />
          <button className="mp-btn" onClick={add}>SAVE CONTACT</button>
        </div>
      )}
      {down && <div className="mp-band" style={{ background: T.redTint }}><span className="mp-err">Could not load your messages. Try again in a minute</span></div>}
      {messages !== null && threads.length === 0 && !showAdd && !down && (
        <div className="mp-band" style={{ textAlign: "center", padding: "40px 16px" }}><span className="mp-quip">Tap the plus to add someone.</span></div>
      )}
      {threads.map((t) => {
        const c = t.contact;
        return (
          <button key={c.address} onClick={() => onNav("chat", c)} className="mp-row">
            <Avatar name={c.name} unknown={c.unsaved || c.nobody} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: F.body, fontWeight: 700, fontSize: 16 }}>{c.name}</div>
              <div style={{ fontFamily: t.last ? F.body : F.mono, fontSize: t.last ? 14 : 11, lineHeight: 1.35, marginTop: 2, overflowWrap: "anywhere" }}>
                {t.last ? preview(`${t.last.sent ? "You: " : ""}${t.last.memo}`, 30) : short(c.address, 10, 6)}
              </div>
            </div>
            {t.last && whenOf(t.last) && <div className="mp-lbl-sm" style={{ letterSpacing: .5, flexShrink: 0 }}>{dayLabel(whenOf(t.last))}</div>}
            <Chevron />
          </button>
        );
      })}
      {contacts.length > 0 && chain !== undefined && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "0 16px", minHeight: 48, borderBottom: `2px solid ${T.black}`, background: T.white }}>
          {asking ? (
            <>
              <span className="mp-note">Write {contacts.length} contact{contacts.length > 1 ? "s" : ""} to the chain? About 0.001 ZEC</span>
              <span style={{ display: "flex", gap: 14 }}>
                <button className="mp-link" onClick={push}>Yes</button>
                <button className="mp-link" style={{ color: T.black }} onClick={() => setAsking(false)}>No</button>
              </span>
            </>
          ) : (
            <>
              <span className="mp-note">{chain ? `Contacts backed up ${dayLabel(new Date(chain * 1000))}` : "Contacts live on this device only"}</span>
              <button className="mp-link" onClick={() => setAsking(true)} disabled={syncing}>{syncing ? "Saving…" : "Back up"}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const DUST_ZEC = 0.0001;   // what every message carries, set by the server

function ChatScreen({ contact, onBack, onSaved }) {
  const [input, setInput] = useState(""); const [sending, setSending] = useState(false);
  const [server, setServer] = useState(null); const [local, setLocal] = useState([]);
  const [down, setDown] = useState(false);
  const [toast, say] = useToast(3500); const endRef = useRef(null);
  // undefined while the fee is being read, null when the read failed.
  const [fees, setFees] = useState(undefined);
  const [saving, setSaving] = useState(false); const [name, setName] = useState("");
  useEffect(() => { API.fees().then(setFees).catch(() => setFees(null)); }, []);
  const nobody = !!contact.nobody;
  const mine = useCallback((m) => threadKey(m) === (nobody ? NOBODY : contact.address), [contact.address, nobody]);
  const load = useCallback(() => {
    API.getMessages().then(r => {
      setDown(!!r.unread);
      if (!r.unread) setServer((r.messages || []).filter(notNote).filter(mine));
    }).catch(() => setDown(true));
  }, [mine]);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 25000);
    return () => clearInterval(t);
  }, [load]);
  // What I just sent stays on screen until the server's own list carries it.
  const messages = useMemo(() => {
    const got = [...(server || [])].sort((a, b) => { const x = msgOrder(a), y = msgOrder(b); return x === y ? 0 : x - y; });
    // Each thing the server lists stands in for one thing I sent, once: the
    // same words sent twice need two records before both stop waiting.
    const taken = new Set();
    const waiting = local.filter(l => {
      const i = got.findIndex((s, k) => !taken.has(k) && s.sent && s.memo === l.memo && (!Number(s.datetime) || Number(s.datetime) >= l.at - 300));
      if (i < 0) return true;
      taken.add(i); return false;
    });
    return [...got, ...waiting];
  }, [server, local]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages.length]);
  const feeZec = fees?.messenger_fee_enabled && fees.msg_fee_zats > 0 ? fees.msg_fee_zats / 1e8 : 0;
  const sendMsg = async () => {
    const text = input.trim();
    // No send until the price of a message is known.
    if (!text || sending || fees === undefined) return;
    // A message is a payment carrying a memo, so it needs spend authority too.
    if (viewOnly() && !canSpend()) { say("Send a payment once to unlock messages", "error"); return; }
    setSending(true);
    try {
      const r = viewOnly()
        ? await spendWithSeed([{ address: contact.address, memo: text }], "message")
        : await API.sendMessage(contact.address, text);
      setLocal(p => [...p, { memo: text, to: contact.address, txid: "pending", sent: true, at: Date.now() / 1000 }]);
      setInput("");
      if (r?.fee_zats) API.fees().then(setFees).catch(() => { });
    }
    // e.message is already plain words: api.js writes every error for people
    // (its plain(), DOWN and OFFLINE lines) and never passes engine text on.
    catch (e) { say(e.message || "Could not send. Try again", "error"); }
    setSending(false);
  };
  const save = () => {
    if (!name.trim()) return;
    Contacts.add(name.trim(), contact.address);
    setSaving(false); onSaved({ name: name.trim(), address: contact.address });
  };
  const idle = sending || !input.trim() || fees === undefined;
  return (
    <div className="mp-fill">
      <Toast msg={toast.msg} type={toast.type} />
      <div className="mp-head" style={{ position: "static" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
          <BackArrow onClick={onBack} />
          <Avatar name={contact.name} size={36} unknown={contact.unsaved || nobody} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 20, lineHeight: 1, textTransform: "uppercase" }}>{contact.name}</div>
            {!nobody && !contact.unsaved && <div style={{ fontFamily: F.mono, fontSize: 10, marginTop: 3 }}>{short(contact.address, 10, 6)}</div>}
          </div>
        </div>
        {contact.unsaved && !saving && <button className="mp-link" onClick={() => setSaving(true)}>Save</button>}
      </div>
      {saving && (
        <div className="mp-band mp-band-w" style={{ display: "flex", gap: 8 }}>
          <input className="mp-input" autoFocus value={name} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === "Enter" && save()} placeholder="Name" aria-label="Name" />
          <button className="mp-btn" style={{ width: "auto", padding: "0 18px" }} onClick={save}>SAVE</button>
        </div>
      )}
      <div className="mp-scroll" style={{ padding: 16, background: T.off }}>
        {down && <div className="mp-err" style={{ textAlign: "center", padding: "8px 0 16px" }}>Could not load this chat. Try again in a minute</div>}
        {server && messages.length === 0 && !down && <div style={{ textAlign: "center", padding: "32px 0" }}><span className="mp-quip">Say hello.</span></div>}
        {messages.map((m, i) => {
          const me = m.sent;
          const when = whenOf(m);
          const paid = Number(m.amount) > DUST_ZEC * 1.5;
          // A send that failed moved nothing: it says so, and never shows a
          // date or an amount as if it had arrived.
          const failed = /^failed/i.test(String(m.status || ""));
          const meta = failed ? "Did not send" : [msgPending(m) ? "Sending" : when ? dayLabel(when) : "", paid ? `${me ? "with" : "came with"} ${Number(m.amount)} ZEC` : ""].filter(Boolean).join(", ");
          return (
            <div key={(m.txid || "m") + i} style={{ marginBottom: 12, display: "flex", justifyContent: me ? "flex-end" : "flex-start" }}>
              <div style={{ maxWidth: "82%", padding: "10px 12px", border: `2px solid ${T.black}`, background: me ? T.blue : T.white, color: me ? T.white : T.black }}>
                <div style={{ fontFamily: F.body, fontSize: 15, lineHeight: 1.45, overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{m.memo}</div>
                {meta && <div className="mp-lbl-sm" style={{ marginTop: 6, letterSpacing: .5 }}>{meta}</div>}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      {nobody ? (
        <div className="mp-band mp-band-w" style={{ borderTop: `2px solid ${T.black}`, borderBottom: "none" }}><div className="mp-note">These came with no address to write back to</div></div>
      ) : (
        <div style={{ borderTop: `2px solid ${T.black}`, background: T.off }}>
          <div style={{ display: "flex", alignItems: "stretch" }}>
            <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === "Enter" && sendMsg()} maxLength={340} placeholder="Message" aria-label="Message" style={{ flex: 1, minWidth: 0, fontFamily: F.body, fontSize: 16, padding: "0 14px", height: 56, background: T.white, border: "none", borderRight: `2px solid ${T.black}`, color: T.black, outline: "none", borderRadius: 0 }} />
            <button onClick={sendMsg} disabled={idle} style={{ width: 60, border: "none", background: idle ? T.faint : T.blue, cursor: sending ? "wait" : "pointer", display: "flex", alignItems: "center", justifyContent: "center" }} aria-label="Send">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" stroke={idle ? T.black : "#fff"} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></svg>
            </button>
          </div>
          <div className="mp-lbl-sm" style={{ padding: "8px 14px", textAlign: "center", borderTop: `2px solid ${T.black}`, letterSpacing: 1 }}>
            {fees === undefined ? "Reading the price of a message" : fees === null ? `${DUST_ZEC.toFixed(4)} ZEC a message, plus fees` : `${(DUST_ZEC + feeZec).toFixed(feeZec ? 5 : 4)} ZEC a message, plus the network fee`}
          </div>
        </div>
      )}
    </div>
  );
}

function SettingsScreen({ onLogout, onAdmin }) {
  const [health, setHealth] = useState(undefined);
  const [seed, setSeed] = useState(null); const [showSeed, setShowSeed] = useState(false);
  const [seedLoading, setSeedLoading] = useState(false);
  const [toast, say] = useToast();
  const [fees, setFees] = useState(null);
  const [servers, setServers] = useState(null); const [mine, setMine] = useState("");
  const [switching, setSwitching] = useState("");
  useEffect(() => { API.health().then(setHealth).catch(() => setHealth(null)); }, []);
  useEffect(() => { API.fees().then(setFees).catch(() => { }); }, []);
  useEffect(() => {
    API.listServers().then(setServers).catch(() => { });
    API.getServer().then(r => setMine(r.server)).catch(() => { });
  }, []);
  const pickServer = async (url) => {
    if (url === mine || switching) return;
    setSwitching(url);
    try {
      const r = await API.setServer(url);
      setMine(r.server);
      API.health().then(setHealth).catch(() => setHealth(null));
    } catch (e) { say(e.message || "Could not change the server", "error"); }
    setSwitching("");
  };
  const seedText = !seed ? "" : typeof seed === "string" ? seed : (seed.seed || seed.raw || "");
  const revealSeed = async () => {
    if (seed) { setShowSeed(!showSeed); return; }
    setSeedLoading(true);
    try { const r = await API.getSeed(); setSeed(r); setShowSeed(true); }
    catch (e) { say("Could not get your seed. Try again", "error"); }
    setSeedLoading(false);
  };
  const online = health?.status === "ok";
  const feeOn = fees?.messenger_fee_enabled && fees.msg_fee_zats > 0;
  return (
    <div className="mp-scroll">
      <Toast msg={toast.msg} type={toast.type} />
      <Head title="Settings" />
      {health === null || (health && !online) ? (
        <div className="mp-kv" style={{ background: T.redTint }}><span className="mp-kv-key">ZAIM</span><span className="mp-kv-val" style={{ color: T.red }}>NOT ANSWERING</span></div>
      ) : null}

      <div className="mp-section">Seed Phrase</div>
      <div className="mp-band mp-band-w" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <span className="mp-note">24 words. Your only backup</span>
        <span style={{ display: "flex", gap: 14 }}>
          {showSeed && seedText && <CopyLink text={seedText} />}
          <button className="mp-link" style={{ color: showSeed ? T.signout : T.blue }} onClick={revealSeed} disabled={seedLoading}>{seedLoading ? "Getting…" : showSeed ? "Hide" : "Show"}</button>
        </span>
      </div>
      {showSeed && <SeedWords phrase={seedText} />}

      {(servers?.servers || []).length > 0 && (
        <Info label="Zcash Server">
          ZAIM reads the Zcash chain through this server. It never talks to your phone or computer, so it does not know who you are. It can see what ZAIM looks up, so pick one you trust.
        </Info>
      )}
      {(servers?.servers || []).map(s => {
        const on = s.url === mine;
        return (
          <button key={s.url} onClick={() => pickServer(s.url)} disabled={!!switching} aria-pressed={on} className="mp-row"
            style={{ cursor: switching ? "wait" : "pointer", background: on ? T.blue : T.white, color: on ? T.white : T.black }}>
            <span style={{ width: 16, height: 16, border: `2px solid ${on ? T.white : T.black}`, background: on ? T.white : "transparent", flexShrink: 0 }} aria-hidden="true" />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: "block", fontFamily: F.body, fontWeight: 600, fontSize: 15 }}>{s.label}</span>
              <span style={{ display: "block", fontFamily: F.mono, fontSize: 11, marginTop: 2 }}>{s.url.replace("https://", "")}</span>
            </span>
            {switching === s.url && <span className="mp-lbl-sm">Switching…</span>}
          </button>
        );
      })}

      <Info label="Your Keys">
        While you are signed in, our server holds your wallet so it can send for you. Sign out, or leave it for 30 minutes, and it is locked with a key made from your seed. Features, on the sign in screen, says all of it.
      </Info>
      <div className="mp-kv"><span className="mp-kv-key">Signed in</span><span className="mp-kv-val mono">Server can send</span></div>
      <div className="mp-kv"><span className="mp-kv-key">Signed out</span><span className="mp-kv-val mono">Sealed with your seed</span></div>

      {feeOn && (
        <>
          <div className="mp-section">Fees</div>
          <div className="mp-kv"><span className="mp-kv-key">ZAIM fee, each message</span><span className="mp-kv-val mono">{(fees.msg_fee_zats / 1e8).toFixed(5)} ZEC</span></div>
          {fees.lifetime_fees_zats > 0 && <div className="mp-kv"><span className="mp-kv-key">You have paid</span><span className="mp-kv-val mono">{(fees.lifetime_fees_zats / 1e8).toFixed(5)} ZEC</span></div>}
        </>
      )}
      <div style={{ padding: 16 }}><button className="mp-btn danger" onClick={onLogout}>SIGN OUT</button></div>
      <div style={{ padding: "0 16px 20px", textAlign: "center" }}>
        <span onClick={onAdmin} className="mp-lbl-sm" style={{ userSelect: "none", cursor: "default", display: "inline-block", padding: "12px 16px" }}>ZAIM {VERSION}</span>
      </div>
    </div>
  );
}

function NavBar({ active, onNav }) {
  const tabs = [
    { id: "home", icon: Prim.square, label: "Wallet" },
    { id: "messages", icon: Prim.triangle, label: "Messages" },
    { id: "ai", icon: Prim.slash, label: "AI" },
    { id: "geo", icon: Prim.circle, label: "Vaults" },
    { id: "settings", icon: Prim.diamond, label: "Settings" },
  ];
  return (
    <nav className="mp-nav" aria-label="Main">
      {tabs.map(t => (
        <button key={t.id} className={`mp-nav-tab${active === t.id ? " active" : ""}`} aria-current={active === t.id ? "page" : undefined} onClick={() => onNav(t.id)}>
          {t.icon(24, "#fff")}
          <span className="mp-nav-lbl">{t.label}</span>
        </button>
      ))}
    </nav>
  );
}

export default function ZaimApp() {
  const [authed, setAuthed] = useState(!!localStorage.getItem("zaim_token"));
  const [screen, setScreen] = useState(handoffPending() ? "handoff" : (WALK && !["log", "features"].includes(WALK) ? WALK : "home")); const [chatContact, setChatContact] = useState(null);
  const [tapCount, setTapCount] = useState(0);
  const handleLogoTap = () => { const n = tapCount + 1; setTapCount(n); if (n >= 5) { setScreen("admin"); setTapCount(0); } };
  // Recovered from sessionStorage so a refresh keeps decryption working for
  // the rest of the session without ever putting the key on disk.
  const aiStoreKey = useMemo(() => {
    try {
      const raw = sessionStorage.getItem("zaim_ai_sk");
      return raw ? Uint8Array.from(raw.split(",").map(Number)) : null;
    } catch (e) { return null; }
  }, [authed]);
  const nav = (s, d) => { if (s === "chat" && d) { setChatContact(d); setScreen("chat"); } else setScreen(s); };
  const logout = async () => {
    try { await API.logout(); } catch (e) { }  // seal server side, best effort
    forgetSeed();
    localStorage.removeItem("zaim_token"); localStorage.removeItem("zaim_user");
    localStorage.removeItem("zaim_view_only");
    try { sessionStorage.removeItem("zaim_ai_arriving"); } catch (e) { }
    setAuthed(false); setScreen("home");
  };
  const home = () => setScreen("home");
  const render = () => {
    switch (screen) {
      case "home": return <HomeScreen onNav={nav} />;
      case "send": return <SendScreen onBack={home} />;
      case "receive": return <ReceiveScreen onBack={home} onRequest={() => setScreen("request")} />;
      case "request": return <RequestScreen onBack={() => setScreen("receive")} />;
      case "swap": return <ZaimSwap onBack={home} onAnyCoin={() => setScreen("handoff")} />;
      case "handoff": return <HandoffScreen onBack={home} />;
      case "messages": return <MessengerScreen onNav={nav} />;
      case "chat": return chatContact ? <ChatScreen key={chatContact.address} contact={chatContact} onBack={() => setScreen("messages")} onSaved={setChatContact} /> : null;
      case "geo": return <ZAIMGeoVault />;
      case "ai": return <AiTab aiReady={true} storeKey={aiStoreKey} />;
      case "ironwood": return <Ironwood onBack={home} />;
      case "inscriptions": return <Inscriptions onBack={home} viewOnly={viewOnly()} />;
      case "settings": return <SettingsScreen onLogout={logout} onAdmin={handleLogoTap} />;
      case "admin": return <AdminDashboard onExit={() => setScreen("settings")} />;
      default: return <HomeScreen onNav={nav} />;
    }
  };
  const showNav = authed && !["send", "receive", "request", "swap", "handoff", "chat", "admin"].includes(screen);
  return (
    <div className="mp mp-shell">
      <style>{MAXPAIN_CSS}</style>
      <div className="mp-frame">
        {!authed
          ? <AuthScreen onAuth={() => { setAuthed(true); if (handoffPending()) setScreen("handoff"); }} />
          : <>{render()}{showNav && <NavBar active={screen} onNav={nav} />}</>}
      </div>
    </div>
  );
}
