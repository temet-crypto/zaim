// Inscriptions — writing a file onto the Zcash chain itself.
//
// Two things this screen has to keep saying, because both are surprising in a
// wallet whose whole premise is privacy:
//
//   1. An inscription lives at a TRANSPARENT address, in public, permanently.
//      Anyone can see it and link it to that address. That is inherent to how
//      inscriptions work on Zcash, not a shortcut we took.
//   2. We mint it for you, which means for one transaction you are trusting us
//      to actually send it. You do not hold the key that signs it.
//
// Neither belongs in small print, so both are on the screen before the button.

import { useCallback, useEffect, useState } from "react";
import { T, F } from "./styles/maxpain.js";
import { apiGet, apiPost } from "./api.js";
import { Head, Err } from "./ui.jsx";

const MAX_BYTES = 9_000;

/** Read a File into base64 without loading it twice. */
function toBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("Could not read that file"));
    r.readAsDataURL(file);
  });
}

/** Base64 to words, with letters beyond plain English kept whole. */
function readText(b64) {
  try { return new TextDecoder().decode(Uint8Array.from(atob(b64 || ""), (c) => c.charCodeAt(0))); }
  catch (e) { return ""; }
}

function Owned({ items }) {
  if (!items.length) return null;
  return (
    <>
      {items.map((i) => (
        <div key={i.id} style={{ background: T.white, borderBottom: `2px solid ${T.black}`, padding: "14px 16px" }}>
          {i.contentType?.startsWith("image/") && (
            <img alt="Your inscribed picture" src={`data:${i.contentType};base64,${i.contentBase64}`}
              style={{ maxWidth: "100%", marginBottom: 10, border: `2px solid ${T.black}` }} />
          )}
          {i.contentType?.startsWith("text/") && (
            <div style={{ fontFamily: F.body, fontSize: 16, marginBottom: 10, lineHeight: 1.5, overflowWrap: "anywhere" }}>
              {readText(i.contentBase64).slice(0, 300)}
            </div>
          )}
          <div className="mp-mono" style={{ fontSize: 11 }}>{i.id}</div>
        </div>
      ))}
    </>
  );
}

export default function Inscriptions({ onBack, viewOnly }) {
  const [status, setStatus] = useState(null);
  const [owned, setOwned] = useState({ inscriptions: [], indexedTo: null });
  const [text, setText] = useState("");
  const [file, setFile] = useState(null);
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [seed, setSeed] = useState("");

  const load = useCallback(async () => {
    try {
      const s = await apiGet("/inscriptions/status");
      setStatus(s);
      if (s.enabled) setOwned(await apiGet("/inscriptions/owned"));
    } catch (e) {
      setStatus({ enabled: false });
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Any edit invalidates a quote: charging a price that was calculated for
  // different bytes would be indefensible, however small the difference.
  const changed = (fn) => (...a) => { setQuote(null); setError(""); fn(...a); };

  const body = async () => {
    if (file) {
      return { kind: "artifact", content_type: file.type || "application/octet-stream",
               content_base64: await toBase64(file) };
    }
    return { kind: "text", text: text.trim() };
  };

  const getQuote = async () => {
    setError(""); setBusy("quoting");
    try {
      setQuote(await apiPost("/inscriptions/quote", await body()));
    } catch (e) { setError(e.message); }
    setBusy("");
  };

  const mint = async () => {
    setError(""); setBusy("minting");
    try {
      const payload = await body();
      if (viewOnly) {
        if (seed.trim().split(/\s+/).length < 12) {
          setBusy(""); return setError("Enter your seed phrase to pay for this");
        }
        payload.seed_phrase = seed.trim();
      }
      const r = await apiPost("/inscriptions/mint", payload);
      setSeed("");
      setResult(r);
      load();
    } catch (e) { setError(e.message); }
    setBusy("");
  };

  const size = file ? file.size : new TextEncoder().encode(text).length;
  const tooBig = size > MAX_BYTES;
  const ready = (file || text.trim()) && !tooBig;

  if (status && !status.enabled) {
    return (
      <div className="mp-scroll">
        <Head title="Inscriptions" onBack={onBack} />
        <div className="mp-band"><div className="mp-quip" style={{ margin: 0 }}>Not switched on yet.</div></div>
      </div>
    );
  }

  if (result) {
    return (
      <div className="mp-scroll">
        <Head title="Inscribed" onBack={onBack} />
        <div className="mp-band-blue" style={{ padding: "34px 16px", borderBottom: `2px solid ${T.black}` }}>
          <div className="mp-big" style={{ color: T.white, fontSize: 44, marginBottom: 14 }}>ON THE CHAIN</div>
          <div className="mp-mono" style={{ color: T.white, fontSize: 12, wordBreak: "break-all" }}>
            {result.inscription_id}
          </div>
        </div>
        {result.charge_failed && (
          <div className="mp-band">
            <div className="mp-quip" style={{ margin: 0 }}>It is yours. We could not take payment, and that is our problem, not yours.</div>
          </div>
        )}
        <div className="mp-band">
          <div className="mp-lbl-sm" style={{ marginBottom: 6, color: T.blue }}>Transaction</div>
          <div className="mp-mono" style={{ fontSize: 12, wordBreak: "break-all" }}>{result.reveal_txid}</div>
        </div>
        <div style={{ padding: 16 }}>
          <button className="mp-btn" onClick={() => { setResult(null); setText(""); setFile(null); setQuote(null); }}>
            ANOTHER ONE
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mp-scroll">
      <Head title="Inscriptions" onBack={onBack} />

      <div className="mp-band" style={{ background: T.signout, color: T.white }}>
        <div className="mp-big" style={{ fontSize: 40 }}>THIS ONE IS PUBLIC</div>
        <div className="mp-quip" style={{ marginTop: 10 }}>Anyone can read it, for as long as Zcash exists. It can be tied to you. Write nothing you would mind being read.</div>
      </div>
      <div className="mp-band mp-band-w">
        <div className="mp-note">We send it for you, so for this one send you are trusting us to do it</div>
      </div>

      <div className="mp-section">Write It</div>
      <div className="mp-band" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div>
          <div className="mp-lbl-sm" style={{ marginBottom: 6 }}>Words</div>
          <textarea className="mp-input" rows={3} value={text} disabled={!!file}
            onChange={changed((e) => setText(e.target.value))}
            placeholder="A few words, a poem, a key" aria-label="Words" style={{ resize: "none", fontFamily: F.mono, fontSize: 13 }} />
        </div>
        <div>
          <label className="mp-btn ghost" style={{ display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
            {file ? "ANOTHER FILE" : "OR A FILE"}
            <input type="file" onChange={changed((e) => setFile(e.target.files?.[0] ?? null))}
              style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }} />
          </label>
          {file && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: 10 }}>
              <span className="mp-note" style={{ overflowWrap: "anywhere", minWidth: 0 }}>{file.name}, {size.toLocaleString("en-US")} bytes</span>
              <button className="mp-link" onClick={changed(() => setFile(null))}>Remove</button>
            </div>
          )}
        </div>

        {tooBig && (
          <Err msg={`That is ${size.toLocaleString("en-US")} bytes. One inscription holds about ${MAX_BYTES.toLocaleString("en-US")}`} />
        )}

        {quote && (
          <div style={{ border: `2px solid ${T.black}`, padding: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <span className="mp-lbl-sm">It costs</span>
              <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 30, letterSpacing: -1 }}>{quote.total_zec.toFixed(5)} ZEC</span>
            </div>
            <div className="mp-lbl-sm" style={{ marginTop: 8, letterSpacing: .5 }}>{(quote.chain_zats / 1e8).toFixed(5)} to the network, {(quote.fee_zats / 1e8).toFixed(5)} to ZAIM</div>
          </div>
        )}

        {quote && viewOnly && (
          <div>
            <div className="mp-lbl-sm" style={{ marginBottom: 6 }}>Seed phrase, to pay</div>
            <textarea className="mp-input" rows={3} value={seed} onChange={(e) => setSeed(e.target.value)}
              placeholder="Your 24 words" style={{ resize: "none", fontFamily: F.mono, fontSize: 13 }} />
          </div>
        )}

        <Err msg={error} />

        {!quote ? (
          <button className="mp-btn" onClick={getQuote} disabled={!ready || busy === "quoting"}>
            {busy === "quoting" ? "PRICING…" : "GET PRICE"}
          </button>
        ) : (
          <button className="mp-btn" onClick={mint} disabled={busy === "minting"}>
            {busy === "minting" ? "INSCRIBING…" : "INSCRIBE"}
          </button>
        )}
      </div>

      {(owned.inscriptions ?? []).length > 0 && <div className="mp-section">Yours</div>}
      <Owned items={owned.inscriptions ?? []} indexedTo={owned.indexedTo} />
    </div>
  );
}
