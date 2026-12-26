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
const Cell = ({ k, v, color, last }) => (
  <div style={{ padding: "9px 11px", borderRight: last ? "none" : `2px solid ${T.black}`, background: T.white }}>
    <Lbl>{k}</Lbl>
    <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 18, lineHeight: 1, marginTop: 5, color: color || T.black }}>{v}</div>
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
      <Lbl style={{ marginBottom: 7 }}>Your balance</Lbl>
      <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 46, lineHeight: .95, letterSpacing: -1.5 }}>2.4718</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <Lbl>ZEC total</Lbl>
        <span style={{ fontFamily: F.mono, fontSize: 10 }}>$1,247.03</span>
      </div>
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", borderBottom: `2px solid ${T.black}` }}>
      <Cell k="Shielded" v="2.4718" color={T.teal} />
      <Cell k="Transparent" v="0.0000" color={T.blue} last />
    </div>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "11px 12px", background: T.white }}>
      <div>
        <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 26, letterSpacing: -.5 }}>$504.31</div>
        <Lbl style={{ marginTop: 4 }}>ZEC price</Lbl>
      </div>
      <div style={{ textAlign: "right" }}>
        <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 20, color: T.teal, letterSpacing: -.5 }}>+4.62%</div>
        <Lbl style={{ marginTop: 3 }}>24h</Lbl>
      </div>
    </div>
  </div>
);

const SendVisual = () => (
  <div>
    <div style={{ padding: 12, borderBottom: `2px solid ${T.black}` }}>
      <FakeField k="To" v="zs1w8q4m0hy7v2xk9d3rp6as5ftu1…" />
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
    <div style={{ display: "flex", borderBottom: `2px solid ${T.black}` }}>
      {["BTC", "ETH", "SOL", "USDC"].map((a, i) => (
        <div key={a} style={{ flex: 1, padding: "9px 0", textAlign: "center", fontFamily: F.display, fontWeight: 800, fontSize: 13, borderRight: i < 3 ? `2px solid ${T.black}` : "none", background: a === "SOL" ? T.blue : T.off, color: a === "SOL" ? T.white : T.black }}>{a}</div>
      ))}
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", borderBottom: `2px solid ${T.black}` }}>
      <Cell k="You send" v="4.0000" />
      <Cell k="You get about" v="1.6214" color={T.teal} last />
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", background: T.white }}>
      <Cell k="Est time" v="~46s" />
      <Cell k="Slippage" v="1%" last />
    </div>
  </div>
);

const GeoVisual = () => (
  <div style={{ padding: 12, background: T.white }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 9 }}>
      <div>
        <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 19, lineHeight: 1, textTransform: "uppercase" }}>Tokyo Drop</div>
        <Lbl style={{ marginTop: 4 }}>35.6620, 139.7038</Lbl>
      </div>
      <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 12, lineHeight: 1, padding: "4px 8px", background: T.teal, color: T.black, textTransform: "uppercase" }}>In range</span>
    </div>
    <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 10, flexWrap: "wrap" }}>
      <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 19, color: T.teal, letterSpacing: -.5 }}>0.5000 ZEC</span>
      <span style={{ fontFamily: F.mono, fontSize: 10 }}>within 50 m</span>
      <span style={{ fontFamily: F.display, fontWeight: 800, fontSize: 10, lineHeight: 1, padding: "2px 6px", background: T.blue, color: T.white, textTransform: "uppercase" }}>MSG</span>
    </div>
    <div style={{ height: 8, border: `2px solid ${T.black}`, background: T.blueTint, overflow: "hidden", marginBottom: 7 }}>
      <div style={{ height: "100%", width: "62%", background: T.teal }} />
    </div>
    <Lbl color={T.teal}>Closes in 02h 14m</Lbl>
  </div>
);

const RequestVisual = () => (
  <div style={{ display: "flex", alignItems: "stretch" }}>
    <div style={{ padding: 12, borderRight: `2px solid ${T.black}`, background: T.white, display: "flex", alignItems: "center" }}>
      <div style={{ padding: 5, border: `2px solid ${T.black}` }}>
        <QRCodeSVG value="zcash:zs1demo7request4visual9only?amount=0.25" size={74} />
      </div>
    </div>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ padding: "9px 11px", borderBottom: `2px solid ${T.black}`, background: T.white }}>
        <Lbl>Requesting</Lbl>
        <div style={{ fontFamily: F.display, fontWeight: 800, fontSize: 22, lineHeight: 1, marginTop: 4 }}>0.2500 ZEC</div>
      </div>
      <div style={{ padding: "9px 11px", background: T.white }}>
        <Lbl color={T.blue}>A fresh address each time</Lbl>
        <div style={{ fontFamily: F.mono, fontSize: 10, marginTop: 4, wordBreak: "break-all", opacity: .7 }}>zcash:zs1kq…x2f?amount=0.25</div>
        <span style={{ display: "inline-block", marginTop: 6, fontFamily: F.display, fontWeight: 800, fontSize: 10, padding: "2px 6px", background: T.teal, color: T.black, textTransform: "uppercase" }}>Paid</span>
      </div>
    </div>
  </div>
);

const SyncVisual = () => (
  <div>
    {[["N", "Naomi", "zs1w8q…tu1"], ["M", "Marcus", "u1kf…3lsv"]].map(([i, name, addr], idx) => (
      <div key={name} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 11px", borderBottom: `2px solid ${T.black}`, background: T.white }}>
        <div style={{ width: 30, height: 30, background: T.blue, color: T.white, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: F.display, fontWeight: 800, fontSize: 14, flexShrink: 0 }}>{i}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: F.body, fontWeight: 700, fontSize: 13 }}>{name}</div>
          <div style={{ fontFamily: F.mono, fontSize: 10, opacity: .7 }}>{addr}</div>
        </div>
        <span style={{ fontFamily: F.mono, fontSize: 10, letterSpacing: 1, color: T.teal, textTransform: "uppercase" }}>On chain</span>
      </div>
    ))}
    <div style={{ padding: "8px 11px", background: T.white }}>
      <Lbl color={T.blue}>Sealed notes to yourself</Lbl>
      <div style={{ fontFamily: F.mono, fontSize: 10, marginTop: 4, opacity: .7 }}>Only your seed reads them</div>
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

const AiVisual = () => (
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
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
        <Lbl>ANSWERED IN A SHIELDED MEMO</Lbl>
        <Lbl style={{ color: T.blue }}>0.0008 ZEC</Lbl>
      </div>
    </div>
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
  // Advertise it only where it exists. The screen renders before sign in, so
  // this comes off the unauthenticated health route.
  const [inscriptions, setInscriptions] = useState(false);
  useEffect(() => {
    apiGet("/health").then(h => setInscriptions(!!h.inscriptions)).catch(() => {});
  }, []);
  return (
    <div className="mp-scroll">
      <Head title="Features" onBack={onBack} />

      <Feature n="01" name="Messages"
        desc="Every message is a shielded payment with a note only they can read.">
        <MessagesVisual />
      </Feature>

      <Feature n="02" name="Private AI" tag="LIVE" tagColor={T.teal}
        desc="Ask from a separate account. The question is sealed on your device, and only your browser can open the answer.">
        <AiVisual />
      </Feature>

      <Feature n="03" name="Vaults" tag="IN TESTING" tagColor={T.red}
        desc="Leave ZEC at a place. Whoever gets there in time opens it. If nobody does, it comes back.">
        <GeoVisual />
      </Feature>

      <Feature n="04" name="Swaps"
        desc="Trade BTC, ETH, SOL or USDC for ZEC and back. No account.">
        <SwapVisual />
      </Feature>

      <Feature n="05" name="Wallet"
        desc="Your balance, the ZEC price and every payment, on one screen.">
        <WalletVisual />
      </Feature>

      <Feature n="06" name="Send ZEC"
        desc="Pay any Zcash address, with a note only they can read.">
        <SendVisual />
      </Feature>

      <Feature n="07" name="Requests"
        desc="Ask for an exact amount with a link or a code. A fresh address every time.">
        <RequestVisual />
      </Feature>

      <Feature n="08" name="Contacts That Follow You"
        desc="Your contacts ride the chain, sealed. A new device with your seed gets them back.">
        <SyncVisual />
      </Feature>

      <Feature n="09" name="Seed Sign In"
        desc="No name, no password. Your seed is the sign in.">
        <SeedVisual />
      </Feature>

      {inscriptions && (
        <Feature n="10" name="Inscriptions" tag="PUBLIC" tagColor={T.red}
          desc="Write a small file onto Zcash, in the open, for good. Anyone can read it.">
          <InscriptionVisual />
        </Feature>
      )}

      <div className="mp-section">The Honest Part</div>
      <div className="mp-band mp-band-w">
        <div className="mp-quip">Read this before you put real money in.</div>
      </div>
      <Claim n="01" head="Signed in, the server can send">
        When you sign in, your seed goes to our server and opens your wallet there. So while you are signed in, this server could move your money. Most wallets do not say that.
      </Claim>
      <Claim n="02" head="Signing out locks it">
        Sign out, or leave it for 30 minutes, and your wallet is locked with a key made from your seed. The open copy is deleted. The server cannot open it again until you sign in.
      </Claim>
      <Claim n="03" head="What the lock does not stop">
        A stolen disk gives up nothing. A server someone has broken into is a different story: whoever can replay your sign in holds the key.
      </Claim>
      <Claim n="04" head="You can leave any time">
        Your seed is a standard Zcash seed. Any Zcash wallet opens the same money with it.
      </Claim>
      <Claim n="05" head="What we see of the AI tab">
        Questions are sealed in your browser, so our server carries bytes it cannot read. The relay and the AI read the question and never learn who asked. We can still see that your account used AI, and what it paid.
      </Claim>
      <Claim n="06" head="If you want none of this">
        Run ZAIM yourself. The code is public and MIT licensed, and the repo says how.
      </Claim>

      <div style={{ padding: 16 }}>
        <button className="mp-btn" onClick={onBack}>BACK</button>
      </div>
    </div>
  );
}
