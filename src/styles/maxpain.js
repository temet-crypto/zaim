// ── MAXPAIN brutalist design system (ported to ZAIM) ─────────────────────────
// Source of truth: MAXPAIN-DESIGN.md. Locked palette — do not extend.
// Five rules: 2px black borders as the only separator · no radius/shadow/gradient ·
// color = meaning (teal up / red down / blue brand) · type does the hierarchy ·
// flat edge-to-edge bands, not floating cards.

export const T = {
  blue: "#3300FF",
  black: "#0A0A0A",
  white: "#FFFFFF",
  teal: "#00C4B4",
  red: "#E8465A",
  signout: "#FF0033",
  off: "#F6F5F2",
  faint: "rgba(0,0,0,0.12)",
  faintW: "rgba(255,255,255,0.18)",
  // the only sanctioned derived colors — base-palette RGBA tints for zone maps
  tealTint: "rgba(0,196,180,0.12)",
  redTint: "rgba(232,70,90,0.12)",
  blueTint: "rgba(51,0,255,0.12)",
};

export const F = {
  display: "'Big Shoulders', sans-serif",
  body: "'DM Sans', -apple-system, sans-serif",
  mono: "'DM Mono', ui-monospace, monospace",
  italic: "'Instrument Serif', Georgia, serif",
};

// Injected once at the app root. GeoVault / AdminDashboard render inside the app,
// so they inherit these classes without re-injecting.
export const MAXPAIN_CSS = `
/* Fonts are served from THIS origin (public/fonts). A privacy wallet must not
   announce every visitor to Google, so no third party is contacted, ever. */
@font-face { font-family: 'Big Shoulders'; font-style: normal; font-weight: 700; font-display: swap; src: url('/fonts/big-shoulders-700.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'Big Shoulders'; font-style: normal; font-weight: 800; font-display: swap; src: url('/fonts/big-shoulders-700.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'Big Shoulders'; font-style: normal; font-weight: 900; font-display: swap; src: url('/fonts/big-shoulders-700.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'DM Mono'; font-style: normal; font-weight: 400; font-display: swap; src: url('/fonts/dm-mono-400.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'DM Mono'; font-style: normal; font-weight: 500; font-display: swap; src: url('/fonts/dm-mono-500.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'DM Sans'; font-style: normal; font-weight: 400; font-display: swap; src: url('/fonts/dm-sans-400.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'DM Sans'; font-style: normal; font-weight: 500; font-display: swap; src: url('/fonts/dm-sans-400.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'DM Sans'; font-style: normal; font-weight: 600; font-display: swap; src: url('/fonts/dm-sans-400.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'DM Sans'; font-style: normal; font-weight: 700; font-display: swap; src: url('/fonts/dm-sans-400.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'Instrument Serif'; font-style: italic; font-weight: 400; font-display: swap; src: url('/fonts/instrument-serif-400-italic.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: 'Instrument Serif'; font-style: normal; font-weight: 400; font-display: swap; src: url('/fonts/instrument-serif-400.woff2') format('woff2'); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
:root{
  --blue:#3300FF;--black:#0A0A0A;--white:#FFFFFF;--teal:#00C4B4;--red:#E8465A;
  --signout:#FF0033;--off:#F6F5F2;--faint:rgba(0,0,0,.12);--faint-w:rgba(255,255,255,.18);
  --f-display:'Big Shoulders',sans-serif;--f-body:'DM Sans',-apple-system,sans-serif;
  --f-mono:'DM Mono',ui-monospace,monospace;--f-italic:'Instrument Serif',Georgia,serif;
}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}
html,body,#root{margin:0;height:100%;}
body{background:var(--blue);font-family:var(--f-body);}
.mp{font-family:var(--f-body);color:var(--black);-webkit-font-smoothing:antialiased;}
.mp-shell{height:100vh;height:100dvh;background:var(--blue);display:flex;justify-content:center;}
.mp-frame{width:100%;max-width:420px;height:100%;background:var(--off);
  border-left:2px solid var(--black);border-right:2px solid var(--black);
  display:flex;flex-direction:column;position:relative;overflow:hidden;}
@media(min-width:460px){
  .mp-shell{padding:24px;}
  .mp-frame{border:2px solid var(--black);}
}
.mp-scroll{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;}
.mp-fill{flex:1;min-height:0;display:flex;flex-direction:column;}
.mp-back{background:none;border:none;padding:0;margin:-11px 0 -11px -11px;width:44px;height:44px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;}
.mp-scroll::-webkit-scrollbar{width:0;}
.mp-head{padding:14px 16px 12px;display:flex;justify-content:space-between;align-items:center;
  border-bottom:2px solid var(--black);background:var(--off);position:sticky;top:0;z-index:20;}
.mp-title{font-family:var(--f-display);font-weight:800;font-size:28px;line-height:1;
  letter-spacing:-.5px;text-transform:uppercase;margin:0;}
.mp-meta{font-family:var(--f-mono);font-size:11px;letter-spacing:1px;text-transform:uppercase;}
.mp-section{padding:12px 16px;font-family:var(--f-mono);font-size:11px;letter-spacing:2px;
  text-transform:uppercase;background:var(--blue);color:var(--white);border-bottom:2px solid var(--black);}
.mp-band{padding:16px;border-bottom:2px solid var(--black);background:var(--off);}
.mp-band-w{background:var(--white);}
.mp-band-blue{background:var(--blue);color:var(--white);}
.mp-lbl{font-family:var(--f-mono);font-size:11px;letter-spacing:2px;text-transform:uppercase;}
.mp-lbl-sm{font-family:var(--f-mono);font-size:10px;letter-spacing:1.5px;text-transform:uppercase;}
.mp-big{font-family:var(--f-display);font-weight:800;font-size:64px;line-height:.95;letter-spacing:-2px;}
.mp-mid{font-family:var(--f-display);font-weight:800;font-size:22px;line-height:1;letter-spacing:-.5px;}
.mp-quip{font-family:var(--f-italic);font-style:italic;font-size:19px;line-height:1.35;}
.mp-quip-sm{font-family:var(--f-italic);font-style:italic;font-size:16px;line-height:1.35;}
.mp-mono{font-family:var(--f-mono);font-size:12px;line-height:1.5;word-break:break-all;}
.mp-tag{display:inline-block;font-family:var(--f-display);font-weight:800;font-size:15px;line-height:1;
  padding:4px 10px;text-transform:uppercase;background:var(--black);color:var(--white);white-space:nowrap;}
.mp-tag.teal{background:var(--teal);color:var(--black);}
.mp-tag.red{background:var(--red);color:var(--white);}
.mp-tag.blue{background:var(--blue);color:var(--white);}
.mp-btn{font-family:var(--f-body);font-weight:600;font-size:15px;padding:15px 16px;width:100%;
  text-align:center;background:var(--black);color:var(--off);border:2px solid var(--black);
  cursor:pointer;transition:background 80ms;}
.mp-btn:active{background:#242424;}
.mp-btn{min-height:52px;}
.mp-btn:disabled{opacity:.5;cursor:not-allowed;}
.mp-btn.blue{background:var(--blue);color:var(--white);}
.mp-btn.danger{background:var(--signout);color:var(--white);}
.mp-btn.ghost{background:transparent;color:var(--black);}
.mp-btn.ghost:active{background:var(--faint);}
.mp-btn.display{font-family:var(--f-display);font-weight:800;font-size:20px;letter-spacing:.5px;text-transform:uppercase;}
/* A link is small to read and 44px to press: the padding is the place a thumb
   lands, the negative margin keeps it from moving anything around it. */
.mp-link{font-family:var(--f-mono);font-size:11px;color:var(--blue);text-transform:uppercase;
  letter-spacing:1px;text-decoration:underline;background:none;border:none;cursor:pointer;
  padding:15px 8px;margin:-15px -8px;line-height:14px;white-space:nowrap;}
.mp-link:disabled{opacity:.5;cursor:wait;}
.mp-icon{background:none;border:none;cursor:pointer;width:44px;height:44px;margin:-10px -10px -10px 0;
  display:flex;align-items:center;justify-content:center;flex-shrink:0;}
/* An error is black words behind a red square: the mark says "wrong", the
   words stay easy to read on the page and on a pink band alike. */
.mp-err{font-family:var(--f-mono);font-size:12px;line-height:1.5;color:var(--black);text-transform:uppercase;letter-spacing:.5px;}
.mp-err::before{content:"";display:inline-block;width:9px;height:9px;background:var(--red);margin-right:8px;}
/* In a stacked form the error goes last, under the button that was pressed:
   a press never pushes its own button down the screen. */
.mp-err{order:99;}
.mp-note{font-family:var(--f-mono);font-size:11px;line-height:1.6;letter-spacing:.5px;text-transform:uppercase;}
.mp-tabs{display:flex;border-bottom:2px solid var(--black);}
.mp-tab{flex:1;min-height:48px;padding:0 4px;display:flex;align-items:center;justify-content:center;text-align:center;
  cursor:pointer;font-family:var(--f-display);font-weight:800;font-size:18px;text-transform:uppercase;letter-spacing:.5px;
  border:none;border-right:2px solid var(--black);background:var(--off);color:var(--black);}
.mp-tab:last-child{border-right:none;}
.mp-tab.on{background:var(--blue);color:var(--white);}
.mp-tab.sm{font-size:15px;}
.mp-words{display:grid;grid-template-columns:1fr 1fr 1fr;border-top:2px solid var(--black);border-left:2px solid var(--black);}
.mp-word{padding:9px 8px 8px;border-right:2px solid var(--black);border-bottom:2px solid var(--black);background:var(--white);min-width:0;}
.mp-word-n{font-family:var(--f-mono);font-size:10px;letter-spacing:1px;color:var(--blue);}
.mp-word-w{font-family:var(--f-mono);font-size:14px;margin-top:3px;overflow-wrap:anywhere;}
.mp-sheet-back{position:absolute;inset:0;background:rgba(10,10,10,.55);display:flex;align-items:flex-end;z-index:40;}
.mp-sheet{background:var(--off);border-top:2px solid var(--black);width:100%;padding:16px;max-height:90%;overflow-y:auto;}
/* A toast takes the head's place for a moment: same spot, same height, and
   the head steps out while it shows. So nothing is ever laid over anything,
   and nothing below moves. It is always rendered just before the head. */
.mp-toast{position:sticky;top:0;z-index:20;min-height:56px;padding:8px 16px;display:flex;align-items:center;
  justify-content:center;font-family:var(--f-mono);font-size:12px;line-height:1.5;letter-spacing:1px;text-transform:uppercase;
  text-align:center;border-bottom:2px solid var(--black);flex-shrink:0;}
.mp-toast + .mp-head{display:none;}
.mp-input{width:100%;font-family:var(--f-mono);font-size:14px;padding:14px;background:var(--white);
  border:2px solid var(--black);color:var(--black);outline:none;}
.mp-input{min-height:48px;border-radius:0;-webkit-appearance:none;appearance:none;}
.mp-input:focus{border-color:var(--blue);}
.mp-input::placeholder{color:rgba(0,0,0,.4);}
.mp-row{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:2px solid var(--black);min-height:64px;width:100%;text-align:left;background:none;border-left:none;border-right:none;border-top:none;color:inherit;font:inherit;}
button.mp-row{cursor:pointer;}
button.mp-row:active{background:var(--faint);}
.mp-kv{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 16px;
  border-bottom:2px solid var(--black);}
.mp-kv-key{font-family:var(--f-mono);font-size:11px;letter-spacing:1px;text-transform:uppercase;}
.mp-kv-val{font-family:var(--f-display);font-weight:800;font-size:20px;line-height:1;text-align:right;}
.mp-kv-val.mono{font-family:var(--f-mono);font-weight:400;font-size:13px;}
.mp-action{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px;
  border-bottom:2px solid var(--black);cursor:pointer;background:var(--off);transition:background 80ms;}
.mp-action:active{background:var(--faint);}
.mp-action.blue{background:var(--blue);color:var(--white);}
.mp-action-title{font-family:var(--f-display);font-weight:800;font-size:22px;line-height:1;text-transform:uppercase;}
.mp-action-sub{font-family:var(--f-mono);font-size:11px;letter-spacing:.5px;margin-top:5px;}
.mp-nav{display:flex;border-top:2px solid var(--black);background:var(--black);}
.mp-nav-tab{flex:1;height:64px;display:flex;flex-direction:column;align-items:center;justify-content:center;
  gap:5px;cursor:pointer;color:var(--white);background:var(--black);transition:background 80ms;border:none;}
.mp-nav-tab.active{background:var(--blue);}
.mp-nav-tab:active{background:rgba(255,255,255,.1);}
.mp-nav-lbl{font-family:var(--f-mono);font-size:10px;letter-spacing:.5px;text-transform:uppercase;}
.mp-grid{display:grid;grid-template-columns:1fr 1fr;border-top:2px solid var(--black);border-left:2px solid var(--black);}
.mp-cell{padding:12px 14px;border-right:2px solid var(--black);border-bottom:2px solid var(--black);}
.mp-cell-key{font-family:var(--f-mono);font-size:10px;letter-spacing:1.5px;text-transform:uppercase;}
.mp-cell-val{font-family:var(--f-display);font-weight:800;font-size:22px;line-height:1;margin-top:6px;}
`;
