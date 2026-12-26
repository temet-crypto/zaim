import { useState, useEffect, useCallback } from "react";
import { T, F } from "./styles/maxpain.js";

// Ops panel, reachable by five taps on the version line in Settings. Strictly
// read plus one lever: seal every wallet. The escrow seed is read on the box.
// There are no accounts to administer; the seed is the account.

const API = "/api";
const ADMIN_TOKEN_KEY = "zaim_admin_token";
const TABS = ["Stats", "Vaults", "Sessions", "Escrow"];

// Every pool the escrow can hold confirmed money in. Ironwood is where new
// shielded funds land, so leaving it out showed a funded escrow as empty.
const held = (b) => ["ironwood", "orchard", "sapling", "transparent"]
  .reduce((n, pool) => n + (Number((b || {})[`confirmed_${pool}_balance`]) || 0), 0);

export default function AdminDashboard({ onExit }) {
  const [token, setToken] = useState(() => localStorage.getItem(ADMIN_TOKEN_KEY) || "");
  const [input, setInput] = useState("");
  const [authed, setAuthed] = useState(false);
  const [authError, setAuthError] = useState("");
  // The test copy can open on a named tab, with Seal all already pressed once,
  // so those states can be drawn. Development only.
  const walk = import.meta.env.DEV ? new URLSearchParams(location.search) : null;
  const [tab, setTab] = useState(TABS.includes(walk?.get("tab")) ? walk.get("tab") : "Stats");
  const [stats, setStats] = useState(null);
  const [vaults, setVaults] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [escrow, setEscrow] = useState(null);
  const [msg, setMsg] = useState("");
  const [sure, setSure] = useState(walk?.get("sure") === "1");   // second press on Seal all

  const headers = { "X-Admin-Token": token };
  const say = (m) => { setMsg(m); setTimeout(() => setMsg(""), 3000); };

  const fetchStats = useCallback(async () => { const r = await fetch(`${API}/admin/stats`, { headers }); if (r.ok) setStats(await r.json()); }, [token]);
  const fetchVaults = useCallback(async () => { const r = await fetch(`${API}/admin/geovaults`, { headers }); if (r.ok) setVaults((await r.json()).geovaults || []); }, [token]);
  const fetchSessions = useCallback(async () => { const r = await fetch(`${API}/admin/sessions`, { headers }); if (r.ok) setSessions((await r.json()).sessions || []); }, [token]);
  const fetchEscrow = useCallback(async () => { const r = await fetch(`${API}/admin/escrow`, { headers }); if (r.ok) setEscrow(await r.json()); }, [token]);

  const tryAuth = async () => {
    setAuthError("");
    const r = await fetch(`${API}/admin/stats`, { headers: { "X-Admin-Token": input } });
    if (r.ok) { setToken(input); localStorage.setItem(ADMIN_TOKEN_KEY, input); setAuthed(true); }
    else setAuthError(r.status === 403 || r.status === 401 ? "Wrong password" : "ZAIM is not answering right now");
  };

  useEffect(() => { if (token) fetch(`${API}/admin/stats`, { headers }).then(r => { if (r.ok) setAuthed(true); }); }, []);
  useEffect(() => {
    if (!authed) return;
    fetchStats();
    if (tab === "Vaults") fetchVaults();
    if (tab === "Sessions") fetchSessions();
    if (tab === "Escrow") fetchEscrow();
  }, [authed, tab]);

  const sealAll = async () => {
    if (!sure) { setSure(true); return; }
    setSure(false);
    const r = await fetch(`${API}/admin/seal_all`, { method: "POST", headers });
    if (r.ok) { const d = await r.json(); say(`Sealed ${d.sealed.length}, plaintext left ${d.left_plaintext.length}`); fetchStats(); }
    else say("Seal failed");
  };
  // The escrow seed is not served over the network, on purpose (see the route
  // in api/main.py). It is read on the box, once, and written down offline.
  const logout = () => { localStorage.removeItem(ADMIN_TOKEN_KEY); setToken(""); setAuthed(false); setInput(""); };

  if (!authed) return (
    <div className="mp-scroll">
      <div className="mp-band-blue" style={{ padding: "36px 16px", borderBottom: `2px solid ${T.black}` }}>
        <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 52, lineHeight: .95, letterSpacing: -2, color: T.white, textTransform: "uppercase" }}>ZAIM<br />ADMIN</div>
      </div>
      <div className="mp-band" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="mp-lbl-sm">ADMIN PASSWORD</div>
        <input className="mp-input" type="password" placeholder="Password" value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === "Enter" && tryAuth()} />
        {authError && <div className="mp-err" role="alert">{authError}</div>}
        <button className="mp-btn" onClick={tryAuth}>ENTER</button>
        {onExit && <button className="mp-btn ghost" onClick={onExit}>BACK</button>}
      </div>
    </div>
  );

  const StatCell = ({ label, value }) => (
    <div className="mp-cell"><div className="mp-cell-key">{label}</div><div className="mp-cell-val" style={{ fontSize: 32, overflowWrap: "anywhere" }}>{value ?? ""}</div></div>
  );
  const fmtT = (ts) => ts ? new Date(ts * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "no time";

  return (
    <div className="mp-scroll">
      <div className="mp-head" style={{ position: "static" }}>
        <div className="mp-title">Admin</div>
        <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
          {msg && <span className="mp-lbl-sm" role="status">{msg}</span>}
          <button className="mp-link" onClick={logout}>Sign out</button>
          {onExit && <button className="mp-link" onClick={onExit} style={{ color: T.black }}>Exit</button>}
        </div>
      </div>
      <div className="mp-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`mp-tab sm${tab === t ? " on" : ""}`} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>

      {tab === "Stats" && stats && (<>
        <div className="mp-grid">
          <StatCell label="Open Wallets" value={Array.isArray(stats.wallets_active) ? stats.wallets_active.length : stats.wallets_active} />
          <StatCell label="Sealed" value={stats.wallets_sealed} />
          <StatCell label="Sessions" value={stats.active_sessions} />
          <StatCell label="Swaps Open" value={stats.swaps_open} />
        </div>
        <div style={{ padding: 16 }}>
          <button className="mp-btn danger" onClick={sealAll} onBlur={() => setSure(false)}>{sure ? "SEAL NOW" : "SEAL ALL"}</button>
        </div>
        <div style={{ padding: "0 16px 16px", textAlign: "center" }}>
          <span className="mp-note">{sure ? "Everyone signs in again with their seed" : "Locks every open wallet and signs everyone out"}</span>
        </div>
      </>)}

      {tab === "Vaults" && (<>
        {vaults.length > 1 && <div className="mp-band mp-band-w"><span className="mp-note">{vaults.length} vaults in all</span></div>}
        {vaults.length === 0 && <div className="mp-band" style={{ textAlign: "center" }}><span className="mp-quip">No vaults yet.</span></div>}
        {vaults.map(v => (
          <div key={v.id} className="mp-band" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 20, textTransform: "uppercase" }}>{v.label}</span>
              <span className="mp-tag teal">{v.zec} ZEC</span>
              <span className="mp-tag blue">{v.status}</span>
              {v.gated && <span className="mp-tag">GATED</span>}
              {v.status === "review" && <span className="mp-tag red">NEEDS A HUMAN</span>}
            </div>
            <div style={{ fontFamily: F.mono, fontSize: 11, lineHeight: 1.5 }}>{v.lat.toFixed(4)}, {v.lng.toFixed(4)}, within {v.radius} m. {fmtT(v.opens_at)} to {fmtT(v.closes_at)}. {v.attempts} tries</div>
            <div style={{ fontFamily: F.mono, fontSize: 10, wordBreak: "break-all" }}>
              {v.fund_txid && <>FUND {v.fund_txid}<br /></>}
              {v.claim_txid && <>CLAIM {v.claim_txid}<br /></>}
              {v.refund_txid && <>REFUND {v.refund_txid}</>}
            </div>
          </div>
        ))}
      </>)}

      {tab === "Sessions" && (<>
        {sessions.length === 0 && <div className="mp-band" style={{ textAlign: "center" }}><span className="mp-quip">Nobody is signed in.</span></div>}
        {sessions.map((s, i) => (
          <div key={i} className="mp-kv">
            <span className="mp-kv-key" style={{ color: T.blue }}>{s.session_id}</span>
            <span style={{ fontFamily: F.mono, fontSize: 11 }}>{s.wallet_name}</span>
            <span style={{ fontFamily: F.mono, fontSize: 10 }}>{s.created?.slice(0, 16).replace("T", " ")}</span>
          </div>
        ))}
      </>)}

      {tab === "Escrow" && (<>
        {!escrow ? <div className="mp-band"><span className="mp-quip">Loading…</span></div> : (<>
          <div className="mp-grid">
            <StatCell label="Owed To Vaults" value={`${escrow.owed_zec} ZEC`} />
            <StatCell label="Confirmed Held" value={(escrow.balance || {}).error ? "Unread" : `${held(escrow.balance) / 1e8} ZEC`} />
          </div>
          <div className="mp-band mp-band-w">
            <div className="mp-lbl-sm" style={{ marginBottom: 6, color: T.blue }}>ESCROW ADDRESS</div>
            <div className="mp-mono">{escrow.address || "No address yet"}</div>
            <div className="mp-lbl-sm" style={{ margin: "12px 0 6px", color: T.blue }}>VAULTS BY STATUS</div>
            <div className="mp-mono" style={{ wordBreak: "normal" }}>{Object.entries(escrow.vaults || {}).map(([k, n]) => `${n} ${k}`).join(", ") || "none"}</div>
          </div>
          <div className="mp-band" style={{ background: T.redTint }}>
            <div className="mp-note">The escrow seed is the only way back if this box dies. It is read on the box, never here</div>
          </div>
        </>)}
      </>)}
      <div style={{ height: 20 }} />
    </div>
  );
}
