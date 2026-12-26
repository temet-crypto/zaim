// Features preview shown from the sign in screen, under the dev log.
// Every visual below is built from the same tokens and classes the real screens
// use, so a redesign of the app carries through here instead of going stale.
// Nothing here is interactive. It is a look, not a demo.
import { useEffect, useState } from "react";
import { T, F } from "./styles/maxpain.js";
import { QRCodeSVG } from "qrcode.react";
import { apiGet } from "./api.js";
import { Head } from "./ui.jsx";

// One feature: numbered blue rule, the highlight visual, one sentence.
function Feature({ n, name, tag, tagColor, desc, children }) {
  return (
    <>
      <div className="mp-section" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <span>{n} {name}</span>
        {tag && <span style={{ background: tagColor || T.white, color: tagColor ? T.white : T.blue, padding: "2px 7px", letterSpacing: 1 }}>{tag}</span>}
      </div>
      <div style={{ padding: 16, background: T.white, borderBottom: `2px solid ${T.black}` }}>
        <div aria-hidden="true" style={{ border: `2px solid ${T.black}`, background: T.off, overflow: "hidden", pointerEvents: "none", userSelect: "none" }}>
          {children}
        </div>
        <div style={{ fontFamily: F.body, fontSize: 16, lineHeight: 1.45, marginTop: 12 }}>{desc}</div>
      </div>
    </>
  );
}

// ── the highlight visuals ────────────────────────────────────────────────────
const Lbl = ({ children, color, style }) => (
  <div style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 1.5, textTransform: "uppercase", color: color || T.black, ...style }}>{children}</div>
);
const Cell = ({ k, v, sub, color, last }) => (
  <div style={{ padding: "9px 11px", borderRight: last ? "none" : `2px solid ${T.black}`, background: T.white }}>
    <Lbl>{k}</Lbl>
    <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 18, lineHeight: 1, marginTop: 5, color: color || T.black }}>{v}</div>
    {sub && <Lbl style={{ marginTop: 5 }}>{sub}</Lbl>}
  </div>
);
// A row of tabs like the real ones: [label, background, text color].
const TabRow = ({ tabs }) => (
  <div style={{ display: "flex", borderBottom: `2px solid ${T.black}` }}>
    {tabs.map(([k, bg, fg], i) => (
      <div key={k} style={{ flex: 1, padding: "8px 0", textAlign: "center", fontFamily: F.display, fontWeight: 800, fontSize: 13, textTransform: "uppercase", background: bg, color: fg, borderRight: i < tabs.length - 1 ? `2px solid ${T.black}` : "none" }}>{k}</div>
    ))}
  </div>
);
const FakeField = ({ k, v, mono = true, dim }) => (
  <div style={{ marginBottom: 9 }}>
    <Lbl style={{ marginBottom: 4 }}>{k}</Lbl>
    <div style={{ border: `2px solid ${T.black}`, background: T.white, padding: "8px 10px", fontFamily: mono ? F.mono : F.body, fontSize: 11, color: dim ? "rgba(0,0,0,.4)" : T.black, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{v}</div>
  </div>
);

const WalletVisual = () => (
  <div>
    <div style={{ padding: "13px 12px", borderBottom: `2px solid ${T.black}` }}>
      <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 46, lineHeight: .95, letterSpacing: -1.5 }}>2.4718</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <Lbl>ZEC</Lbl>
        <span style={{ fontFamily: F.mono, fontSize: 10 }}>$1,969.89</span>
      </div>
    </div>
    <TabRow tabs={[["Send", T.black, T.white], ["Receive", T.teal, T.black], ["Swap", T.blue, T.white]]} />
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", padding: "11px 12px", background: T.white }}>
      <Lbl>ZEC price, 2m ago</Lbl>
      <span style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 14 }}>UP 4.62% IN 24H</span>
        <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 17, letterSpacing: -.3 }}>$796.95</span>
      </span>
    </div>
  </div>
);

const SendVisual = () => (
  <div>
    <div style={{ padding: 12, borderBottom: `2px solid ${T.black}` }}>
      <FakeField k="To" v="u1w8q4m0hy7v2xk9d3rp6as5ftu1…" />
      <FakeField k="Amount, ZEC" v="0.2500" />
      <FakeField k="Memo, optional" v="Dinner, split four ways" mono={false} />
    </div>
    <div style={{ display: "flex" }}>
      <div style={{ flex: 1, padding: "11px 0", textAlign: "center", background: T.black, color: T.off, fontFamily: F.body, fontWeight: 600, fontSize: 12 }}>SEND</div>
    </div>
  </div>
);

const MessagesVisual = () => (
  <div style={{ padding: 12, background: T.off }}>
    <div style={{ display: "flex", justifyContent: "flex-start", marginBottom: 9 }}>
      <div style={{ maxWidth: "84%", padding: "8px 10px", border: `2px solid ${T.black}`, background: T.white }}>
        <div style={{ fontFamily: F.body, fontSize: 12, lineHeight: 1.4 }}>Landed. Same place as last time?</div>
        <Lbl style={{ marginTop: 4, opacity: .8 }}>Dec 12</Lbl>
      </div>
    </div>
    <div style={{ display: "flex", justifyContent: "flex-end" }}>
      <div style={{ maxWidth: "84%", padding: "8px 10px", border: `2px solid ${T.black}`, background: T.blue, color: T.white }}>
        <div style={{ fontFamily: F.body, fontSize: 12, lineHeight: 1.4 }}>Yes. Ten minutes.</div>
        <Lbl color={T.white} style={{ marginTop: 4, opacity: .8 }}>Sending</Lbl>
      </div>
    </div>
  </div>
);

const SwapVisual = () => (
  <div>
    <TabRow tabs={[["Buy ZEC", T.teal, T.black], ["Sell ZEC", T.off, T.black]]} />
    <TabRow tabs={["BTC", "ETH", "SOL", "USDC"].map((a) => [a, a === "SOL" ? T.blue : T.off, a === "SOL" ? T.white : T.black])} />
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", borderBottom: `2px solid ${T.black}` }}>
      <Cell k="You pay" v="4.0000 SOL" sub="$238.96" />
      <Cell k="You get about" v="0.2969 ZEC" sub="$236.61" color={T.teal} last />
    </div>
    <div style={{ padding: "9px 11px", background: T.white }}><Lbl style={{ textWrap: "pretty" }}>About 46 seconds. The price can move up to 1%</Lbl></div>
  </div>
);

const GeoVisual = () => (
  <div style={{ padding: 12, background: T.white }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 9 }}>
      <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 19, lineHeight: 1, textTransform: "uppercase" }}>Tokyo Drop</div>
    </div>
    <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
      <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 19, color: T.teal, letterSpacing: -.5 }}>0.5000 ZEC</span>
      <Lbl>120 m away, with a note</Lbl>
    </div>
    <div style={{ height: 8, border: `2px solid ${T.black}`, background: T.blueTint, overflow: "hidden", marginBottom: 7 }}>
      <div style={{ height: "100%", width: "62%", background: T.teal }} />
    </div>
    <Lbl style={{ fontSize: 14, letterSpacing: 1 }}>Closes in 2h 14m</Lbl>
  </div>
);

const RequestVisual = () => (
  <div style={{ display: "flex", alignItems: "stretch" }}>
    <div style={{ padding: 12, borderRight: `2px solid ${T.black}`, background: T.white, display: "flex", alignItems: "center" }}>
      <div style={{ padding: 5, border: `2px solid ${T.black}` }}>
        <QRCodeSVG value="zcash:u1demo7request4visual9only?amount=0.25" size={74} />
      </div>
    </div>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ padding: "9px 11px", borderBottom: `2px solid ${T.black}`, background: T.blue, color: T.white }}>
        <Lbl color={T.white}>Asking for</Lbl>
        <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 22, lineHeight: 1, marginTop: 4 }}>0.2500 ZEC</div>
      </div>
      <div style={{ padding: "9px 11px", background: T.white }}>
        <Lbl color={T.blue}>A fresh address each time</Lbl>
        <div style={{ fontFamily: F.mono, fontSize: 10, marginTop: 4, wordBreak: "break-all", opacity: .7 }}>zcash:u1kq…x2f?amount=0.25</div>
      </div>
    </div>
  </div>
);

const SyncVisual = () => (
  <div>
    {[["N", "Naomi", "u1w8q…tu1"], ["M", "Marcus", "u1kf…3lsv"]].map(([i, name, addr]) => (
      <div key={name} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 11px", borderBottom: `2px solid ${T.black}`, background: T.white }}>
        <div style={{ width: 30, height: 30, background: T.blue, color: T.white, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: F.display, fontWeight: 800, fontSize: 14, flexShrink: 0 }}>{i}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: F.body, fontWeight: 700, fontSize: 13 }}>{name}</div>
          <div style={{ fontFamily: F.mono, fontSize: 10, opacity: .7 }}>{addr}</div>
        </div>
      </div>
    ))}
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "9px 11px", background: T.white }}>
      <Lbl>Contacts backed up Dec 12</Lbl>
      <span style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 1, textTransform: "uppercase", color: T.blue, textDecoration: "underline" }}>Back up</span>
    </div>
  </div>
);

const SeedVisual = () => (
  <div>
    {[["Sign in", "your seed, no account", T.blue], ["Signed in", "server can send", T.black], ["Signed out", "sealed with your seed", T.teal]].map(([k, v, c], i) => (
      <div key={k} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "10px 12px", borderBottom: i < 2 ? `2px solid ${T.black}` : "none", background: T.white }}>
        <Lbl>{k}</Lbl>
        <span style={{ fontFamily: F.mono, fontSize: 11, color: c, textAlign: "right" }}>{v}</span>
      </div>
    ))}
  </div>
);

const AiVisual = ({ price }) => (
  <div>
    <div style={{ padding: "11px 12px", borderBottom: `2px solid ${T.black}` }}>
      <Lbl>ANONYMOUS QUESTION</Lbl>
      <div style={{ border: `2px solid ${T.black}`, background: T.blue, color: T.white, padding: "7px 9px", marginTop: 6, fontFamily: F.body, fontSize: 12 }}>
        What is a shielded transaction?
      </div>
      <Lbl style={{ marginTop: 4, color: T.teal }}>SEALED ON THIS DEVICE</Lbl>
    </div>
    <div style={{ padding: "11px 12px", background: T.white }}>
      <div style={{ border: `2px solid ${T.black}`, background: T.off, padding: "7px 9px", fontFamily: F.body, fontSize: 12 }}>
        A transfer where the amount and the parties stay hidden behind a proof.
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginTop: 6 }}>
        <Lbl>ANSWERED IN A SHIELDED MEMO</Lbl>
        {price && <Lbl style={{ color: T.blue }}>{price} a question</Lbl>}
      </div>
    </div>
  </div>
);

// Ironwood: the move to the new pool, in equal parts over time.
const IronwoodVisual = () => (
  <div style={{ background: T.white }}>
    <div style={{ padding: "11px 12px", borderBottom: `2px solid ${T.black}` }}>
      <Lbl>Parts moved</Lbl>
      <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 34, lineHeight: 1, marginTop: 6 }}>3 OF 8</div>
    </div>
    <div style={{ display: "flex", margin: "11px 12px 0", border: `2px solid ${T.black}` }}>
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} style={{ flex: 1, height: 10, background: i < 3 ? T.teal : T.white, borderRight: i < 7 ? `2px solid ${T.black}` : "none" }} />
      ))}
    </div>
    <Lbl style={{ padding: "8px 12px 11px", fontSize: 14, letterSpacing: 1 }}>0.9269 of 2.4718 ZEC moved</Lbl>
  </div>
);

// The server picker, from the list this server really offers.
const firstThree = (servers, current) => {
  const top = servers.slice(0, 3), inUse = servers.find((sv) => sv.url === current);
  return inUse && !top.includes(inUse) ? [...top.slice(0, 2), inUse] : top;
};
const ServerVisual = ({ servers, current }) => (
  <div>
    {firstThree(servers, current).map((sv, i, all) => {
      const on = sv.url === current;
      return (
        <div key={sv.url} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 11px", borderBottom: i < all.length - 1 ? `2px solid ${T.black}` : "none", background: on ? T.blue : T.white, color: on ? T.white : T.black }}>
          <span style={{ width: 12, height: 12, border: `2px solid ${on ? T.white : T.black}`, background: on ? T.white : "transparent", flexShrink: 0 }} />
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: "block", fontFamily: F.body, fontWeight: 600, fontSize: 13 }}>{sv.label}</span>
            <span style={{ display: "block", fontFamily: F.mono, fontSize: 10, marginTop: 2 }}>{sv.url.replace("https://", "")}</span>
          </span>
        </div>
      );
    })}
  </div>
);

// The onion address nginx serves (nginx/zaim-api.conf). Shown only on this
// project's own site: a copy someone runs has its own, or none.
const ONION = "kqf4zqfqw4knv7u6plpgaqpzcovy5mqdzjlbmn6zfsmo33vdu57qe5qd.onion";
const OUR_SITE = import.meta.env.DEV || (typeof location !== "undefined" && (/(^|\.)zaimwallet\.com$/.test(location.hostname) || location.hostname === ONION));
const TorVisual = () => (
  <div style={{ padding: 12, background: T.white }}>
    <Lbl style={{ marginBottom: 6 }}>Open in Tor Browser</Lbl>
    <div style={{ border: `2px solid ${T.black}`, background: T.off, padding: "8px 10px", fontFamily: F.mono, fontSize: 11, lineHeight: 1.45, overflowWrap: "anywhere" }}>{ONION}</div>
  </div>
);

// A plain claim in the honest section. No visual, no sample data: the point is
// that these read as statements the project is willing to be held to.
function Claim({ n, head, children }) {
  return (
    <div style={{ padding: "13px 16px", background: T.white, borderBottom: `2px solid ${T.black}` }}>
      <div style={{ display: "flex", gap: 10, alignItems: "baseline" }}>
        <span style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 1.5, color: T.blue }}>{n}</span>
        <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 20, letterSpacing: -.2, textTransform: "uppercase" }}>{head}</span>
      </div>
      <div style={{ fontFamily: F.body, fontSize: 15, lineHeight: 1.5, marginTop: 6 }}>{children}</div>
    </div>
  );
}

// ── screen ───────────────────────────────────────────────────────────────────
/** Small square with a corner fold: a file, sitting in the open. */
function InscriptionVisual() {
  return (
    <div style={{ padding: 20, display: "flex", justifyContent: "center" }}>
      <svg width="120" height="90" viewBox="0 0 120 90" aria-hidden="true">
        <path d="M30 10h44l16 16v54H30z" fill={T.white} stroke={T.black} strokeWidth="2.5" />
        <path d="M74 10v16h16" fill="none" stroke={T.black} strokeWidth="2.5" />
        <rect x="40" y="40" width="40" height="4" fill={T.blue} />
        <rect x="40" y="52" width="30" height="4" fill={T.blue} />
        <rect x="40" y="64" width="36" height="4" fill={T.red} />
      </svg>
    </div>
  );
}

export default function FeaturesScreen({ onBack }) {
  // The screen renders before sign in, so everything live here comes off
  // routes that need no session. A fact that does not load is left out.
  const [inscriptions, setInscriptions] = useState(false);
  const [aiPrice, setAiPrice] = useState("");
  const [servers, setServers] = useState(null);
  useEffect(() => {
    apiGet("/health").then(h => setInscriptions(!!h.inscriptions)).catch(() => {});
    apiGet("/ai/quote").then(q => { if (q.relay_configured && q.total_usd > 0) setAiPrice(`$${Number(q.total_usd).toFixed(2)}`); }).catch(() => {});
    apiGet("/servers").then(r => {
      const list = (r.servers || []).filter(sv => sv && typeof sv.url === "string");
      if (list.length > 1) setServers({ ...r, servers: list });
    }).catch(() => {});
  }, []);
  const features = [
    { name: "Messages", desc: "Every message is a shielded payment carrying an encrypted note.", visual: <MessagesVisual /> },
    { name: "Private AI", desc: "Ask from a separate account. The question is sealed on your device, and only your browser can open the answer.", visual: <AiVisual price={aiPrice} /> },
    { name: "Vaults", tag: "IN TESTING", tagColor: T.red, desc: "Leave ZEC at a place. The first phone that says it is there in time opens it. If nobody does, it comes back.", visual: <GeoVisual /> },
    { name: "Swaps", desc: "Buy or sell ZEC with BTC, ETH, SOL or USDC. Any other coin goes through ZAIM Swap. No account.", visual: <SwapVisual /> },
    { name: "Wallet", desc: "Your balance, the ZEC price and every payment, on one screen. Send, receive or swap from there.", visual: <WalletVisual /> },
    { name: "Send ZEC", desc: "Pay any Zcash address, with an encrypted note.", visual: <SendVisual /> },
    { name: "Requests", desc: "Ask for an exact amount with a link or a code. A fresh address every time, and it shows paid by itself.", visual: <RequestVisual /> },
    { name: "Contacts That Follow You", desc: "Back up your contacts to the chain, sealed, for about 0.001 ZEC. A new device with your seed gets them back.", visual: <SyncVisual /> },
    { name: "Seed Sign In", desc: "No name, no password. Your seed is the sign in.", visual: <SeedVisual /> },
    { name: "Ironwood", desc: "Zcash has a new pool, Ironwood. ZAIM moves your ZEC there in equal parts over time, so the moves look like everyone else's. Or all at once.", visual: <IronwoodVisual /> },
    servers && { name: "Pick Your Server", desc: servers.same_operator ? "Choose the Zcash server ZAIM reads the chain through. Today the same people run all of them." : "Choose the Zcash server ZAIM reads the chain through.", visual: <ServerVisual servers={servers.servers} current={servers.default} /> },
    OUR_SITE && { name: "Tor", desc: "Open ZAIM at its .onion address in Tor Browser. Your visit stays inside Tor the whole way.", visual: <TorVisual /> },
    inscriptions && { name: "Inscriptions", tag: "PUBLIC", tagColor: T.red, desc: "Write a small file onto Zcash, in the open, for good. Anyone can read it.", visual: <InscriptionVisual /> },
  ].filter(Boolean);
  return (
    <div className="mp-scroll">
      <Head title="Features" onBack={onBack} />

      {features.map((f, i) => (
        <Feature key={f.name} n={String(i + 1).padStart(2, "0")} name={f.name} tag={f.tag} tagColor={f.tagColor} desc={f.desc}>
          {f.visual}
        </Feature>
      ))}

      <div className="mp-section">The Honest Part</div>
      <div className="mp-band mp-band-w">
        <div className="mp-quip">Read this before you put real money in.</div>
      </div>
      <Claim n="01" head="Signed In, the Server Can Send">
        When you sign in, your seed goes to our server and opens your wallet there. So while you are signed in, this server could move your money. Most wallets do not say that.
      </Claim>
      <Claim n="02" head="Signing Out Locks It">
        Sign out, or leave it for 30 minutes, and your wallet is locked with a key made from your seed. The open copy is deleted. The server cannot open it again until you sign in. If our server restarts while you are signed in, it may stay open until your next sign in.
      </Claim>
      <Claim n="03" head="What the Lock Does Not Stop">
        A stolen disk gives up no locked wallet. A server someone has broken into is a different story: whoever can replay your sign in holds the key.
      </Claim>
      <Claim n="04" head="You Can Leave Any Time">
        Your seed is a standard Zcash seed. Any Zcash wallet opens the same money with it.
      </Claim>
      <Claim n="05" head="What We See of the AI Tab">
        Questions are sealed in your browser, so our server carries bytes it cannot read. The relay and the AI read the question and never learn who asked. We can still see that your account used AI, and what it paid.
      </Claim>
      <Claim n="06" head="Vault Money Waits with Us">
        ZEC in a vault sits in a wallet our server holds, until someone opens it or it goes back to you. That wallet stays open the whole time, so a server someone has broken into could move it.
      </Claim>
      <Claim n="07" head="A Vault Trusts the Phone">
        A vault opens for a phone that says it is there. A phone can be made to say that from anywhere. Keep vault amounts small.
      </Claim>
      <Claim n="08" head="What a Swap Shows">
        Swaps go through an outside swap service. It sees the coins, the amounts and the addresses in each swap.
      </Claim>
      <Claim n="09" head="If You Want None of This">
        Run ZAIM yourself. The code is public and MIT licensed, and the repo says how.
      </Claim>

      <div style={{ padding: 16 }}>
        <button className="mp-btn" onClick={onBack}>BACK</button>
      </div>
    </div>
  );
}
