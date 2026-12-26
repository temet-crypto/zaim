// Small parts every screen shares, so a fix lands everywhere at once.
import { useEffect, useState } from "react";
import { T, F } from "./styles/maxpain.js";

// 44px square: the arrow is small, the place a thumb lands is not.
export const BackArrow = ({ onClick }) => (
  <button onClick={onClick} className="mp-back" aria-label="Back">
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 12H5M5 12l7-7M5 12l7 7" stroke={T.black} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
  </button>
);

export const Chevron = ({ color = T.black, down }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0, transform: down ? "rotate(90deg)" : "none" }}><path d="M9 18l6-6-6-6" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

export const Err = ({ msg }) => (msg ? <div className="mp-err" role="alert">{msg}</div> : null);

// A head with a back arrow, a title and an optional thing on the right.
export function Head({ title, onBack, meta, right }) {
  return (
    <div className="mp-head">
      <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
        {onBack && <BackArrow onClick={onBack} />}
        <div className="mp-title">{title}</div>
        {meta && <div className="mp-meta" style={{ color: T.blue }}>{meta}</div>}
      </div>
      {right}
    </div>
  );
}

// One line where the head is. The head steps out while it shows (see .mp-toast
// in the styles), so it covers nothing and moves nothing. Render it just
// before the head.
export const Toast = ({ msg, type = "info" }) => (msg ? (
  <div className="mp-toast" role="status" style={{ background: type === "error" ? T.red : type === "success" ? T.teal : T.blue, color: type === "success" ? T.black : T.white }}>{msg}</div>
) : null);

/** [message, say]: say("Copied") shows it for a moment; say(text, "error") in red. */
export function useToast(ms = 2400) {
  const [t, setT] = useState({ msg: "", type: "info" });
  useEffect(() => {
    if (!t.msg) return;
    const id = setTimeout(() => setT({ msg: "", type: "info" }), ms);
    return () => clearTimeout(id);
  }, [t, ms]);
  return [t, (msg, type = "success") => setT({ msg, type })];
}

// Copies and says so in the same place, so nothing jumps.
export function CopyLink({ text, label = "Copy", style }) {
  const [done, setDone] = useState(false);
  return (
    <button className="mp-link" style={style} onClick={() => {
      navigator.clipboard?.writeText(text);
      setDone(true); setTimeout(() => setDone(false), 1600);
    }}>{done ? "Copied" : label}</button>
  );
}

// The 24 words as numbered boxes: a phrase is checked word by word against
// paper, and a numbered grid is how every paper backup is laid out.
export function SeedWords({ phrase }) {
  const words = String(phrase || "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 12) return <div className="mp-mono" style={{ fontSize: 13, lineHeight: 1.9, wordBreak: "break-word" }}>{phrase || "No seed to show"}</div>;
  return (
    <div className="mp-words">
      {words.map((w, i) => (
        <div key={i} className="mp-word">
          <div className="mp-word-n">{String(i + 1).padStart(2, "0")}</div>
          <div className="mp-word-w">{w}</div>
        </div>
      ))}
    </div>
  );
}

// An explanation behind an (i): there for the person who wants it, out of the
// way of the one who does not.
export function Info({ label, children }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="mp-section" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 0, paddingBottom: 0, minHeight: 46 }}>
        <span>{label}</span>
        <button onClick={() => setOpen(!open)} aria-label={`About ${label.toLowerCase()}`} aria-expanded={open}
          style={{ width: 44, height: 44, marginRight: -12, padding: 0, background: "none", border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <span style={{ width: 20, height: 20, border: `2px solid ${T.white}`, color: open ? T.blue : T.white, background: open ? T.white : "transparent", fontFamily: F.mono, fontSize: 12, lineHeight: "16px", textAlign: "center" }}>i</span>
        </button>
      </div>
      {open && <div className="mp-band mp-band-w" style={{ fontFamily: F.body, fontSize: 15, lineHeight: 1.5 }}>{children}</div>}
    </>
  );
}

// A field's label with its why behind an (i). The label stays a plain name;
// the explanation is one tap away and takes no room until asked for.
export function LabelTip({ label, children, right }) {
  const [open, setOpen] = useState(false);
  // The row is as tall as the tap box, so the 44px square around the small
  // mark sits inside the row and never over the field above or below it.
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, minHeight: 44 }}>
        <span style={{ display: "flex", alignItems: "center" }}>
          <span className="mp-lbl-sm">{label}</span>
          <button type="button" onClick={(e) => { e.preventDefault(); setOpen(!open); }} aria-label={`About ${String(label).toLowerCase()}`} aria-expanded={open}
            style={{ width: 44, height: 44, background: "none", border: "none", padding: 0, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <span style={{ width: 20, height: 20, border: `2px solid ${T.black}`, color: open ? T.white : T.black, background: open ? T.black : "transparent", fontFamily: F.mono, fontSize: 12, lineHeight: "16px", textAlign: "center" }}>i</span>
          </button>
        </span>
        {right}
      </div>
      {open && <div style={{ fontFamily: F.body, fontSize: 14, lineHeight: 1.45, margin: "0 0 10px" }}>{children}</div>}
    </div>
  );
}

// ── words and numbers ────────────────────────────────────────────────────────
/** The start of a long line, cut at a letter count with a mark, so a preview
 *  never has to be clipped by the box around it. The whole text is one tap away. */
export const preview = (text, max = 24) => {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
};

export const short = (a, head = 10, tail = 6) => {
  const s = String(a || "");
  return s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s;
};

/** A transfer's or message's time as a Date, or null. zingo gives unix seconds. */
export function whenOf(x) {
  const n = Number(x && x.datetime);
  if (n > 0) return new Date(n < 1e12 ? n * 1000 : n);
  return null;
}

export function dayLabel(d) {
  if (!d) return "";
  const now = new Date();
  const same = d.toDateString() === now.toDateString();
  if (same) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const opts = { month: "short", day: "numeric" };
  if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString("en-US", opts);
}

// Enough to catch a typo or a pasted sentence before money is asked to move.
// The engine has the last word; this only saves a round trip and a raw error.
export function looksLikeZcashAddress(a) {
  const s = String(a || "").trim();
  if (/\s/.test(s)) return false;
  return /^(u1|utest1|zs1|ztestsapling1)[a-z0-9]{40,}$/.test(s) || /^t[13m2][a-zA-Z0-9]{33}$/.test(s) || /^tex1[a-z0-9]{30,}$/.test(s);
}
