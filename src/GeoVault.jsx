import { useState, useEffect } from "react";
import { T, F } from "./styles/maxpain.js";
import { apiGet, apiPost } from "./api.js";
import { Head, Chevron, Err, Toast, useToast } from "./ui.jsx";

// ── time helpers ─────────────────────────────────────────────────────────────
function parseT(str) { return str ? new Date(str) : null; }
function getTimeState(start, end, now) {
  if (!start || !end) return "active";
  const s = parseT(start), e = parseT(end);
  if (now < s) return "pending";
  if (now > e) return "expired";
  return "active";
}
function msUntil(target, now) { return Math.max(0, parseT(target) - now); }
function fmtCountdown(ms) {
  const totalSec = Math.floor(Math.max(0, ms) / 1000);
  const d = Math.floor(totalSec / 86400), h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60), s = totalSec % 60;
  return { d: String(d).padStart(2, "0"), h: String(h).padStart(2, "0"), m: String(m).padStart(2, "0"), s: String(s).padStart(2, "0") };
}
function windowPct(start, end, now) {
  const s = parseT(start), e = parseT(end);
  if (!s || !e || now < s) return 0;
  if (now > e) return 100;
  return Math.round(((now - s) / (e - s)) * 100);
}
function fmtDate(str) {
  if (!str) return "";
  return parseT(str).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
const fmtLeft = (p) => `${p.d !== "00" ? Number(p.d) + "d " : ""}${Number(p.h)}h ${Number(p.m)}m`;
const fmtDist = (m) => (m >= 1000 ? (m / 1000).toFixed(1) + " km" : m + " m");

const API = { get: apiGet, post: apiPost };

const STATE_META = {
  active: { bg: T.teal, fg: T.black, t: "LIVE" },
  pending: { bg: T.blue, fg: T.white, t: "SOON" },
  expired: { bg: T.black, fg: T.white, t: "CLOSED" },
};

function Countdown({ ms, label }) {
  const p = fmtCountdown(ms);
  const units = p.d !== "00" ? [["DAYS", p.d], ["HRS", p.h], ["MIN", p.m], ["SEC", p.s]] : [["HRS", p.h], ["MIN", p.m], ["SEC", p.s]];
  return (
    <div>
      <div className="mp-lbl-sm" style={{ marginBottom: 8 }}>{label}</div>
      <div style={{ display: "flex", gap: 6 }}>
        {units.map(([u, v]) => (
          <div key={u} style={{ border: `2px solid ${T.black}`, padding: "6px 8px", minWidth: 52, textAlign: "center", background: T.off }}>
            <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 34, lineHeight: 1, letterSpacing: -1 }}>{v}</div>
            <div className="mp-lbl-sm" style={{ marginTop: 3, letterSpacing: 1 }}>{u}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TimeWindowBar({ vault, now }) {
  const state = getTimeState(vault.timeStart, vault.timeEnd, now);
  const pct = windowPct(vault.timeStart, vault.timeEnd, now);
  const msEnd = msUntil(vault.timeEnd, now), msStart = msUntil(vault.timeStart, now);
  const fill = state === "active" ? T.teal : state === "pending" ? T.blue : T.black;
  return (
    <div>
      <div style={{ height: 14, border: `2px solid ${T.black}`, background: T.blueTint, overflow: "hidden" }} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ height: "100%", width: `${pct}%`, background: fill }} />
      </div>
      <div className="mp-lbl-sm" style={{ display: "flex", justifyContent: "space-between", marginTop: 6, letterSpacing: .5 }}>
        <span>{fmtDate(vault.timeStart)}</span><span>{fmtDate(vault.timeEnd)}</span>
      </div>
      <div style={{ marginTop: 14 }}>
        {state === "active" && msEnd > 0 && <Countdown ms={msEnd} label="Closes in" />}
        {state === "pending" && <Countdown ms={msStart} label="Opens in" />}
      </div>
    </div>
  );
}

const Tag = ({ bg, fg, children }) => (
  <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 14, letterSpacing: .5, color: fg, background: bg, padding: "3px 9px", textTransform: "uppercase", whiteSpace: "nowrap", flexShrink: 0 }}>{children}</span>
);
const Badge = ({ state }) => { const s = STATE_META[state] || STATE_META.active; return <Tag bg={s.bg} fg={s.fg}>{s.t}</Tag>; };

// Server statuses that override the time badge. "armed" is the normal case and
// falls through to the window badge, because then the clock is the whole story.
const SERVER_TAG = {
  funding: { bg: T.blue, fg: T.white, t: "FUNDING" },
  claiming: { bg: T.blue, fg: T.white, t: "PAYING OUT" },
  claimed: { bg: T.black, fg: T.white, t: "OPENED" },
  refunding: { bg: T.blue, fg: T.white, t: "RETURNING" },
  expired: { bg: T.black, fg: T.white, t: "RETURNED" },
  cancelled: { bg: T.black, fg: T.white, t: "CANCELLED" },
  unfunded: { bg: T.red, fg: T.white, t: "UNFUNDED" },
  review: { bg: T.red, fg: T.white, t: "CHECKING" },
};

function VaultCard({ vault, now, onClick, onCancel, busy }) {
  const [asking, setAsking] = useState(false);
  const st = vault.status || "armed";
  const tag = SERVER_TAG[st];
  const state = getTimeState(vault.timeStart, vault.timeEnd, now);
  const isActive = state === "active", isPending = state === "pending", isExpired = state === "expired";
  const pct = windowPct(vault.timeStart, vault.timeEnd, now);
  const p = fmtCountdown(isActive ? msUntil(vault.timeEnd, now) : msUntil(vault.timeStart, now));
  const fill = isActive ? T.teal : isPending ? T.blue : T.black;
  // Only what is over fades. A vault that needs someone (checking, unfunded)
  // or is still moving stays at full strength.
  const dead = ["claimed", "expired", "cancelled"].includes(st);
  const openable = st === "armed" && !isExpired;
  const line =
    st === "funding" ? "Waiting for your payment to land"
      : st === "claimed" ? (vault.claimed_by_me ? "You opened this one" : "Someone in range opened it")
        : st === "expired" ? "Nobody came. Your ZEC came back"
          : st === "cancelled" ? "Pulled back. Your ZEC came back"
            : st === "unfunded" ? "Your payment never arrived"
              : st === "review" ? "A payment needs checking. We are on it"
                : st === "claiming" ? "Paying out now"
                  : st === "refunding" ? "Sending your ZEC back"
                    : isActive ? `Closes in ${fmtLeft(p)}`
                      : isPending ? `Opens in ${fmtLeft(p)}`
                        : "Window closed. Sending your ZEC back";
  const Body = openable ? "button" : "div";
  return (
    <div style={{ borderBottom: `2px solid ${T.black}`, background: T.white, opacity: dead ? .6 : 1 }}>
      <Body onClick={openable ? () => onClick(vault) : undefined} style={{ display: "block", width: "100%", textAlign: "left", padding: 16, background: "none", border: "none", color: "inherit", font: "inherit", cursor: openable ? "pointer" : "default" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10, gap: 10 }}>
          <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 22, lineHeight: 1, textTransform: "uppercase", minWidth: 0, overflowWrap: "anywhere" }}>{vault.label || "Vault"}</div>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {tag ? <Tag bg={tag.bg} fg={tag.fg}>{tag.t}</Tag> : <Badge state={state} />}
            {openable && <Chevron />}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
          <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 22, color: T.teal, letterSpacing: -.5 }}>{vault.zec} ZEC</span>
          <span className="mp-lbl-sm" style={{ letterSpacing: .5 }}>
            {[vault.distance_m != null ? `${fmtDist(vault.distance_m)} away` : `within ${vault.radius} m`, vault.has_message ? "with a note" : "", vault.gated ? "one wallet only" : ""].filter(Boolean).join(", ")}
          </span>
        </div>
        {st === "armed" && (
          <div style={{ height: 8, border: `2px solid ${T.black}`, background: T.blueTint, overflow: "hidden", marginBottom: 8 }}>
            <div style={{ height: "100%", width: `${pct}%`, background: fill }} />
          </div>
        )}
        <div className={st === "review" || st === "unfunded" ? "mp-err" : "mp-note"}>{line}</div>
      </Body>
      {onCancel && vault.mine && st === "armed" && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "0 16px", minHeight: 48, borderTop: `2px solid ${T.black}`, background: T.off }}>
          {asking ? (
            <>
              <span className="mp-note">Pull it back and refund {vault.zec} ZEC?</span>
              <span style={{ display: "flex", gap: 14 }}>
                <button className="mp-link" style={{ color: T.signout }} onClick={() => { setAsking(false); onCancel(vault.id); }}>Yes</button>
                <button className="mp-link" style={{ color: T.black }} onClick={() => setAsking(false)}>No</button>
              </span>
            </>
          ) : (
            <>
              <span className="mp-note">{fmtDate(vault.timeStart)} to {fmtDate(vault.timeEnd)}</span>
              <button className="mp-link" style={{ color: T.signout }} disabled={busy} onClick={() => setAsking(true)}>{busy ? "Refunding…" : "Cancel"}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PseudoMap({ vaults, now, onSelect }) {
  // Spread pins over the bounding box of what is actually shown. A fixed world
  // projection put every local drop on the same pixel, which made the map a
  // decoration instead of a picker.
  const lats = vaults.map(v => v.lat), lngs = vaults.map(v => v.lng);
  const span = (min, max) => (max - min) || 1;
  const [latMin, latMax] = [Math.min(...lats), Math.max(...lats)];
  const [lngMin, lngMax] = [Math.min(...lngs), Math.max(...lngs)];
  const pos = (v) => vaults.length === 1
    ? { x: 50, y: 50 }
    : { x: 12 + 76 * ((v.lng - lngMin) / span(lngMin, lngMax)), y: 16 + 68 * ((latMax - v.lat) / span(latMin, latMax)) };
  return (
    // The grid is the box's own background, so nothing drawn on the map (a pin,
    // its number) ever sits on top of another element's lines.
    <div style={{ width: "100%", height: 200, border: `2px solid ${T.black}`, position: "relative", overflow: "hidden", backgroundColor: T.white,
      backgroundImage: `repeating-linear-gradient(0deg, ${T.faint} 0 1px, transparent 1px 28px), repeating-linear-gradient(90deg, ${T.faint} 0 1px, transparent 1px 32px)` }}>
      {vaults.map(v => {
        const state = getTimeState(v.timeStart, v.timeEnd, now);
        const s = STATE_META[state] || STATE_META.active;
        const p = pos(v);
        return (
          <button key={v.id} onClick={() => state !== "expired" && onSelect(v)} aria-label={`${v.label || "Vault"}, ${v.zec} ZEC`}
            style={{ position: "absolute", left: `${p.x}%`, top: `${p.y}%`, transform: "translate(-50%,-50%)", width: 44, height: 44, background: "none", border: "none", padding: 0, cursor: state !== "expired" ? "pointer" : "default", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3 }}>
            <span style={{ width: 16, height: 16, background: s.bg, border: `2px solid ${T.black}`, transform: "rotate(45deg)" }} />
            <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 13, lineHeight: 1, background: T.white, padding: "0 3px" }}>{Number(v.zec)}</span>
          </button>
        );
      })}
    </div>
  );
}

const RESERVE_ZEC = 0.0003;   // matches PAYOUT_RESERVE server side: covers the payout or refund fee
const STEPS = ["Where", "When", "What", "Who"];

function CreateVault({ onBack, onCreate }) {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState({ label: "", lat: "", lng: "", radius: 50, zec: "", message: "", timeStart: "", timeEnd: "", walletMode: "any", wallet: "" });
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState("");
  const up = (k, v) => { setForm(f => ({ ...f, [k]: v })); setErr(""); };
  // Each step answers for itself before the next one opens, so a missing place
  // is caught on the screen that asks for it and not three screens later.
  const check = (n) => {
    const lat = parseFloat(form.lat), lng = parseFloat(form.lng);
    if (n === 0 && (isNaN(lat) || isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)) return "Set the place first";
    if (n === 1 && (!form.timeStart || !form.timeEnd)) return "Set when it opens and closes";
    if (n === 1 && new Date(form.timeEnd) <= new Date(form.timeStart)) return "It has to close after it opens";
    if (n === 1 && new Date(form.timeEnd) <= new Date()) return "The closing time has passed";
    if (n === 2 && !(parseFloat(form.zec) > 0)) return "Set the ZEC amount";
    if (n === 2 && form.message.length > 400) return "Keep the note under 400 letters";
    if (n === 3 && form.walletMode === "specific" && !form.wallet.trim()) return "Enter their wallet address";
    return "";
  };
  const next = async () => {
    const bad = check(step);
    if (bad) return setErr(bad);
    setErr("");
    if (step < STEPS.length - 1) return setStep(step + 1);
    setSubmitting(true);
    try { await onCreate(form); }
    catch (e) { setErr(e.message || "Could not make the vault"); setSubmitting(false); }
  };
  const locate = () => {
    if (!navigator.geolocation) return setErr("This device has no GPS");
    setLocating(true); setErr("");
    navigator.geolocation.getCurrentPosition(
      pos => { setForm(f => ({ ...f, lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) })); setLocating(false); },
      e => { setErr(e.code === 1 ? "Location is switched off for this site. Turn it on in your browser" : "Could not find you. Try again outdoors"); setLocating(false); },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };
  const durMs = form.timeStart && form.timeEnd ? parseT(form.timeEnd) - parseT(form.timeStart) : 0;
  const zec = parseFloat(form.zec);
  const Lbl = ({ children }) => <div className="mp-lbl-sm" style={{ marginBottom: 6 }}>{children}</div>;
  return (
    <div className="mp-fill">
      <Head title="New Vault" onBack={onBack} />
      <div className="mp-tabs">
        {STEPS.map((s, i) => (
          <button key={s} className="mp-tab sm" disabled={i > step} onClick={() => { setErr(""); setStep(i); }} aria-current={i === step ? "step" : undefined}
            style={{ background: i === step ? T.blue : i < step ? T.teal : T.off, color: i === step ? T.white : T.black, cursor: i <= step ? "pointer" : "default", opacity: 1 }}>{i + 1}. {s}</button>
        ))}
      </div>
      <div className="mp-scroll" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 16 }}>
        {step === 0 && <>
          <label><Lbl>Name</Lbl><input className="mp-input" placeholder="Tokyo Drop" value={form.label} onChange={e => up("label", e.target.value)} maxLength={40} /></label>
          <div>
            <Lbl>Place</Lbl>
            <button type="button" className="mp-btn blue" onClick={locate} disabled={locating}>{locating ? "FINDING YOU…" : form.lat ? "USE HERE AGAIN" : "USE HERE"}</button>
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <input className="mp-input" inputMode="decimal" placeholder="Latitude" aria-label="Latitude" value={form.lat} onChange={e => up("lat", e.target.value)} />
              <input className="mp-input" inputMode="decimal" placeholder="Longitude" aria-label="Longitude" value={form.lng} onChange={e => up("lng", e.target.value)} />
            </div>
          </div>
          <label>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><Lbl>Opens within</Lbl><span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 26 }}>{form.radius} m</span></div>
            <input type="range" min={10} max={500} step={10} value={form.radius} onChange={e => up("radius", +e.target.value)} style={{ width: "100%", height: 44, accentColor: T.blue }} />
          </label>
        </>}
        {step === 1 && <>
          <label><Lbl>Opens</Lbl><input type="datetime-local" className="mp-input" style={{ colorScheme: "light" }} value={form.timeStart} onChange={e => up("timeStart", e.target.value)} /></label>
          <label><Lbl>Closes</Lbl><input type="datetime-local" className="mp-input" style={{ colorScheme: "light" }} value={form.timeEnd} onChange={e => up("timeEnd", e.target.value)} /></label>
          {durMs > 0 && (
            <div style={{ border: `2px solid ${T.black}`, background: T.white, padding: 14 }}>
              <Lbl>Open for</Lbl>
              <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 30, letterSpacing: -1 }}>{fmtLeft(fmtCountdown(durMs))}</div>
            </div>
          )}
        </>}
        {step === 2 && <>
          <label><Lbl>ZEC inside</Lbl><input className="mp-input" inputMode="decimal" placeholder="0.0000" value={form.zec} onChange={e => up("zec", e.target.value)} /></label>
          <label>
            <div style={{ display: "flex", justifyContent: "space-between" }}><Lbl>Note, optional</Lbl><span className="mp-lbl-sm" style={{ color: form.message.length > 380 ? T.red : T.black }}>{400 - form.message.length} left</span></div>
            <textarea className="mp-input" style={{ resize: "none", height: 88, lineHeight: 1.5 }} placeholder="They read it when they open the vault" value={form.message} onChange={e => up("message", e.target.value)} />
          </label>
          {zec > 0 && (
            <div className="mp-grid">
              <div className="mp-cell" style={{ background: T.white }}><div className="mp-cell-key">You pay now</div><div className="mp-cell-val">{(zec + RESERVE_ZEC).toFixed(4)}</div></div>
              <div className="mp-cell" style={{ background: T.white }}><div className="mp-cell-key">Back if nobody comes</div><div className="mp-cell-val" style={{ color: T.teal }}>{zec.toFixed(4)}</div></div>
            </div>
          )}
          {zec > 0 && <div className="mp-note">The other {RESERVE_ZEC.toFixed(4)} ZEC pays the network to send it on, or back</div>}
        </>}
        {step === 3 && <>
          <div role="radiogroup" aria-label="Who can open it" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {[{ val: "any", label: "Anyone who gets there" }, { val: "specific", label: "One wallet only" }].map(opt => {
              const on = form.walletMode === opt.val;
              return (
                <button key={opt.val} role="radio" aria-checked={on} onClick={() => up("walletMode", opt.val)} style={{ display: "flex", alignItems: "center", gap: 12, cursor: "pointer", background: on ? T.blueTint : T.white, border: `2px solid ${T.black}`, padding: "0 14px", minHeight: 52, textAlign: "left", font: "inherit", color: "inherit" }}>
                  <span style={{ width: 16, height: 16, border: `2px solid ${T.black}`, background: on ? T.blue : "transparent", flexShrink: 0 }} aria-hidden="true" />
                  <span style={{ fontFamily: F.body, fontWeight: 600, fontSize: 15 }}>{opt.label}</span>
                </button>
              );
            })}
          </div>
          {form.walletMode === "specific" && <label><Lbl>Their wallet address</Lbl><input className="mp-input" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="zs1…" value={form.wallet} onChange={e => up("wallet", e.target.value)} /></label>}
          <div style={{ border: `2px solid ${T.black}`, background: T.white }}>
            <div style={{ padding: 14, borderBottom: `2px solid ${T.black}` }}>
              <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 22, textTransform: "uppercase", lineHeight: 1, overflowWrap: "anywhere" }}>{form.label || "Vault"}</div>
              <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 30, color: T.teal, letterSpacing: -1, marginTop: 8 }}>{zec.toFixed(4)} ZEC</div>
            </div>
            {[["Place", `${(+form.lat).toFixed(4)}, ${(+form.lng).toFixed(4)}, within ${form.radius} m`], ["Opens", fmtDate(form.timeStart)], ["Closes", fmtDate(form.timeEnd)], ...(form.message ? [["Note", form.message]] : [])].map(([k, v]) => (
              <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 14, padding: "10px 14px", borderBottom: `2px solid ${T.black}` }}>
                <span className="mp-lbl-sm" style={{ paddingTop: 2 }}>{k}</span><span style={{ fontFamily: F.mono, fontSize: 12, textAlign: "right", overflowWrap: "anywhere", minWidth: 0 }}>{v}</span>
              </div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", gap: 14, padding: "10px 14px" }}>
              <span className="mp-lbl-sm" style={{ paddingTop: 2 }}>You pay now</span><span style={{ fontFamily: F.mono, fontSize: 12 }}>{(zec + RESERVE_ZEC).toFixed(4)} ZEC</span>
            </div>
          </div>
        </>}
        <Err msg={err} />
      </div>
      <div style={{ display: "flex", borderTop: `2px solid ${T.black}` }}>
        {step > 0 && <button className="mp-btn ghost" style={{ flex: 1, border: "none", borderRight: `2px solid ${T.black}` }} onClick={() => { setErr(""); setStep(s => s - 1); }} disabled={submitting}>BACK</button>}
        <button className="mp-btn blue" style={{ flex: 2, border: "none" }} disabled={submitting} onClick={next}>
          {step < STEPS.length - 1 ? "NEXT" : submitting ? "PAYING IN…" : "DROP IT"}
        </button>
      </div>
    </div>
  );
}

function UnlockScreen({ vault, now, onBack, onChanged }) {
  const state = getTimeState(vault.timeStart, vault.timeEnd, now);
  const [phase, setPhase] = useState(state === "active" ? "scanning" : state);
  const [gpsError, setGpsError] = useState("");
  const [userDist, setUserDist] = useState(null);
  const [fix, setFix] = useState(null);          // the coordinates we will submit
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState("");
  const [payout, setPayout] = useState(null);    // { zec, txid, message } from the server
  // The check below is a courtesy so the UI can say how far off you are. The
  // claim endpoint runs the same math server side and that run is the one that
  // counts, so this one uses the server's rule exactly: accuracy earns slack,
  // never more than the radius, and no accuracy earns none.
  const claim = async () => {
    if (!fix) return;
    setClaiming(true); setClaimError("");
    try {
      const r = await API.post(`/geovault/${vault.id}/claim`, { lat: fix.lat, lng: fix.lng, accuracy: fix.acc });
      setPayout(r);
      setPhase("unlocked");
      onChanged && onChanged();
    } catch (e) {
      setClaimError(e.message);
    }
    setClaiming(false);
  };
  // The window opens and closes while this screen is up. Follow it, or a vault
  // that said SOON would never start looking for you, and a closed one would
  // still offer OPEN.
  useEffect(() => {
    if (state === "active" && phase === "pending") setPhase("scanning");
    if (state === "expired" && phase !== "unlocked" && phase !== "expired") setPhase("expired");
  }, [state]);
  useEffect(() => {
    if (phase !== "scanning" || state !== "active") return;
    if (!navigator.geolocation) { setGpsError("This device has no GPS"); setPhase("error"); return; }
    const opts = { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 };
    const onSuccess = (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      const R = 6371000;
      const dLat = (vault.lat - latitude) * Math.PI / 180, dLon = (vault.lng - longitude) * Math.PI / 180;
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(latitude * Math.PI / 180) * Math.cos(vault.lat * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
      const dist = Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
      const acc = Math.max(0, Math.round(accuracy || 0));
      // the server turns down a fix vaguer than 300 m, so say so here first
      if (acc > 300) { setGpsError(`Your GPS is off by up to ${fmtDist(acc)}. Try outdoors`); setPhase("error"); return; }
      setUserDist(dist);
      setFix({ lat: latitude, lng: longitude, acc });
      setPhase(dist <= vault.radius + Math.min(acc, vault.radius) ? "near" : "far");
    };
    const onError = (err) => {
      if (err.code === 1) setGpsError("Location is switched off for this site. Turn it on in your browser");
      else if (err.code === 2) setGpsError("No GPS signal. Try outdoors");
      else setGpsError("Finding you took too long");
      setPhase("error");
    };
    navigator.geolocation.getCurrentPosition(onSuccess, onError, opts);
  }, [phase]);
  const M = state === "expired" ? { c: T.black, bg: T.off, t: "Closed", s: `Closed ${fmtDate(vault.timeEnd)}` }
    : state === "pending" ? { c: T.blue, bg: T.blueTint, t: "Not Open Yet", s: `Be within ${vault.radius} m when it opens` }
      : ({
        scanning: { c: T.blue, bg: T.blueTint, t: "Finding You", s: "" },
        near: { c: T.teal, bg: T.tealTint, t: "In Range", s: userDist !== null ? `${fmtDist(userDist)} away` : "" },
        far: { c: T.red, bg: T.redTint, t: "Too Far", s: userDist !== null ? `${fmtDist(userDist)} away. Get within ${vault.radius} m` : "" },
        error: { c: T.red, bg: T.redTint, t: "Cannot Find You", s: gpsError },
        unlocked: { c: T.teal, bg: T.tealTint, t: "Opened", s: payout ? `${Number(payout.zec).toFixed(4)} ZEC is on its way to your wallet` : "" },
      }[phase] || { c: T.blue, bg: T.blueTint, t: "", s: "" });
  return (
    <div className="mp-fill">
      <Head title={vault.label || "Vault"} onBack={onBack} right={<Badge state={state} />} />
      <div className="mp-scroll">
        <div style={{ borderBottom: `2px solid ${T.black}`, background: M.bg, padding: "22px 16px", textAlign: "center" }} role="status">
          <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 34, letterSpacing: -1, color: M.c, textTransform: "uppercase", lineHeight: 1 }}>{M.t}</div>
          {M.s && <div className="mp-note" style={{ marginTop: 8 }}>{M.s}</div>}
        </div>
        <div className="mp-band mp-band-w">
          <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 44, color: T.teal, letterSpacing: -1.5, lineHeight: 1 }}>{vault.zec} ZEC</div>
          <div className="mp-lbl-sm" style={{ marginTop: 8, letterSpacing: .5 }}>{vault.gated ? "For one wallet only" : "For anyone who gets there"}, within {vault.radius} m of {vault.city}</div>
        </div>
        {vault.has_message && (
          <div className="mp-band mp-band-w">
            <div className="mp-lbl-sm" style={{ color: T.blue, marginBottom: 8 }}>Note</div>
            {payout?.message
              ? <div style={{ fontFamily: F.body, fontSize: 16, lineHeight: 1.5, overflowWrap: "anywhere" }}>{payout.message}</div>
              : <div aria-label="Hidden until you open it" style={{ display: "flex", gap: 6 }}>{[38, 64, 30, 46].map((w, i) => <span key={i} style={{ height: 16, width: w, background: T.black, opacity: .25 }} />)}</div>}
          </div>
        )}
        {state !== "expired" && phase !== "unlocked" && <div className="mp-band mp-band-w"><TimeWindowBar vault={vault} now={now} /></div>}
        {payout?.txid && (
          <div className="mp-band mp-band-w">
            <div className="mp-lbl-sm" style={{ color: T.blue, marginBottom: 4 }}>Transaction</div>
            <div className="mp-mono" style={{ fontSize: 11 }}>{payout.txid}</div>
          </div>
        )}
        <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
          <Err msg={claimError} />
          {phase === "near" && state === "active" && !vault.mine && <button className="mp-btn" onClick={claim} disabled={claiming}>{claiming ? "OPENING…" : "OPEN VAULT"}</button>}
          {phase === "near" && vault.mine && <div className="mp-note">This one is yours. Cancel it from the list to get the ZEC back</div>}
          {phase === "unlocked" && <button className="mp-btn" onClick={onBack}>DONE</button>}
          {(phase === "error" || phase === "far") && state === "active" && <button className="mp-btn" onClick={() => { setPhase("scanning"); setGpsError(""); }}>CHECK AGAIN</button>}
        </div>
      </div>
    </div>
  );
}

// Server shape -> the shape the cards and the map already speak. Times arrive as
// unix seconds so no timezone can get lost in a string on the way here.
function shapeVault(v) {
  const lat = Number(v.lat), lng = Number(v.lng);
  return {
    ...v,
    timeStart: new Date(v.opens_at * 1000).toISOString(),
    timeEnd: new Date(v.closes_at * 1000).toISOString(),
    zec: Number(v.zec).toFixed(4),
    lat, lng,
    city: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
  };
}

export default function ZAIMGeoVault() {
  const [screen, setScreen] = useState("list");
  const [selected, setSelected] = useState(null);
  const [now, setNow] = useState(new Date());
  const [vaults, setVaults] = useState([]);
  const [nearby, setNearby] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState("");
  const [toast, say] = useToast(6000);
  const loadVaults = async () => {
    try {
      const r = await API.get("/geovault/mine");
      setVaults((r.vaults || []).map(shapeVault));
      setError("");
    } catch (e) { setError(e.message); }
    setLoading(false);
  };
  // Vaults change state on the server (funding lands, windows expire, someone
  // else claims), so poll rather than trusting whatever we fetched on mount.
  // A hidden tab skips its ticks; nothing there to update anyway.
  useEffect(() => {
    loadVaults();
    const t = setInterval(() => { if (!document.hidden) loadVaults(); }, 20000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  const scanNearby = () => {
    if (!navigator.geolocation) { setError("This device has no GPS"); return; }
    setScanning(true); setError("");
    navigator.geolocation.getCurrentPosition(async pos => {
      try {
        const r = await API.get(`/geovault/nearby?lat=${pos.coords.latitude}&lng=${pos.coords.longitude}&km=50`);
        setNearby((r.vaults || []).map(shapeVault));
      } catch (e) { setError(e.message); }
      setScanning(false);
    }, err => { setError(err.code === 1 ? "Location is switched off for this site. Turn it on in your browser" : "Could not find you. Try again outdoors"); setScanning(false); },
      { enableHighAccuracy: true, timeout: 15000 });
  };
  const cancelVault = async (id) => {
    setBusy(id); setError("");
    let said = "";
    try { await API.post(`/geovault/${id}/cancel`, {}); }
    catch (e) { said = e.message; }
    // Read the list again either way (a failed cancel can still have moved the
    // vault), then put the reason back: a good reload clears the error line.
    await loadVaults();
    if (said) setError(said);
    setBusy("");
  };
  const open = (v) => { setSelected(v); setScreen("unlock"); };
  const mine = vaults.filter(v => v.mine);
  const escrow = mine.filter(v => ["armed", "funding", "claiming", "review"].includes(v.status))
    .reduce((a, v) => a + (parseFloat(v.zec) || 0), 0);
  // Drops other people left: my own are already in the list above.
  const others = (nearby || []).filter(n => !n.mine && !vaults.some(v => v.id === n.id));
  // Only live vaults belong on the map. Claimed and returned ones are history.
  const mapVaults = [...vaults, ...others].filter(v => v.status === "armed" && getTimeState(v.timeStart, v.timeEnd, now) !== "expired");
  if (screen === "create") return <CreateVault onBack={() => setScreen("list")} onCreate={async (form) => {
    const r = await API.post("/geovault/create", {
      label: form.label,
      lat: parseFloat(form.lat), lng: parseFloat(form.lng),
      radius: form.radius,
      zec: parseFloat(form.zec) || 0,
      message: form.message,
      opens_at: new Date(form.timeStart).getTime() / 1000,
      closes_at: new Date(form.timeEnd).getTime() / 1000,
      target_address: form.walletMode === "specific" ? (form.wallet || "").trim() : "",
    });
    await loadVaults();
    setScreen("list");
    // The server may answer "made, but the payment is slow": say so, since the
    // vault then sits at FUNDING for a while and that needs a reason.
    if (r && r.message) say(r.message, "info");
  }} />;
  if (screen === "unlock" && selected) return <UnlockScreen vault={selected} now={now} onChanged={loadVaults} onBack={() => { setScreen("list"); setSelected(null); loadVaults(); }} />;
  return (
    <div className="mp-scroll">
      <Toast msg={toast.msg} type={toast.type} />
      <Head title="Vaults" right={<button className="mp-link" onClick={() => setScreen("create")}>New vault</button>} />
      {mapVaults.length > 0 && <div className="mp-band"><PseudoMap vaults={mapVaults} now={now} onSelect={open} /></div>}
      {escrow > 0 && <div className="mp-kv" style={{ background: T.white }}><span className="mp-kv-key">Your ZEC waiting in vaults</span><span className="mp-kv-val" style={{ color: T.teal }}>{escrow.toFixed(4)}</span></div>}
      {error && <div className="mp-band" style={{ background: T.redTint }}><Err msg={error} /></div>}
      {loading ? (
        <div className="mp-band" aria-busy="true" aria-label="Loading your vaults"><div style={{ height: 22, width: "50%", background: T.faint }} /><div style={{ height: 22, width: "30%", background: T.faint, marginTop: 12 }} /><div style={{ height: 8, background: T.faint, marginTop: 14 }} /></div>
      ) : vaults.length === 0 ? (
        <div className="mp-band-blue" style={{ padding: "28px 16px", borderBottom: `2px solid ${T.black}` }}>
          <div className="mp-big" style={{ fontSize: 40, color: T.white }}>LEAVE ZEC<br />AT A PLACE</div>
          <div className="mp-quip" style={{ marginTop: 12, color: T.white }}>Whoever gets there in time opens it.</div>
          <button className="mp-btn" style={{ marginTop: 18, background: T.white, color: T.black }} onClick={() => setScreen("create")}>NEW VAULT</button>
        </div>
      ) : vaults.map(v => <VaultCard key={v.id} vault={v} now={now} onClick={open} onCancel={cancelVault} busy={busy === v.id} />)}
      <div className="mp-section">Near You</div>
      {nearby !== null && others.length === 0 && <div className="mp-band" style={{ textAlign: "center" }}><span className="mp-quip">Nothing within 50 km right now.</span></div>}
      {others.map(v => <VaultCard key={v.id} vault={v} now={now} onClick={open} />)}
      <div style={{ padding: 16 }}><button className="mp-btn ghost" onClick={scanNearby} disabled={scanning}>{scanning ? "LOOKING…" : nearby === null ? "FIND VAULTS" : "LOOK AGAIN"}</button></div>
    </div>
  );
}
