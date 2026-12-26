// The AI tab. Phase 2: real AI account (derived seed, real balance, real
// top-ups) with a MOCKED relay until Phase 3 deploys one — the mode is
// decided by /api/ai/quote's relay_configured flag and labeled loudly.
//
// Privacy posture, stated where the user can see it: anonymous to the relay
// and the AI provider; the ZAIM server can see that this account used AI,
// not what was asked. That is the truth of a server-side wallet, and we say
// it rather than imply more.

import { useEffect, useRef, useState } from "react";
import { T, F } from "./styles/maxpain.js";
import { apiGet, apiPost } from "./api.js";
import { assembleReply, buildRequest, hex, parseReplyMemo, TYPE, MEMO_MAX } from "./ai/protocol.js";
import { clearPending, listPending, savePending, saveConversation, listConversations, deleteConversation } from "./ai/store.js";
import { convHash, newConvSecret, ZERO_CONV } from "./ai/derive.js";
import { QRCodeSVG } from "qrcode.react";
import { Err, Toast, useToast, CopyLink } from "./ui.jsx";

const b64 = (u8) => btoa(String.fromCharCode(...u8));

const MAX_CHATS = 3;

export default function AiTab({ aiReady, storeKey }) {
  const [quote, setQuote] = useState(null);
  const [balance, setBalance] = useState(null);
  // Up to MAX_CHATS chats, each with its own messages and its own
  // conversation secret (so the AI only remembers within a chat). Kept on this
  // device in the encrypted conversation store (IndexedDB, AES-GCM under the
  // AI store key) and never sent anywhere.
  const [chats, setChats] = useState([]);        // [{id, title, conv, messages, updated}]
  const [currentId, setCurrentId] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const current = chats.find((c) => c.id === currentId) || null;
  const msgs = current ? current.messages : [];
  const convSecret = current ? hexToBytes(current.conv) : ZERO_CONV;
  const titleOf = (messages) => {
    const q = messages.find((m) => m.role === "user");
    return q ? (q.text.length > 22 ? q.text.slice(0, 22) + "…" : q.text) : "New chat";
  };
  // Apply fn to one chat's messages. Asks and answers name their chat, so a
  // reply still lands in the right one after you switch.
  const setMsgsIn = (id, fn) => setChats((cs) => cs.map((c) => {
    if (c.id !== id) return c;
    const messages = typeof fn === "function" ? fn(c.messages) : fn;
    return { ...c, messages, title: titleOf(messages), updated: Date.now() };
  }));
  const freshChat = () => ({ id: "c" + Date.now() + Math.random().toString(16).slice(2, 6),
    title: "New chat", conv: hex(newConvSecret()), messages: [], updated: Date.now() });

  useEffect(() => {
    let alive = true;
    const done = (list) => {
      if (!alive) return;
      const kept = (list.length ? list : [freshChat()]).slice(0, MAX_CHATS);
      setChats(kept);
      setCurrentId(kept[0].id);
      setLoaded(true);
    };
    if (!storeKey) { done([]); return; }
    listConversations(storeKey)
      .then((all) => done(all.filter((c) => Array.isArray(c.messages)).map((c) => ({
        id: c.id, conv: c.conv || hex(newConvSecret()), messages: c.messages,
        title: titleOf(c.messages), updated: c.updated || 0,
      }))))
      .catch(() => done([]));
    return () => { alive = false; };
  }, [storeKey]);
  useEffect(() => {
    if (!loaded || !storeKey) return;
    const t = setTimeout(() => {
      for (const c of chats) {
        const messages = c.messages.map(({ role, text, status, reqId }) => ({ role, text, status, reqId }));
        saveConversation({ id: c.id, conv: c.conv, messages, updated: c.updated }, storeKey).catch(() => {});
      }
    }, 300);
    return () => clearTimeout(t);
  }, [chats, loaded, storeKey]);
  const [input, setInput] = useState("");
  const [sheet, setSheet] = useState(false);
  const [topup, setTopup] = useState(false);
  // The AI account's own shielded address: funding it from any Zcash wallet
  // needs no seed at all, and does not tie it to the ZAIM main wallet.
  const [aiAddr, setAiAddr] = useState("");
  const [quoteDown, setQuoteDown] = useState(false);
  const [asking, setAsking] = useState(false);   // "delete this chat?" in the head
  useEffect(() => {
    if (!topup || aiAddr) return;
    apiPost("/ai/address", {}).then((r) => setAiAddr(r.address || "")).catch(() => {});
  }, [topup, aiAddr]);
  const [toast, say] = useToast(3200);
  const [closed, setClosed] = useState("");   // why the AI account is not usable, if it is not
  const [busy, setBusy] = useState(false);
  const scroller = useRef(null);

  const refresh = () => {
    apiGet("/ai/quote").then((q) => { setQuote(q); setQuoteDown(false); }).catch(() => setQuoteDown(true));
    if (aiReady) apiGet("/ai/balance")
      .then((r) => { setBalance(r.balance); setClosed(""); })
      // The server's own words only when it refused (a 4xx written for
      // people). Anything else is an outage, said plainly.
      .catch((e) => setClosed(e.status && e.status < 500 ? (e.message || "") : "The AI is not answering right now. Try again in a minute"));
  };
  useEffect(refresh, [aiReady]);

  // Declared before the effects that read them: a const used above its line
  // throws on first render, which blanked this whole tab.
  // Preview is what the server SAYS it is in. A price that failed to load is
  // not a preview: calling it one told people nothing left this device when in
  // truth the service was down.
  const mock = !!quote && !quote.relay_configured;
  // New shielded funds land in Ironwood since NU6.3; the server sums the pools.
  const spendable = balance?.shielded_balance ?? balance?.spendable_orchard_balance ?? balance?.orchard_balance ?? 0;
  const totalZats = quote?.total_zats ?? 0;
  const low = !mock && !!quote && balance != null && spendable < totalZats;
  // No price, a price we could not refresh, or (for a real question) a balance
  // we have not read: nothing is sent on a number we do not have.
  const blocked = !quote || quoteDown || (!mock && balance == null);

  // Reply poller. Runs off the PERSISTED pending list, not component state, so
  // an answer still lands after a refresh, a crash, or a tab reopened hours
  // later — the question was paid for and the key outlives the page.
  useEffect(() => {
    if (mock || !aiReady || !storeKey) return;
    let alive = true;
    const tick = async () => {
      let pending;
      try { pending = await listPending(storeKey); } catch { return; }
      if (!pending.length) return;
      let memos;
      try { memos = (await apiGet("/ai/inbox")).memos ?? []; } catch { return; }
      const byReq = new Map();
      for (const m of memos) {
        let raw;
        try { raw = Uint8Array.from(atob(m.memo_b64), (c) => c.charCodeAt(0)); } catch { continue; }
        let p;
        try { p = parseReplyMemo(raw); } catch { continue; }   // dummies land here
        if (p.type === TYPE.DUMMY) continue;
        const k = hex(p.reqId);
        if (!byReq.has(k)) byReq.set(k, []);
        byReq.get(k).push(p);
      }
      for (const req of pending) {
        const chunks = byReq.get(req.id);
        if (!chunks) continue;
        let text;
        try { text = await assembleReply(chunks, req.ephSk); } catch { continue; }
        if (text === null || !alive) continue;      // still missing chunks
        const kind = chunks[0].type;
        const status = kind === TYPE.REP ? "answered" : "failed";
        setChats((cs) => {
          let found = false;
          const next = cs.map((c) => {
            const i = c.messages.findIndex((x) => x.role === "ai" && x.reqId === req.id && x.status !== "answered");
            if (i < 0) return c;
            found = true;
            const messages = c.messages.slice();
            messages[i] = { ...messages[i], status, text };
            return { ...c, messages, updated: Date.now() };
          });
          if (found || !next.length) return next;
          // Its chat is gone (or predates chats): show it in the newest one.
          const [first, ...rest] = next;
          return [{ ...first, messages: [...first.messages, { role: "ai", text, status, reqId: req.id }] }, ...rest];
        });
        req.ephSk.fill(0);
        await clearPending(req.id);   // only after it opened
      }
    };
    tick();
    const t = setInterval(() => { if (!document.hidden) tick(); }, 20000);
    return () => { alive = false; clearInterval(t); };
  }, [mock, aiReady, storeKey]);
  useEffect(() => { scroller.current?.scrollTo(0, 1e9); }, [msgs]);


  async function ask() {
    const q = input.trim();
    if (!q || busy) return;
    setSheet(false);
    setBusy(true);
    setInput("");
    const chatId = currentId;
    const mine = { role: "user", text: q, status: "sending" };
    const reply = { role: "ai", text: "", status: "sending" };
    setMsgsIn(chatId, (m) => [...m, mine, reply]);
    const set = (patch) => setMsgsIn(chatId, (m) => m.map((x) => (x === reply ? Object.assign(reply, patch) && reply : x)).slice());

    let sentReqId = "";   // set once the question's key is saved, just before it is sent
    try {
      if (mock) {
        // Preview mode: full client pipeline runs (derive address, build and
        // encrypt the request) against a throwaway key, nothing broadcast.
        const fakeRelayPk = crypto.getRandomValues(new Uint8Array(32));
        const { memos, ephSk } = await buildRequest({ question: q, convHash: convHash(convSecret), replyAddr: "utest1preview", relayPk: fakeRelayPk });
        ephSk.fill(0);
        mine.status = "confirmed";
        set({ status: "thinking" });
        await new Promise((r) => setTimeout(r, 1800));
        set({
          status: "answered",
          text: `Preview. Nothing left this device, so no AI read this.\n\nYour question was sealed and packed into ${memos.length} shielded memo${memos.length > 1 ? "s" : ""}. When the AI is switched on, that is what gets sent.`,
        });
      } else {
        if (spendable < totalZats) throw new Error("AI balance too low. Top up first");
        // The key that opens the answer is saved before anything is sent. With
        // nowhere to save it, a paid answer could never be opened, so nothing
        // is sent at all.
        if (!storeKey) throw new Error("Sign in again to ask. This browser lost the key that opens answers");
        const addr = (await apiPost("/ai/address", {})).address;
        const { memos, ephSk, reqId } = await buildRequest({ question: q, convHash: convHash(convSecret), replyAddr: addr, relayPk: hexToBytes(quote.relay_pubkey) });
        // Persist the ephemeral key BEFORE broadcasting. Once the question is
        // on chain it has been paid for, and this key is the only thing that
        // can ever open the answer — a refresh here would strand it forever.
        const reqIdHex = hex(reqId);
        await savePending(reqIdHex, ephSk, { question: q, addr }, storeKey);
        sentReqId = reqIdHex;
        const r = await apiPost("/ai/send", { amount_zats: totalZats, memo_chunks_b64: memos.map(b64) });
        mine.status = "confirmed";
        set({ status: "thinking", reqId: reqIdHex });
        refresh();
      }
    } catch (e) {
      const said = e.message || "";
      // Once the question's key is saved the send has been tried, and from
      // there the only thing that proves nothing was sent is the server
      // saying no outright: a 4xx it answers before building anything (not
      // enough balance, still catching up, a bad request). Everything else is
      // "maybe": a timeout, a 5xx after a broadcast, an answer that could not
      // be read, no answer at all. Maybe is shown as maybe, and the bubble
      // keeps its request id, so if the question did go out its answer still
      // lands here. Calling it a failure would invite a second, paid, ask.
      const tried = !!sentReqId;
      const refused = [400, 403, 409, 413, 422].includes(e.status);
      if (tried && !refused) {
        mine.status = "confirmed";
        set({ status: "unsure", reqId: sentReqId, text: "This may have sent. If it did, the answer shows up here. Wait before asking it again." });
      } else {
        mine.status = "failed";
        // Before the send, or refused by the server: nothing was charged.
        // Only words written for people reach the bubble (this screen's own,
        // or the server's refusal); a sealing or packing error is ours to
        // log, not theirs to read.
        const ours = refused || /balance too low|sign in again/i.test(said);
        set({ status: "failed", text: ours ? said : "That did not send. Nothing was charged" });
      }
    }
    setBusy(false);
  }

  function hexToBytes(h) {
    return Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
  }


  const newChat = () => {
    if (chats.length >= MAX_CHATS) return;
    const c = freshChat();
    setChats((cs) => [c, ...cs]);
    setCurrentId(c.id);
    setAsking(false);   // "delete it?" was about the chat we just left
  };
  const deleteChat = () => {
    if (!current) return;
    deleteConversation(current.id).catch(() => {});
    const left = chats.filter((c) => c.id !== current.id);
    const next = left.length ? left : [freshChat()];
    setChats(next);
    setCurrentId(next[0].id);
    setAsking(false);
  };
  // One way in for the button and the Enter key: nothing happens on an empty
  // box, a preview answers at once, an empty account goes to top up, and a
  // real question always shows its price first.
  const go = () => {
    if (busy || blocked) return;
    if (low) return setTopup(true);
    if (!input.trim()) return;
    if (mock) return ask();
    setSheet(true);
  };

  // A word under a bubble only while something is in flight or went wrong.
  // "Confirmed" and "Answered" are the normal case and the bubble says them.
  const STATE = { sending: ["Sending", T.blue], thinking: ["Waiting for the answer", T.blue], unsure: ["Not sure it sent", T.blue], failed: ["Did not go through", T.signout] };
  const usdEach = quote?.total_usd != null ? `$${(Number(quote.total_usd) || 0).toFixed(2)}` : "";

  return (
    <div className="mp-fill">
      <Toast msg={toast.msg} type={toast.type} />
      <div className="mp-head" style={{ position: "static" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div className="mp-title">AI</div>
          {mock && <div className="mp-meta" style={{ color: T.blue }}>Preview</div>}
        </div>
        {asking ? (
          <span style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <span className="mp-note">Delete it?</span>
            <button className="mp-link" style={{ color: T.signout }} onClick={deleteChat}>Yes</button>
            <button className="mp-link" style={{ color: T.black }} onClick={() => setAsking(false)}>No</button>
          </span>
        ) : msgs.length > 0 && <button className="mp-link" onClick={() => setAsking(true)}>Delete chat</button>}
      </div>

      {/* saved chats, newest first, up to three */}
      {(chats.length > 1 || msgs.length > 0) && (
        <div className="mp-tabs" style={{ background: T.white }}>
          {chats.map((c) => {
            const on = c.id === currentId;
            return (
              <button key={c.id} onClick={() => { setCurrentId(c.id); setAsking(false); }} aria-pressed={on}
                style={{ flex: 1, minWidth: 0, minHeight: 44, padding: "0 10px", border: "none", borderRight: `2px solid ${T.black}`,
                  background: on ? T.black : T.white, color: on ? T.white : T.black, cursor: "pointer",
                  fontFamily: F.mono, fontSize: 11, letterSpacing: .5, lineHeight: 1.3, textTransform: "uppercase",
                  overflowWrap: "anywhere", textAlign: "left" }}>
                {c.title.length > 14 ? c.title.slice(0, 13).replace(/…$/, "").trimEnd() + "…" : c.title}
              </button>
            );
          })}
          {chats.length < MAX_CHATS && (
            <button onClick={newChat} aria-label="New chat"
              style={{ flex: "0 0 52px", minHeight: 44, border: "none", background: T.teal, color: T.black, cursor: "pointer", fontFamily: F.display, fontWeight: 800, fontSize: 22 }}>
              +
            </button>
          )}
        </div>
      )}

      {closed && <div className="mp-band" style={{ background: T.redTint }}><Err msg={closed} /></div>}
      {quoteDown && !closed && <div className="mp-band" style={{ background: T.redTint }}><Err msg="The AI is not answering right now. Try again in a minute" /></div>}

      {/* balance strip */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "10px 16px", borderBottom: `2px solid ${T.black}`, background: T.white }}>
        <div>
          <div className="mp-lbl-sm">{low ? "AI balance, too low" : "AI balance"}</div>
          {balance != null
            ? <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 22, marginTop: 2, color: low ? T.red : T.black }}>{(spendable / 1e8).toFixed(5)} <span style={{ fontSize: 13 }}>ZEC</span></div>
            // Not read yet, or the read failed: no number, never a zero.
            : closed ? <div className="mp-lbl-sm" style={{ marginTop: 8 }}>Not read</div>
              : <div style={{ height: 20, width: 96, background: T.faint, marginTop: 4 }} aria-busy="true" aria-label="Loading your AI balance" />}
        </div>
        {usdEach && (
          <div style={{ textAlign: "right" }}>
            <div className="mp-lbl-sm">A question</div>
            <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 22, marginTop: 2 }}>{usdEach}</div>
          </div>
        )}
        <button className="mp-link" onClick={() => setTopup(true)}>Top up</button>
      </div>

      {/* thread */}
      <div ref={scroller} className="mp-scroll" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
        {loaded && msgs.length === 0 && (
          <div style={{ textAlign: "center", padding: "32px 0" }}><span className="mp-quip">Ask anything. It is sealed on this device before it leaves.</span></div>
        )}
        {msgs.map((m, i) => {
          const state = STATE[m.status];
          return (
            <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "85%" }}>
              <div style={{ border: `2px solid ${T.black}`, background: m.role === "user" ? T.blue : T.white, color: m.role === "user" ? T.white : T.black, padding: "10px 12px", fontFamily: F.body, fontSize: 15, lineHeight: 1.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {m.text || (m.status === "thinking" || m.status === "sending" ? "…" : "")}
              </div>
              {state && !(m.role === "ai" && (m.status === "failed" || m.status === "unsure")) && <div className="mp-lbl-sm" style={{ marginTop: 4, color: state[1], textAlign: m.role === "user" ? "right" : "left" }}>{state[0]}</div>}
            </div>
          );
        })}
      </div>

      {/* the question box */}
      <div style={{ display: "flex", alignItems: "stretch", borderTop: `2px solid ${T.black}`, background: T.off }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} disabled={blocked}
          placeholder="Ask a question" aria-label="Ask a question" style={{ flex: 1, minWidth: 0, border: "none", borderRight: `2px solid ${T.black}`, borderRadius: 0, padding: "0 14px", height: 56, fontFamily: F.body, fontSize: 16, background: T.white, color: T.black, outline: "none" }} />
        <button className="mp-btn" style={{ width: 96, border: "none", padding: 0, background: low ? T.teal : T.black, color: low ? T.black : T.off }} disabled={busy || blocked || (!low && !input.trim())} onClick={go}>{low ? "TOP UP" : busy ? "…" : "ASK"}</button>
      </div>

      {/* what this question costs, before it is sent */}
      {sheet && quote && !blocked && (
        <div className="mp-sheet-back" onClick={() => setSheet(false)}>
          <div className="mp-sheet" role="dialog" aria-label="What this question costs" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 }}>
              <span className="mp-lbl">This question</span>
              <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 34, letterSpacing: -1 }}>{usdEach}</span>
            </div>
            {/* the parts, as one bar: where the money goes */}
            <div style={{ display: "flex", height: 16, border: `2px solid ${T.black}` }} aria-hidden="true">
              {[[quote.send_fee_zats + quote.reply_network_zats, T.black], [quote.inference_zats, T.teal], [quote.zaim_fee_zats, T.blue]].map(([v, c], i) => (
                <div key={i} style={{ width: `${totalZats ? 100 * v / totalZats : 0}%`, minWidth: v > 0 ? 6 : 0, background: c }} />
              ))}
            </div>
            <div style={{ marginTop: 10, border: `2px solid ${T.black}`, borderBottom: "none", background: T.white }}>
              {[["Network", quote.send_fee_zats + quote.reply_network_zats, T.black], ["The AI", quote.inference_zats, T.teal], ["ZAIM", quote.zaim_fee_zats, T.blue]].map(([k, v, c]) => (
                <div key={k} className="mp-kv" style={{ padding: "10px 12px" }}>
                  <span className="mp-kv-key" style={{ display: "flex", alignItems: "center", gap: 8 }}><span style={{ width: 10, height: 10, background: c, border: `1px solid ${T.black}` }} aria-hidden="true" />{k}</span>
                  <span className="mp-kv-val mono">{(v / 1e8).toFixed(6)} ZEC</span>
                </div>
              ))}
              <div className="mp-kv" style={{ padding: "10px 12px" }}><span className="mp-kv-key">In all</span><span className="mp-kv-val mono">{(totalZats / 1e8).toFixed(6)} ZEC</span></div>
            </div>
            <button className="mp-btn" style={{ marginTop: 14 }} onClick={ask} disabled={busy}>SEND</button>
          </div>
        </div>
      )}

      {/* top up */}
      {topup && (
        <div className="mp-sheet-back" onClick={() => setTopup(false)}>
          <div className="mp-sheet" role="dialog" aria-label="Top up" onClick={(e) => e.stopPropagation()}>
            <div className="mp-title" style={{ fontSize: 24, marginBottom: 12 }}>Top Up</div>
            <div style={{ textAlign: "center", background: T.white, border: `2px solid ${T.black}`, padding: "18px 14px" }}>
              <div style={{ display: "inline-block", lineHeight: 0 }}>
                {aiAddr ? <QRCodeSVG value={`zcash:${aiAddr}`} size={168} /> : <div style={{ width: 168, height: 168, background: T.faint }} aria-busy="true" aria-label="Loading the address" />}
              </div>
              <div className="mp-mono" style={{ fontSize: 11, textAlign: "left", marginTop: 12, minHeight: 34, overflowWrap: "anywhere" }}>{aiAddr}</div>
              {aiAddr && <div style={{ marginTop: 12 }}><CopyLink text={aiAddr} label="Copy address" /></div>}
            </div>
            <div className="mp-note" style={{ marginTop: 12 }}>Send from a shielded wallet. Exchanges cannot send here</div>
            <button className="mp-btn ghost" style={{ marginTop: 14 }} onClick={() => { setTopup(false); refresh(); }}>DONE</button>
          </div>
        </div>
      )}
    </div>
  );
}
