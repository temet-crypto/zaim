#!/usr/bin/env node
/* A local test copy of the ZAIM API (api/main.py), so every screen can be used
   with made up data. Nothing here is real: no wallet, no chain, no seed, no
   network call. It listens on 127.0.0.1 only and never contacts any host.

     node walk/server.mjs                     start (WALK_PORT, default 8787)
     WALK_API=http://127.0.0.1:8787 npx vite  point the app at it

   Every seed of 12 or more words opens the same made up wallet. What is in it
   is the scenario:

     full       a lived in wallet (the default)
     empty      a brand new wallet on a bare server (no fees, no inscriptions)
     syncing    full, still catching up, with a swap payout on its way
     migrating  full, with a private Ironwood migration part way
     down       the engine, the price feed, the mint and the swap service are down
     viewonly   sign in answers view_only, so sends go through send_with_seed

     curl -s 127.0.0.1:8787/api/__walk/scenario
     curl -s 127.0.0.1:8787/api/__walk/scenario -d '{"name":"empty"}'

   Switching puts the scenario's data back and keeps sign ins. Sign in again
   after switching to or from viewonly (the browser keeps its own flag).

   The AI tab needs a seed with a valid checksum, because the browser derives
   the AI account from it. This made up one works (never fund it):

     panther capital depend emotion still play borrow dumb carbon have strike
     donate air talk feature garden neglect mule basket rice federal smoke
     coconut benefit

   Env: WALK_PORT, WALK_SCENARIO, WALK_LAT / WALK_LNG (where the made up vaults
   sit, default 36.1147 / -115.1728), WALK_TX_ORDER=newest (the engine lists
   oldest first, which is the default here), WALK_RELAY=off (AI tab preview
   mode), WALK_SIGNIN_MAX (sign in limit per 15 minutes, default off),
   WALK_SWAP_SITE (where swap/handoff sends the browser, default a page here).
   Admin password: walk.

   Helpers that only this copy has (things that need another person or a wait
   on the real one):
     POST /api/__walk/pay      {"id": "<request id>"}        someone pays a request
     POST /api/__walk/receive  {"zec": 0.1, "memo": "hi", "from": "mara"}
     POST /api/__walk/seal     {}                            the idle seal: next call is a 401
     POST /api/__walk/unsure   {"on": true}                  every send answers "may still go through"
*/
import http from "node:http";

const PORT = Number(process.env.WALK_PORT || 8787);
const HOST = "127.0.0.1";
const SCENARIOS = ["full", "empty", "syncing", "migrating", "down", "viewonly"];
const LAT0 = Number(process.env.WALK_LAT || 36.1147);
const LNG0 = Number(process.env.WALK_LNG || -115.1728);
const NEWEST_FIRST = process.env.WALK_TX_ORDER === "newest";
const SIGNIN_MAX = Number(process.env.WALK_SIGNIN_MAX || 0);
const SWAP_SITE = (process.env.WALK_SWAP_SITE || `http://${HOST}:${PORT}/__walk/swap`).replace(/\/$/, "");
const ADMIN_PASSWORD = "walk";
// WALK_OLD_API=1 answers the way the server did before the walk's fixes of
// 2026-12-25 (no "unread" flag, no message status, requests paid by amount
// alone), so the screens can be checked against a server not yet updated.
const OLD_API = process.env.WALK_OLD_API === "1";

// ── constants copied from api/main.py ────────────────────────────────────────
const SERVER = "https://zec.rocks:443";
const DEFAULT_SERVERS = [
  ["https://zec.rocks:443", "zec.rocks, global"],
  ["https://na.zec.rocks:443", "zec.rocks, North America"],
  ["https://eu.zec.rocks:443", "zec.rocks, Europe"],
  ["https://sa.zec.rocks:443", "zec.rocks, South America"],
];
const DUST = 10000;
const MEMO_BYTES_MAX = 511;
const MSG_ACTIONS = 4;
const MSG_FEE_USD = 0.03;
const INSCRIPTION_FEE_USD = 1.0;
const SPEND_WINDOW_MIN = 10;
const SWEEP_MIN_ZATS = 20000;
const PART_FEE_ZATS = 10000;
const SHIELD_FLOOR_ZATS = 20000;
const SHIELD_WATCH_MIN = 60;
const SWAP_SLIPPAGE_BPS = 100;
const SWAP_DEADLINE_MIN = 30;
const VAULT_MIN_ZATS = 100000;
const VAULT_MAX_ZATS = 500000000;
const PAYOUT_RESERVE = 30000;
const MAX_RADIUS_M = 2000;
const MAX_ACCURACY_M = 300;
const MAX_WINDOW_SEC = 90 * 86400;
const FUNDING_GRACE_SEC = 2 * 3600;
const MEMO_MAX = 400;
const AI_REPLY_COST_ZATS = 40000;
const AI_SEND_COST_ZATS = 10000;
const AI_INFERENCE_USD = 0.01;
const AI_ZAIM_FEE_USD = 0.30;
const AI_PRICE_BUFFER = 1.10;
const SYNC_TAG = "zaim-sync:v1:";
const SYNC_MAX_CHUNKS = 16;
const SYNC_CHUNK_RE = /^zaim-sync:v1:(\d+)\/(\d+):(\d+):([A-Za-z0-9+/=]+)$/;
const REPLY_TAG_RE = /\n?Reply-to:\s*([a-zA-Z0-9]{20,})\s*$/;
const TERMINAL_SWAP_STATES = ["SUCCESS", "REFUNDED", "FAILED", "EXPIRED", "CANCELLED"];
const OUTCOME_UNKNOWN = "The network did not confirm this transaction, but it may still go through. " +
  "Check your transactions before sending again";
const CATCHING_UP = "Your wallet is still catching up with the network. Try again in a few minutes";
const NOT_ENOUGH = "Not enough ZEC for this amount plus the network fee";
const ZEC_ASSET = { assetId: "nep141:zec.omft.near", decimals: 8, chain: "zcash", symbol: "ZEC" };
const SWAP_ASSETS = {
  BTC: { decimals: 8, chain: "bitcoin", symbol: "BTC" },
  ETH: { decimals: 18, chain: "ethereum", symbol: "ETH" },
  SOL: { decimals: 9, chain: "solana", symbol: "SOL" },
  USDC: { decimals: 6, chain: "solana", symbol: "USDC" },
  "USDC-ETH": { decimals: 6, chain: "ethereum", symbol: "USDC" },
};
const USD = { ZEC: 41.87, BTC: 97250, ETH: 3410, SOL: 188.4, USDC: 1, "USDC-ETH": 1 };   // made up

// The made up phrase wallet/create hands out. Valid checksum, so the browser
// can derive the AI account from it. It is nobody's wallet. Never fund it.
const WALK_SEED = "panther capital depend emotion still play borrow dumb carbon have strike donate " +
  "air talk feature garden neglect mule basket rice federal smoke coconut benefit";

// ── made up identities, the same on every start ──────────────────────────────
function prng(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const B32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const HEX = "0123456789abcdef";
const pick = (r, chars, n) => { let o = ""; for (let i = 0; i < n; i++) o += chars[Math.floor(r() * chars.length)]; return o; };
const maker = (r) => ({
  z: () => "zs1" + pick(r, B32, 75),
  ua: () => "u1" + pick(r, B32, 139),
  uo: () => "u1" + pick(r, B32, 104),          // orchard only unified address
  t: () => "t1" + pick(r, B58, 33),
  txid: () => pick(r, HEX, 64),
  hex: (n) => pick(r, HEX, n),
  btc: () => "bc1q" + pick(r, B32, 38),
  eth: () => "0x" + pick(r, HEX, 40),
  sol: () => pick(r, B58, 44),
  b64: (n) => pick(r, B64, n),
});
const D = maker(prng("zaim-walk-v1"));         // seed data
const R = maker(Math.random);                  // made at run time

// Since NU8 the API hands out Orchard addresses, never Sapling (api/main.py _read_addresses).
const ME = { wn: "zw_" + D.hex(16), view_wn: "zv_" + D.hex(16), z: D.uo(), t: D.t(), ua: D.ua() };
const ESCROW = { z: D.uo(), ua: D.ua(), t: D.t() };
const TREASURY_ADDRESS = D.z();
const FEE_ADDRESS = D.z();
const AI_RELAY_ADDRESS = D.uo();
const PEOPLE = {
  mara: { name: "Mara Quill", address: D.z() },
  tobin: { name: "Tobin Vance", address: D.z() },
  ines: { name: "Ines Okafor", address: D.z() },
};
const OTHER = { a: "zw_" + D.hex(16), b: "zw_" + D.hex(16), az: D.z(), bz: D.z() };
const IDS = {
  vault: { fountain: D.hex(16), newyear: D.hex(16), trail: D.hex(16), pier: D.hex(16), roof: D.hex(16), canyon: D.hex(16), corner: D.hex(16), bridge: D.hex(16) },
  tx: Array.from({ length: 48 }, () => D.txid()),
  req: Array.from({ length: 4 }, () => D.hex(12)),
  reqAddr: Array.from({ length: 4 }, () => D.uo()),
  swap: Array.from({ length: 5 }, () => [D.hex(8), D.hex(4), D.hex(4), D.hex(4), D.hex(12)].join("-")),
  swapAddr: { sol: D.sol(), sol2: D.sol(), t: D.t(), t2: D.t(), btc: D.btc(), btcRefund: D.btc(), solRefund: D.sol(), solDest: D.sol(), eth: D.eth(), solSig: pick(prng("sig"), B58, 88) },
  ins: [D.txid(), D.txid()],
  syncPiece: D.b64(296),
};

// ── small helpers ────────────────────────────────────────────────────────────
class HttpError extends Error { constructor(status, detail) { super(String(detail)); this.status = status; this.detail = detail; } }
const E = (status, detail) => new HttpError(status, detail);
const now = () => Date.now() / 1000;
const DAY = 86400;
// HEIGHT_REF from api/main.py: a mainnet height and when it was mined.
const tip = (t = now()) => 3500506 + Math.floor((t - 1790699875) / 75);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const bytes = (str) => Buffer.byteLength(String(str), "utf8");
const trim = (n, dp = 8) => { const s = Number(n).toFixed(dp); return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s; };
const iso = (t) => new Date(Math.floor(t) * 1000).toISOString().replace(/\.\d{3}Z$/, ".000Z");
const uuid = () => [R.hex(8), R.hex(4), "4" + R.hex(3), "a" + R.hex(3), R.hex(12)].join("-");
// int((Decimal(str(amount)) * 100_000_000).to_integral_value(rounding=ROUND_DOWN))
const toZats = (amount) => Math.floor(Number((Number(amount) * 1e8).toFixed(3)));
const looksLikeAddress = (a) => typeof a === "string" && /^(u1|zs1|t1|t3|utest1|ztestsapling1|tm)[0-9a-zA-Z]{20,}$/.test(a.trim());
function fingerprint(str) {
  let h = 0xcbf29ce484222325n;
  for (const c of Buffer.from(str)) { h ^= BigInt(c); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h.toString(16).padStart(16, "0");
}
function normalizeSeed(phrase) {
  const words = String(phrase || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length < 12 || words.length > 33 || words.some((w) => !/^\p{L}+$/u.test(w))) {
    throw E(400, "That does not look like a seed phrase (12 to 24 words)");
  }
  return words.join(" ");
}
function normalizeUfvk(ufvk) {
  const u = String(ufvk || "").trim();
  if (!/^uview(test)?1[a-z0-9]{100,2000}$/.test(u)) throw E(400, "That does not look like a unified full viewing key");
  if (u.startsWith("uviewtest1")) throw E(400, "That viewing key is for the wrong network");
  return u;
}
function validateServer(url) {
  url = String(url || "").trim();
  if (!url) return SERVER;
  if (!url.startsWith("https://")) throw E(400, "The indexer address must start with https://");
  if (!DEFAULT_SERVERS.some(([u]) => u === url)) throw E(400, "That indexer is not on this instance's allowlist");
  return url;
}
function haversine(lat1, lng1, lat2, lng2) {
  const R0 = 6371000, rad = (d) => d * Math.PI / 180;
  const dp = rad(lat2 - lat1), dl = rad(lng2 - lng1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dl / 2) ** 2;
  return R0 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
const offset = (north, east) => ({ lat: LAT0 + north / 111320, lng: LNG0 + east / (111320 * Math.cos(LAT0 * Math.PI / 180)) });

// ── price (made up, moves a little each minute) ──────────────────────────────
function price(s) {
  if (s.name === "down") return { usd: null, usd_24h_change: null, updated_at: null, age_seconds: null, source: null };
  const t = now(), minute = Math.floor(t / 60);
  const usd = Math.round((USD.ZEC + Math.sin(minute / 7) * 0.35) * 100) / 100;
  const chg = Math.round((-2.36 + Math.sin(minute / 11) * 0.4) * 1e6) / 1e6;
  const updated = minute * 60 + 0.25;
  return { usd, usd_24h_change: chg, updated_at: updated, age_seconds: Math.floor(t - updated), source: "kraken" };
}
const zecUsd = (s) => (s.name === "down" ? 0.0 : price(s).usd);
const usdToZats = (usd, zec) => (zec ? Math.round(usd / zec * 1e8) : 0);
function msgFeeZats(s) {
  if (!s.cfg.msgFee) return 0;
  const z = usdToZats(MSG_FEE_USD, zecUsd(s));
  return z >= DUST ? z : 0;
}

// ── the AI relay's side of ZAI1, from the app's own protocol module ──────────
let zai = null;
try {
  const P = await import(new URL("../src/ai/protocol.js", import.meta.url).href);
  const kp = P.newEphemeralKeypair();
  zai = { P, sk: kp.sk, pk: kp.pk };
} catch (e) {
  console.log(`[walk] AI relay off, the tab runs in preview: ${e.message}`);
}
const RELAY_ON = !!zai && process.env.WALK_RELAY !== "off";

// ── state ────────────────────────────────────────────────────────────────────
const sessions = new Map();     // token -> session, kept across scenario switches
const signinHits = [];
let walletSealed = false;       // the idle seal, set by /api/__walk/seal
let S = null;                   // everything else; replaced on every switch

const pool = (notes = []) => ({ notes: [...notes], unc: 0 });
function blank(name) {
  return {
    name, t0: now(),
    cfg: { inscriptions: true, msgFee: true, feeBps: 50, relay: RELAY_ON },
    pools: { sapling: pool(), orchard: pool(), ironwood: pool(), transparent: pool() },
    txs: [],                    // the engine's value_transfers, oldest first
    selfAddrs: new Set(),
    requests: [], syncSets: new Map(),
    swaps: new Map(), swapScripts: new Map(),
    vaults: new Map(),
    inscriptions: [],
    feeTotal: 0, walletServer: null,
    shieldWatch: null, shieldJob: false, syncFrom: null,
    migration: null, plan: null,
    ai: { pool: pool(), inbox: [] },
    jobs: [],
  };
}
function later(s, sec, fn, tag = "") { s.jobs.push({ at: now() + sec, fn, tag }); }
function advance() {
  const s = S;
  if (!s) return;
  for (let guard = 0; guard < 500; guard++) {
    const t = now();
    s.jobs.sort((a, b) => a.at - b.at);
    if (!s.jobs.length || s.jobs[0].at > t) break;
    const j = s.jobs.shift();
    try { j.fn(); } catch (e) { console.error("[walk] job failed:", e); }
  }
  sweep(s);
}

const cap = (p) => p[0].toUpperCase() + p.slice(1);
function balanceJson(pools) {
  const out = {};
  for (const p of ["orchard", "sapling", "ironwood", "transparent"]) {
    const c = sum(pools[p].notes), u = pools[p].unc;
    out[`confirmed_${p}_balance`] = c; out[`unconfirmed_${p}_balance`] = u; out[`total_${p}_balance`] = c + u;
  }
  // _alias_balance in api/main.py
  for (const p of ["sapling", "transparent", "orchard", "ironwood"]) out[`${p}_balance`] = out[`confirmed_${p}_balance`];
  out.shielded_balance = out.sapling_balance + out.orchard_balance + out.ironwood_balance;
  out.pending_balance = ["sapling", "orchard", "ironwood", "transparent"].reduce((n, p) => n + out[`unconfirmed_${p}_balance`], 0);
  return out;
}
const aiPools = (s) => ({ sapling: pool(), orchard: pool(), ironwood: s.ai.pool, transparent: pool() });
function syncPct(s) {
  if (s.syncFrom == null) return null;
  const pct = 38 + (now() - s.syncFrom) / 5;
  return pct >= 100 ? null : Math.round(pct * 10) / 10;
}
const listTxs = (s) => (NEWEST_FIRST ? [...s.txs].reverse() : s.txs);

function takeNotes(pools, need) {
  if (sum(pools.map((p) => sum(p.notes))) < need) return null;
  const first = pools[0];
  const single = [...first.notes].sort((a, b) => a - b).find((n) => n >= need);
  if (single != null) { first.notes.splice(first.notes.indexOf(single), 1); return single; }
  let got = 0;
  for (const p of pools) {
    p.notes.sort((a, b) => b - a);
    while (p.notes.length && got < need) got += p.notes.shift();
    if (got >= need) break;
  }
  return got;
}

/** quicksend from the main wallet. outputs: [{address, amount (zats), memo?}] */
let sendsUnsure = false;   // POST /api/__walk/unsure {"on": true}
function spend(s, session, outputs, opt = {}) {
  if (s.name === "down" || sendsUnsure) throw E(502, OUTCOME_UNKNOWN);
  // A viewing key cannot sign. The engine's own words for that are not in the
  // repo; main.py turns any spend failure it does not know into this 502.
  if (session && session.view_only && !opt.seed) throw E(502, OUTCOME_UNKNOWN);
  for (const o of outputs) if (!looksLikeAddress(o.address)) throw E(500, "CLI error: Error: Invalid address");
  if (syncPct(s) != null) throw E(409, CATCHING_UP);
  const fee = 5000 * Math.max(2, outputs.length + 1);       // ZIP 317, roughly
  const isSelf = (a) => a === ME.z || a === ME.ua || s.selfAddrs.has(a);
  const ext = outputs.filter((o) => !isSelf(o.address));
  const need = sum(ext.map((o) => o.amount)) + fee;
  // While a migration runs, the Orchard notes are spoken for.
  const from = s.migration ? [s.pools.ironwood, s.pools.sapling] : [s.pools.ironwood, s.pools.orchard, s.pools.sapling];
  const got = takeNotes(from, need);
  if (got == null) throw E(400, NOT_ENOUGH);
  const change = got - need;
  s.pools.ironwood.unc += change;
  const txid = R.txid(), t = now();
  const vt = (kind, value, memos, to) => ({
    txid, datetime: Math.floor(t), status: "transmitted", blockheight: tip(t) + 1, transaction_fee: fee,
    zec_price: null, kind, value, recipient_address: to, pool_received: null, memos,
  });
  const vts = [];
  if (ext.length) {
    const by = new Map();
    for (const o of ext) {
      if (!by.has(o.address)) by.set(o.address, { value: 0, memos: [] });
      const g = by.get(o.address); g.value += o.amount; if (o.memo) g.memos.push(o.memo);
    }
    for (const [to, g] of by) vts.push(vt("sent", g.value, g.memos, to));
  } else {
    const memos = outputs.filter((o) => o.memo).map((o) => o.memo);
    vts.push(vt(memos.length ? "memo-to-self" : "send-to-self", sum(outputs.map((o) => o.amount)), memos, null));
  }
  s.txs.push(...vts);
  later(s, 6, () => vts.forEach((v) => { v.status = "mempool"; }));
  later(s, 20, () => {
    vts.forEach((v) => { v.status = "confirmed"; v.blockheight = tip(); });
    s.pools.ironwood.unc -= change;
    if (change > 0) s.pools.ironwood.notes.push(change);
    if (opt.onConfirm) opt.onConfirm(txid);
  });
  return { txid, fee, result: { txids: [txid] } };
}

function receive(s, { value, memo = "", pool: p = "ironwood", pending = true }) {
  const t = now(), txid = R.txid();
  const v = {
    txid, datetime: Math.floor(t), status: pending ? "mempool" : "confirmed", blockheight: tip(t) + (pending ? 1 : 0),
    transaction_fee: null, zec_price: null, kind: "received", value, recipient_address: null,
    pool_received: cap(p), memos: memo ? [memo] : [],
  };
  s.txs.push(v);
  if (pending) {
    s.pools[p].unc += value;
    later(s, 20, () => { v.status = "confirmed"; v.blockheight = tip(); s.pools[p].unc -= value; s.pools[p].notes.push(value); });
  } else {
    s.pools[p].notes.push(value);
  }
  return txid;
}

function hist(s, { ago, kind, value, memo = "", to = null, pool: p = null, txid, fee = null, status = "confirmed" }) {
  const t = s.t0 - ago;
  const v = {
    txid, datetime: Math.floor(t), status, blockheight: tip(t), transaction_fee: kind === "received" ? null : (fee ?? 10000),
    zec_price: null, kind, value, recipient_address: to, pool_received: p ? cap(p) : null, memos: memo ? [memo] : [],
  };
  s.txs.push(v);
  return v;
}

/** What periodic_sync, auto_shield, reconcile_vaults and the shield watch do on the real one. */
function sweep(s) {
  if (s.name === "down") return;
  const t = now();
  const tz = sum(s.pools.transparent.notes);
  if (tz > SHIELD_FLOOR_ZATS && !s.shieldJob && s.name !== "viewonly") {
    s.shieldJob = true;
    later(s, 90, () => {
      const v = sum(s.pools.transparent.notes), fee = 10000;
      s.shieldJob = false;
      if (v <= SHIELD_FLOOR_ZATS) return;
      s.pools.transparent.notes = [];
      const got = v - fee, at = now();
      const row = {
        txid: R.txid(), datetime: Math.floor(at), status: "transmitted", blockheight: tip(at) + 1, transaction_fee: fee,
        zec_price: null, kind: "shield", value: got, recipient_address: null, pool_received: null, memos: [],
      };
      s.txs.push(row);
      s.pools.ironwood.unc += got;
      later(s, 20, () => { row.status = "confirmed"; row.blockheight = tip(); s.pools.ironwood.unc -= got; s.pools.ironwood.notes.push(got); });
    });
  }
  if (s.shieldWatch) {
    const w = s.shieldWatch;
    if (tz >= SHIELD_FLOOR_ZATS && !w.seen) w.seen = true;
    if (t > w.until || (w.seen && tz < SHIELD_FLOOR_ZATS)) s.shieldWatch = null;
  }
  for (const v of s.vaults.values()) {
    if (v.status === "funding" && t - v.created > FUNDING_GRACE_SEC) v.status = "unfunded";
    if (v.status === "armed" && t > v.closes_at) refundVault(s, v, "expired");
  }
}

// ── scenario data ────────────────────────────────────────────────────────────
function quoteView(direction, asset, amount, deadline) {
  const inSym = direction === "buy" ? asset : "ZEC", outSym = direction === "buy" ? "ZEC" : asset;
  const inUsd = amount * USD[inSym];
  const out = inUsd * 0.994 / USD[outSym];
  const outDec = direction === "buy" ? 8 : Math.min(8, SWAP_ASSETS[asset].decimals);
  const outUnits = direction === "buy" ? 8 : SWAP_ASSETS[asset].decimals;
  return {
    amount_in: trim(amount, 8),
    amount_in_usd: inUsd.toFixed(4),
    amount_out: trim(out, outDec),
    amount_out_usd: (inUsd * 0.994).toFixed(4),
    min_amount_out: BigInt(Math.floor(out * (1 - SWAP_SLIPPAGE_BPS / 10000) * 10 ** Math.min(outUnits, 9))) * 10n ** BigInt(Math.max(0, outUnits - 9)) + "",
    time_estimate_sec: { bitcoin: 900, ethereum: 180, solana: 45 }[SWAP_ASSETS[asset].chain],
    deadline,
  };
}
function baseUnits(amountStr, decimals) {
  const raw = String(amountStr).trim();
  const n = Number(raw);
  if (raw === "" || Number.isNaN(n)) throw E(400, "Invalid amount");
  if (n <= 0) throw E(400, "Amount must be positive");
  let units;
  const m = /^\+?(\d*)\.?(\d*)$/.exec(raw);
  if (m) units = BigInt((m[1] || "0") + (m[2] || "").padEnd(decimals, "0").slice(0, decimals));
  else units = BigInt(Math.floor(n * 10 ** Math.min(decimals, 9))) * 10n ** BigInt(Math.max(0, decimals - 9));
  if (units <= 0n) throw E(400, "Amount too small");
  return units.toString();
}

function seedEmpty(name) {
  const s = blank(name);
  s.cfg = { inscriptions: false, msgFee: false, feeBps: 0, relay: RELAY_ON };
  return s;
}

function seedFull(name) {
  const s = blank(name);
  const t0 = s.t0, tx = IDS.tx, P = PEOPLE;
  const reply = (who) => `\nReply-to: ${who}`;

  // Several small notes, so a few sends in a row each find one to spend while
  // the change from the last send is still waiting for its confirmation.
  s.pools.ironwood.notes = [120000000, 64500000, 25000000, 6000000, 3000000, 2000000, 1000000];
  s.pools.orchard.notes = [38000000, 4250000];
  s.pools.sapling.notes = [1500000];
  s.pools.transparent.notes = [12000];

  // History, oldest first, the order the engine lists it in.
  hist(s, { ago: 41 * DAY, kind: "received", value: 150000000, memo: "Opening balance from cold storage", pool: "orchard", txid: tx[0] });
  hist(s, { ago: 33 * DAY, kind: "received", value: 25000000, memo: "For the tickets. Thanks again" + reply(P.mara.address), pool: "orchard", txid: tx[1] });
  hist(s, { ago: 30 * DAY, kind: "sent", value: 10000000, memo: "Invoice 114", to: P.tobin.address, txid: tx[2], fee: 15000 });
  hist(s, { ago: 30 * DAY, kind: "sent", value: 50000, to: FEE_ADDRESS, txid: tx[2], fee: 15000 });
  hist(s, { ago: 27 * DAY, kind: "received", value: DUST, memo: "Welcome to ZAIM. This memo is shielded end to end." + reply(P.ines.address), pool: "ironwood", txid: tx[3] });
  hist(s, { ago: 27 * DAY - 600, kind: "sent", value: DUST, memo: "Thanks, it works." + reply(ME.z), to: P.ines.address, txid: tx[4], fee: 25000 });
  hist(s, { ago: 27 * DAY - 600, kind: "sent", value: 71650, to: TREASURY_ADDRESS, txid: tx[4], fee: 25000 });
  hist(s, { ago: 21 * DAY, kind: "received", value: 3210000, pool: "transparent", txid: tx[5] });
  hist(s, { ago: 21 * DAY - 240, kind: "shield", value: 3200000, txid: tx[6], fee: 10000 });
  hist(s, { ago: 18 * DAY, kind: "send-to-self", value: 20000000, txid: tx[7], fee: 10000 });
  // One that never went: no block, nothing moved. The screen must not call it sent.
  hist(s, { ago: 2 * DAY, kind: "sent", value: 4000000, memo: "Rent share", to: ESCROW.z, txid: "fa11ed".padEnd(64, "0"), status: "failed" }).blockheight = 0;
  const syncTs = Math.floor(t0 - 9 * DAY);
  hist(s, { ago: 9 * DAY, kind: "memo-to-self", value: DUST, memo: `${SYNC_TAG}1/1:${syncTs}:${IDS.syncPiece}`, txid: tx[8], fee: 10000 });
  s.syncSets.set(syncTs, Object.values(P).map((p) => ({ name: p.name, address: p.address })));
  hist(s, { ago: 8 * DAY, kind: "sent", value: 5000000 + PAYOUT_RESERVE, memo: `zaim-vault:${IDS.vault.fountain}`, to: ESCROW.z, txid: tx[9], fee: 10000 });
  hist(s, { ago: 7 * DAY, kind: "received", value: 5000000, memo: "Happy birthday from the whole crew", pool: "ironwood", txid: tx[10] });
  hist(s, { ago: 6 * DAY, kind: "received", value: 40000000, memo: "Logo work, part one", pool: "ironwood", txid: tx[11] });
  hist(s, { ago: 5 * DAY, kind: "received", value: DUST, memo: "Lunch Friday? I owe you for the tickets." + reply(P.mara.address), pool: "ironwood", txid: tx[12] });
  hist(s, { ago: 5 * DAY - 900, kind: "sent", value: DUST, memo: "Friday works. Bring the receipts." + reply(ME.z), to: P.mara.address, txid: tx[13], fee: 25000 });
  hist(s, { ago: 5 * DAY - 900, kind: "sent", value: 71650, to: TREASURY_ADDRESS, txid: tx[13], fee: 25000 });
  hist(s, { ago: 4 * DAY, kind: "received", value: 2000000, memo: "ZAIM vault returned: Rooftop Gift", pool: "ironwood", txid: tx[14] });
  hist(s, { ago: 3 * DAY, kind: "sent", value: DUST, memo: "Did the invoice come through?" + reply(ME.z), to: P.tobin.address, txid: tx[15], fee: 25000 });
  hist(s, { ago: 3 * DAY, kind: "sent", value: 71650, to: TREASURY_ADDRESS, txid: tx[15], fee: 25000 });
  hist(s, { ago: 2 * DAY, kind: "received", value: DUST, memo: "Got it. Paying tonight." + reply(P.tobin.address), pool: "ironwood", txid: tx[16] });
  hist(s, { ago: 1 * DAY, kind: "received", value: 2500000, memo: "Coffee run", pool: "ironwood", txid: tx[17] });
  // One payment still in flight. It confirms ten minutes after the switch.
  const pend = [
    hist(s, { ago: 40, kind: "sent", value: 1500000, to: P.tobin.address, txid: tx[18], fee: 15000, status: "transmitted" }),
    hist(s, { ago: 40, kind: "sent", value: 7500, to: FEE_ADDRESS, txid: tx[18], fee: 15000, status: "transmitted" }),
  ];
  pend.forEach((v) => { v.blockheight = tip(t0) + 1; });
  const change = 5000000 - 1500000 - 7500 - 15000;
  s.pools.ironwood.unc += change;
  later(s, 600, () => {
    pend.forEach((v) => { v.status = "confirmed"; v.blockheight = tip(); });
    s.pools.ironwood.unc -= change; s.pools.ironwood.notes.push(change);
  });
  s.feeTotal = 71650 * 3;

  // Payment requests: two paid, two open.
  const mkReq = (i, zats, memo, ago, paid, txid) => {
    const address = IDS.reqAddr[i];
    s.selfAddrs.add(address);
    return { id: IDS.req[i], address, zats, zec: zats / 1e8, memo, uri: zip321(address, zats, memo), created: t0 - ago, paid, txid };
  };
  s.requests = [
    mkReq(0, 8000000, "", 3 * 3600, false, ""),
    mkReq(1, 120000000, "Deposit for the cabin", 2 * DAY, false, ""),
    mkReq(2, 2500000, "Coffee run", 2 * DAY + 3600, true, tx[17]),
    mkReq(3, 40000000, "Logo work, part one", 7 * DAY, true, tx[11]),
  ];

  // Swaps, both directions, across statuses.
  const A = IDS.swapAddr;
  const mkSwap = (i, o) => {
    const amount = Number(o.amount);
    const origin = o.direction === "buy" ? SWAP_ASSETS[o.asset] : ZEC_ASSET;
    const created = t0 - o.ago;
    const rec = {
      id: IDS.swap[i], user_id: ME.wn, direction: o.direction, asset: o.asset, chain: SWAP_ASSETS[o.asset].chain,
      amount_units: baseUnits(o.amount, origin.decimals), deposit_address: o.deposit, deposit_memo: "",
      recipient: o.direction === "buy" ? ME.t : o.other, refund_to: o.direction === "buy" ? o.other : ME.t,
      quote: quoteView(o.direction, o.asset, amount, iso(created + SWAP_DEADLINE_MIN * 60)),
      status: o.status, created, updated: created + (o.took || 0), correlation_id: uuid(), txid: o.txid || "",
    };
    if (o.details) rec.details = { amount_in: rec.quote.amount_in, amount_out: trim(Number(rec.quote.amount_out) * 0.9991, 8), dest_tx: o.details };
    s.swaps.set(rec.id, rec);
    if (o.script) s.swapScripts.set(rec.id, { steps: o.script, i: 0 });
  };
  mkSwap(0, { direction: "buy", asset: "SOL", amount: "2.5", ago: 21 * DAY + 900, status: "SUCCESS", deposit: A.sol, other: A.solRefund, took: 95, details: tx[5] });
  mkSwap(1, { direction: "sell", asset: "USDC", amount: "1.2", ago: 12 * DAY, status: "SUCCESS", deposit: A.t, other: A.solDest, took: 140, txid: tx[19], details: A.solSig });
  mkSwap(2, { direction: "buy", asset: "BTC", amount: "0.004", ago: 3 * DAY, status: "REFUNDED", deposit: A.btc, other: A.btcRefund, took: 2400 });
  mkSwap(3, { direction: "sell", asset: "ETH", amount: "0.6", ago: 120, status: "READY_TO_SEND", deposit: A.t2, other: A.eth });
  mkSwap(4, { direction: "buy", asset: "USDC", amount: "150", ago: 60, status: "AWAITING_DEPOSIT", deposit: A.sol2, other: A.solRefund,
    script: ["PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX", "INCOMPLETE_DEPOSIT", "INCOMPLETE_DEPOSIT", "REFUNDED"] });

  // GeoVaults: six of mine across server statuses, two near the walker that are not.
  const V = IDS.vault;
  const mkVault = (id, o) => {
    const at = offset(o.north, o.east);
    s.vaults.set(id, {
      id, creator_wn: o.other ? OTHER.a : ME.wn, creator_address: o.other ? OTHER.az : ME.z,
      label: o.label, lat: at.lat, lng: at.lng, radius: o.radius, zats: o.zats, funded_zats: o.zats + PAYOUT_RESERVE,
      message_enc: o.message ? "enc" : "", message: o.message || "",       // the real one keeps only the encrypted form
      target_address: o.target || "", opens_at: t0 + o.opens, closes_at: t0 + o.closes,
      status: o.status, fund_txid: o.fund ?? R.txid(), created: t0 + o.created,
      claimed_wn: o.claimed_wn || "", claimed_address: o.claimed_wn ? OTHER.bz : "", claim_txid: o.claim_txid || "",
      claimed_at: o.claim_txid ? t0 - 3 * DAY : 0, attempts: o.attempts || [],
      ...(o.refund_txid ? { refund_txid: o.refund_txid, refunded_at: t0 - 4 * DAY } : {}),
    });
  };
  mkVault(V.fountain, { label: "Fountain Drop", north: 420, east: -310, radius: 60, zats: 5000000, message: "Look under the third bench.", opens: -2 * DAY, closes: 3 * DAY, status: "armed", created: -8 * DAY, fund: tx[9] });
  mkVault(V.newyear, { label: "New Year Cache", north: -1500, east: 2200, radius: 100, zats: 10000000, target: P.mara.address, opens: 6 * DAY, closes: 9 * DAY, status: "armed", created: -1 * DAY });
  mkVault(V.trail, { label: "Trailhead Stash", north: 5200, east: -3900, radius: 150, zats: 2000000, message: "Water is in the blue cooler.", opens: 3600, closes: 2 * DAY, status: "funding", created: -90, fund: "" });
  mkVault(V.pier, { label: "Pier Envelope", north: -800, east: -640, radius: 40, zats: 3000000, message: "You earned it.", opens: -10 * DAY, closes: -1 * DAY, status: "claimed", created: -11 * DAY, claimed_wn: OTHER.b, claim_txid: IDS.tx[20],
    attempts: [{ wn: OTHER.b, at: t0 - 3 * DAY - 300, dist: 212, acc: 18 }, { wn: OTHER.b, at: t0 - 3 * DAY, dist: 21, acc: 9 }] });
  mkVault(V.roof, { label: "Rooftop Gift", north: 260, east: 980, radius: 30, zats: 2000000, opens: -12 * DAY, closes: -4 * DAY, status: "expired", created: -13 * DAY, refund_txid: tx[14] });
  mkVault(V.canyon, { label: "Canyon Marker", north: 7600, east: 4100, radius: 200, zats: 8000000, message: "Sunrise is worth it.", opens: -5 * DAY, closes: 1 * DAY, status: "review", created: -6 * DAY, claimed_wn: OTHER.b,
    attempts: [{ wn: OTHER.b, at: t0 - 7200, dist: 64, acc: 22 }] });
  mkVault(V.corner, { other: true, label: "Corner Cache", north: 18, east: 12, radius: 80, zats: 1500000, message: "You found it. Coffee is on me.", opens: -1 * DAY, closes: 5 * DAY, status: "armed", created: -2 * DAY });
  mkVault(V.bridge, { other: true, label: "Bridge Bonus", north: 900, east: 700, radius: 100, zats: 3000000, opens: -3 * 3600, closes: 2 * DAY, status: "armed", created: -1 * DAY });

  // Inscriptions: one text, one small image.
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="#f4f1ea"/><rect x="12" y="12" width="34" height="34" fill="#1f3bff"/><circle cx="66" cy="30" r="17" fill="#19c3a6"/><path d="M12 84h72L48 54z" fill="#111"/></svg>';
  s.inscriptions = [
    { id: IDS.ins[0] + "i0", contentType: "text/plain;charset=utf-8", contentBase64: Buffer.from("For Ines, who taught me to read the stars.").toString("base64"), height: tip(t0 - 14 * DAY), address: ME.t },
    { id: IDS.ins[1] + "i0", contentType: "image/svg+xml", contentBase64: Buffer.from(svg).toString("base64"), height: tip(t0 - 6 * DAY), address: ME.t },
  ];

  s.ai.pool.notes = [1000000, 1000000, 1000000, 1000000, 1000000];
  return s;
}

function seedScenario(name) {
  if (name === "empty") return seedEmpty(name);
  const s = seedFull(name);
  if (name === "syncing") {
    s.syncFrom = s.t0;
    s.shieldWatch = { until: s.t0 + SHIELD_WATCH_MIN * 60, seen: false };
    later(s, 60, () => receive(s, { value: 3210000, pool: "transparent", pending: false }));   // the swap payout lands in the open
  }
  if (name === "migrating") {
    const sizes = [10000000, 10000000, 10000000, 1000000, 1000000, 100000, 100000];
    const residual = 60000, done = 3;
    const parts = sizes.map((zats, i) => ({ zats, done: i < done, at: s.t0 + (i < done ? -(done - i) * 3600 : (i - done + 1) * 90) }));
    s.migration = { mode: "private", started: Math.floor(s.t0 - 4 * 3600), plannedUntil: 0, splitUntil: 0, parts, residual };
    const left = parts.filter((p) => !p.done);
    s.pools.orchard.notes = [sum(left.map((p) => p.zats + PART_FEE_ZATS)) + residual];
    s.pools.ironwood.notes.push(...parts.filter((p) => p.done).map((p) => p.zats));
    for (const p of left) later(s, p.at - s.t0, () => confirmPart(s, p), "mig");
  }
  return s;
}

// ── things several routes share ──────────────────────────────────────────────
function zip321(address, zats, memo) {
  let uri = `zcash:${address}?amount=${trim(zats / 1e8, 8)}`;
  if (memo) uri += `&memo=${Buffer.from(memo, "utf8").toString("base64url")}`;
  return uri;
}
function splitReplyTag(memo) {
  const m = REPLY_TAG_RE.exec(memo);
  if (!m) return [memo, ""];
  return [memo.replace(REPLY_TAG_RE, "").trimEnd(), m[1]];
}
function padOutputs(outputs, selfAddr, target) {
  if (!selfAddr) return outputs;
  const padded = [...outputs];
  while (padded.length < target) padded.push({ address: selfAddr, amount: DUST });
  return padded;
}
function appFee(s, zats) {
  return s.cfg.feeBps > 0 ? Math.floor(zats * s.cfg.feeBps / 10000) : 0;
}
function spendOnce(s, session, seedPhrase, outputs) {
  const wn = "zw_" + fingerprint(normalizeSeed(seedPhrase));
  if (session.wallet_name.startsWith("zv_")) {
    const expected = session.spend_wallet;
    if (expected && expected !== wn) throw E(403, "That seed does not match this session");
  }
  const r = spend(s, session, outputs, { seed: true });
  session.spend_wallet = wn;
  return r.txid;
}
function engineRead(s) { if (s.name === "down") throw E(504, "Timeout"); }

function vaultPublic(v, lat = null, lng = null) {
  const mine = v.creator_wn === ME.wn, byMe = v.claimed_wn === ME.wn;
  const out = {
    id: v.id, label: v.label, lat: v.lat, lng: v.lng, radius: v.radius, zec: v.zats / 1e8, status: v.status,
    opens_at: v.opens_at, closes_at: v.closes_at, has_message: !!v.message_enc, gated: !!v.target_address,
    mine, created: v.created, claimed_by_me: byMe, claim_txid: mine || byMe ? v.claim_txid : "", fund_txid: mine ? v.fund_txid : "",
  };
  if (lat != null && lng != null) out.distance_m = Math.floor(haversine(lat, lng, v.lat, v.lng));
  return out;
}
/** _refund_vault: escrow -> creator. Returns true when the refund went out. */
function refundVault(s, v, finalStatus) {
  if (s.name === "down") { v.status = "review"; return false; }     // a timed out payout is ambiguous
  const memo = `ZAIM vault returned: ${v.label}`.trim().slice(0, MEMO_MAX);
  v.refund_txid = v.creator_wn === ME.wn ? receive(s, { value: v.zats, memo }) : R.txid();
  v.status = finalStatus;
  v.refunded_at = now();
  return true;
}

function confirmPart(s, p) {
  if (!s.migration || p.done) return;
  p.done = true;
  const have = sum(s.pools.orchard.notes);
  const moved = Math.min(p.zats, Math.max(0, have - PART_FEE_ZATS));
  const left = Math.max(0, have - moved - PART_FEE_ZATS);
  s.pools.orchard.notes = left > 0 ? [left] : [];
  if (moved > 0) s.pools.ironwood.notes.push(moved);
  if (s.migration.parts.every((x) => x.done)) later(s, 30, () => { s.migration = null; }, "mig");   // _drive_migration clears the marker
}
function planPrivate(orchard) {
  const parts = [];
  let rem = orchard;
  for (const d of [10000000, 1000000, 100000]) while (rem >= d + PART_FEE_ZATS && parts.length < 40) { parts.push(d); rem -= d + PART_FEE_ZATS; }
  let splitTx = Math.ceil(parts.length / 4), splitFee = splitTx * 10000;
  while (parts.length && rem < splitFee) { rem += parts.pop() + PART_FEE_ZATS; splitTx = Math.ceil(parts.length / 4); splitFee = splitTx * 10000; }
  if (!parts.length) return null;
  return { parts, split_transactions: splitTx, split_fee: splitFee, residual: rem - splitFee, plan_hash: R.hex(64) };
}
function migrationWallet(session, seedPhrase) {
  const wn = session.wallet_name;
  if (wn.startsWith("zw_")) return wn;
  if (!wn.startsWith("zv_")) throw E(400, "This wallet cannot migrate");
  if (session.migration_wallet && !seedPhrase) return session.migration_wallet;
  if (!seedPhrase) throw E(400, "Moving funds needs your seed. It is used for this and not kept");
  const spendWn = "zw_" + fingerprint(normalizeSeed(seedPhrase));
  if (session.spend_wallet && session.spend_wallet !== spendWn) throw E(403, "That seed does not match this session");
  session.spend_wallet = spendWn;
  session.migration_wallet = spendWn;
  return spendWn;
}

async function gzipLength(buf) {
  const cs = new CompressionStream("gzip");
  const w = cs.writable.getWriter();
  w.write(buf); w.close();
  let n = 0;
  const r = cs.readable.getReader();
  for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; }
  return n;
}

/** The relay: open the question, seal a canned answer to the request's one time key. */
async function relayAnswer(s, chunksB64) {
  const P = zai.P;
  const parsed = chunksB64.map((c) => P.parseRequestMemo(new Uint8Array(Buffer.from(c, "base64")))).sort((a, b) => a.chunkI - b.chunkI);
  const first = parsed[0];
  let question = "";
  try {
    const sealed = new Uint8Array(Buffer.concat(parsed.map((p) => Buffer.from(p.payload))));
    question = await P.decompress(await P.open(sealed, zai.sk));
  } catch (e) { /* answer anyway */ }
  const failed = question.trim().toLowerCase().startsWith("/fail");
  const text = failed
    ? "I could not answer that one. Try asking it another way."
    // A made up answer, written as a real one reads: what shows on a screen in
    // the test copy is looked at like any other screen. It still travels the
    // real way (sealed to the question's one time key, split across memos,
    // mixed with decoys), so reading it at all proves the round trip.
    : `You asked: "${question.slice(0, 120)}"\n\n` +
      "A shielded memo is a short note that rides inside a private Zcash payment. The chain keeps it sealed, " +
      "and only the wallet it was sent to can open it. People use memos to say what a payment is for.";
  const sealedReply = await P.seal(await P.compress(text), first.ephPk);
  const memos = P.buildReplyMemos(failed ? P.TYPE.ERR : P.TYPE.REP, first.reqId, sealedReply, 180);
  while (memos.length < 8) {
    const d = new Uint8Array(P.MEMO_MAX);
    crypto.getRandomValues(d);
    d.set(P.MAGIC, 0); d[4] = P.TYPE.DUMMY;
    memos.push(d);
  }
  memos.sort(() => Math.random() - 0.5);
  const txid = R.txid();
  later(s, 8, () => {
    const at = Math.floor(now());
    for (const m of memos) s.ai.inbox.push({ memo_b64: Buffer.from(m).toString("base64"), txid, datetime: at });
  });
}

// ── request validation, shaped like FastAPI's 422 ────────────────────────────
const REQUIRED = Symbol("required");
function coerce(type, v) {
  const bad = (t, msg) => ({ err: [t, msg] });
  switch (type) {
    case "str": return typeof v === "string" ? { v } : bad("string_type", "Input should be a valid string");
    case "ostr": return v === null || typeof v === "string" ? { v } : bad("string_type", "Input should be a valid string");
    case "float":
      if (typeof v === "number") return { v };
      if (typeof v === "boolean") return { v: v ? 1 : 0 };
      if (typeof v === "string") return v.trim() !== "" && Number.isFinite(Number(v)) ? { v: Number(v) } : bad("float_parsing", "Input should be a valid number, unable to parse string as a number");
      return bad("float_type", "Input should be a valid number");
    case "oint": if (v === null) return { v };
    // falls through
    case "int":
      if (typeof v === "number") return Number.isInteger(v) ? { v } : bad("int_from_float", "Input should be a valid integer, got a number with a fractional part");
      if (typeof v === "boolean") return { v: v ? 1 : 0 };
      if (typeof v === "string") return /^\s*[+-]?\d+\s*$/.test(v) ? { v: Number(v) } : bad("int_parsing", "Input should be a valid integer, unable to parse string as an integer");
      return bad("int_type", "Input should be a valid integer");
    case "bool":
      if (typeof v === "boolean") return { v };
      if (v === 0 || v === 1) return { v: !!v };
      if (typeof v === "string" && /^(true|false|1|0|yes|no|on|off|t|f|y|n)$/i.test(v)) return { v: /^(true|1|yes|on|t|y)$/i.test(v) };
      return bad("bool_parsing", "Input should be a valid boolean, unable to interpret input");
    case "list": case "listdict": case "liststr":
      return Array.isArray(v) ? { v } : bad("list_type", "Input should be a valid list");
    default: return { v };
  }
}
function validate(body, spec) {
  if (body === undefined) throw E(422, [{ type: "missing", loc: ["body"], msg: "Field required", input: null }]);
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw E(422, [{ type: "model_attributes_type", loc: ["body"], msg: "Input should be a valid dictionary or object to extract fields from", input: body }]);
  }
  const errs = [], out = {};
  for (const [k, [type, def]] of Object.entries(spec)) {
    const v = body[k];
    if (v === undefined) {
      if (def === REQUIRED) errs.push({ type: "missing", loc: ["body", k], msg: "Field required", input: body });
      else out[k] = def;
      continue;
    }
    const c = coerce(type, v);
    if (c.err) { errs.push({ type: c.err[0], loc: ["body", k], msg: c.err[1], input: v }); continue; }
    if (type === "listdict") v.forEach((x, i) => { if (x === null || typeof x !== "object" || Array.isArray(x)) errs.push({ type: "dict_type", loc: ["body", k, i], msg: "Input should be a valid dictionary", input: x }); });
    if (type === "liststr") v.forEach((x, i) => { if (typeof x !== "string") errs.push({ type: "string_type", loc: ["body", k, i], msg: "Input should be a valid string", input: x }); });
    out[k] = c.v;
  }
  if (errs.length) throw E(422, errs);
  return out;
}
function queryFloat(q, k, def = REQUIRED) {
  const v = q.get(k);
  if (v === null) {
    if (def === REQUIRED) throw E(422, [{ type: "missing", loc: ["query", k], msg: "Field required", input: null }]);
    return def;
  }
  if (v.trim() === "" || !Number.isFinite(Number(v))) throw E(422, [{ type: "float_parsing", loc: ["query", k], msg: "Input should be a valid number, unable to parse string as a number", input: v }]);
  return Number(v);
}

// ── routes ───────────────────────────────────────────────────────────────────
const routes = [];
function add(method, path, opts, fn) {
  const keys = [];
  const re = new RegExp("^" + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "$");
  routes.push({ method, re, keys, opts, fn });
}
const AUTH = { auth: true }, OPEN = {}, ADMIN = { admin: true };

function throttleSignin() {
  if (!SIGNIN_MAX) return;
  const t = now();
  while (signinHits.length && t - signinHits[0] >= 900) signinHits.shift();
  if (signinHits.length >= SIGNIN_MAX) {
    const mins = Math.floor((900 - (t - signinHits[0])) / 60) + 1;
    throw E(429, `Too many sign-in attempts. Try again in ${mins} minutes`);
  }
  signinHits.push(t);
}
function newSession(viewOnly, seed) {
  const token = uuid();
  const sess = { wallet_name: viewOnly ? ME.view_wn : ME.wn, created: now(), z_address: ME.z, t_address: ME.t, ua_address: ME.ua, seed };
  if (viewOnly) sess.view_only = true;
  sessions.set(token, sess);
  walletSealed = false;
  return token;
}

add("GET", "/api/health", OPEN, ({ s }) => {
  const ok = s.name !== "down";
  const active = sessions.size ? 1 + ([...sessions.values()].some((x) => x.ai_wallet) ? 1 : 0) : 0;
  return {
    status: ok ? "ok" : "degraded", backend: "zingo-cli (light client)", inscriptions: s.cfg.inscriptions,
    server: SERVER, cli_available: ok, wallets_active: active, wallets_sealed: 3, wallets: active + 3,
    sessions: sessions.size, engine: "sessions", engine_sessions: ok ? active : 0, fee_bps: s.cfg.feeBps,
  };
});

add("POST", "/api/wallet/create", OPEN, ({ s }) => {
  throttleSignin();
  engineRead(s);
  const token = newSession(false, WALK_SEED);
  return { token, address: ME.z, t_address: ME.t, seed: { seed: WALK_SEED, birthday: tip() - 2300 },
    message: "Wallet created. Save the seed, it is the only way in." };
});

add("POST", "/api/wallet/send_with_seed", AUTH, ({ s, session, body }) => {
  const req = validate(body, { seed_phrase: ["str", REQUIRED], outputs: ["listdict", REQUIRED], kind: ["str", "payment"] });
  if (!req.outputs.length || req.outputs.length > 8) throw E(400, "1 to 8 outputs");
  let outputs, feeZats;
  if (req.kind === "message") {
    const replyAddr = session.z_address || "";
    const out = [];
    for (const o of req.outputs) {
      const memo = (o.memo || "") + (replyAddr ? `\nReply-to: ${replyAddr}` : "");
      if (bytes(memo) > MEMO_BYTES_MAX) throw E(400, "Message too long for a 512 byte memo");
      if (o.address === undefined) throw new Error("KeyError: 'address'");       // a 500 on the real one too
      out.push({ address: o.address, amount: DUST, memo });
    }
    feeZats = msgFeeZats(s);
    if (feeZats) out.push({ address: TREASURY_ADDRESS, amount: feeZats });
    outputs = padOutputs(out, session.ua_address || session.z_address, MSG_ACTIONS);
  } else {
    const out = [];
    for (const o of req.outputs) {
      const amount = Number(o.amount ?? 0);
      if (Number.isNaN(amount)) throw new Error("decimal.InvalidOperation");
      const zats = toZats(amount);
      if (zats <= 0) throw E(400, "Amount too small");
      if (o.address === undefined) throw new Error("KeyError: 'address'");
      const e = { address: o.address, amount: zats };
      if (o.memo) {
        if (bytes(o.memo) > MEMO_BYTES_MAX) throw E(400, "Memo too long for a 512 byte field");
        e.memo = o.memo;
      }
      out.push(e);
    }
    feeZats = appFee(s, sum(out.map((o) => o.amount)));
    if (feeZats > 0) out.push({ address: FEE_ADDRESS, amount: feeZats });
    outputs = out;
  }
  const txid = spendOnce(s, session, req.seed_phrase, outputs);
  if (feeZats && req.kind === "message") s.feeTotal += feeZats;
  return { txid, fee_zats: feeZats, fee_zec: feeZats / 1e8, unlocked_minutes: SPEND_WINDOW_MIN };
});

add("POST", "/api/wallet/open_view", OPEN, ({ body }) => {
  const req = validate(body, { ufvk: ["str", REQUIRED], birthday: ["int", 0], server: ["str", ""] });
  throttleSignin();
  normalizeUfvk(req.ufvk);
  if (req.server) validateServer(req.server);
  const token = newSession(true, "");
  return { token, address: ME.z, t_address: ME.t, restored: false, view_only: true, message: "Unlocked, read only" };
});

add("POST", "/api/wallet/open", OPEN, ({ s, body }) => {
  const req = validate(body, { seed_phrase: ["str", REQUIRED], birthday: ["int", 0], server: ["str", ""] });
  throttleSignin();
  const norm = normalizeSeed(req.seed_phrase);
  if (req.server) s.walletServer = validateServer(req.server);
  if (s.name === "viewonly") {
    // The real /wallet/open never answers view_only. This scenario answers the
    // way /wallet/open_view does, so the app's view only paths can be walked.
    const token = newSession(true, "");
    return { token, address: ME.z, t_address: ME.t, restored: false, view_only: true, message: "Unlocked, read only" };
  }
  const token = newSession(false, norm);
  const restored = s.name === "syncing";
  return { token, address: ME.z, t_address: ME.t, restored,
    message: restored ? "Syncing from the chain. Balances may take a few minutes" : "Unlocked" };
});

add("POST", "/api/wallet/logout", AUTH, ({ token, session }) => {
  sessions.delete(token);
  const live = [...sessions.values()].some((x) => x.wallet_name === session.wallet_name);
  return { ok: true, sealed: !live };
});

add("GET", "/api/wallet/balance", AUTH, ({ s }) => {
  engineRead(s);
  return { balance: balanceJson(s.pools), syncing: syncPct(s), swap_watch: !!s.shieldWatch };
});

add("GET", "/api/wallet/address", AUTH, ({ session }) => ({
  z_address: session.z_address, t_address: session.t_address, ua_address: session.ua_address,
  addresses: { z_addresses: [session.z_address], t_addresses: [session.t_address] },
}));

add("POST", "/api/wallet/send", AUTH, ({ s, session, body }) => {
  const req = validate(body, { to_address: ["str", REQUIRED], amount: ["float", REQUIRED], memo: ["ostr", ""] });
  if (req.amount <= 0) throw E(400, "Amount must be positive");
  const zatoshis = toZats(req.amount);
  if (zatoshis <= 0) throw E(400, "Amount too small");
  if (req.memo && bytes(req.memo) > MEMO_BYTES_MAX) throw E(400, "The memo is over 512 bytes. Shorten it");
  const outputs = [{ address: req.to_address, amount: zatoshis }];
  if (req.memo) outputs[0].memo = req.memo;
  const feeZats = appFee(s, zatoshis);
  if (feeZats > 0) outputs.push({ address: FEE_ADDRESS, amount: feeZats });
  const r = spend(s, session, outputs);
  return { result: r.result, to: req.to_address, amount: req.amount, zatoshis, fee_zatoshis: feeZats, fee_zec: feeZats / 1e8 };
});

// ── Ironwood migration ───────────────────────────────────────────────────────
add("GET", "/api/migration/status", AUTH, ({ s, session }) => {
  const wn = session.wallet_name;
  const migWn = session.migration_wallet || (wn.startsWith("zw_") ? wn : "");
  const down = s.name === "down";
  const orchard = down ? 0 : sum(s.pools.orchard.notes) + s.pools.orchard.unc;     // a failed balance read counts as 0 there
  const m = migWn ? s.migration : null;
  const out = { orchard_zats: orchard, needed: orchard > SWEEP_MIN_ZATS, view_only: wn.startsWith("zv_"),
    unlocked: !!migWn, active: !!m, mode: m ? m.mode : null };
  if (m && m.mode === "private") {
    if (down) { out.error = OUTCOME_UNKNOWN; return out; }      // "migration" is a spend command to _zec_in_session
    const t = now(), left = m.parts.filter((p) => !p.done);
    const splitting = t < m.splitUntil;
    const phase = t < m.plannedUntil ? "planned" : splitting ? "note splitting (round 1)"
      : left.length ? "parts scheduled" : `complete (${m.residual} zatoshis residual)`;
    Object.assign(out, {
      phase, parts_total: m.parts.length, parts_confirmed: m.parts.length - left.length,
      value_total: sum(m.parts.map((p) => p.zats)), value_migrated: sum(m.parts.filter((p) => p.done).map((p) => p.zats)),
      next_window_unix: left.length && !splitting ? Math.floor(left[0].at) : null,
      finish_by_unix: left.length && !splitting ? Math.floor(left[left.length - 1].at + 60) : null,
      due_now: !!left.length && !splitting && left[0].at - t < 5,
    });
  }
  return out;
});

const MIG_SPEC = { mode: ["str", "private"], plan_hash: ["str", ""], seed_phrase: ["str", ""] };
add("POST", "/api/migration/plan", AUTH, ({ s, session, body }) => {
  const req = validate(body, MIG_SPEC);
  migrationWallet(session, req.seed_phrase);
  if (s.name === "down") throw E(502, OUTCOME_UNKNOWN);
  const orchard = sum(s.pools.orchard.notes);
  if (req.mode === "immediate") {
    if (orchard <= PART_FEE_ZATS) throw E(500, "Could not plan the migration");
    return { mode: "immediate", transfers: 1, migrated_zats: orchard - PART_FEE_ZATS, fee_zats: PART_FEE_ZATS, stranded_zats: 0 };
  }
  const p = planPrivate(orchard);
  if (!p) throw E(500, "Could not plan the migration");
  s.plan = p;
  return { mode: "private", plan_hash: p.plan_hash, transfers: p.parts.length, prep_transactions: p.split_transactions,
    migrated_zats: sum(p.parts), fee_zats: p.split_fee + p.parts.length * PART_FEE_ZATS, stranded_zats: p.residual };
});

add("POST", "/api/migration/start", AUTH, ({ s, session, body }) => {
  const req = validate(body, MIG_SPEC);
  migrationWallet(session, req.seed_phrase);
  if (req.mode === "immediate") {
    if (s.name === "down") throw E(502, OUTCOME_UNKNOWN);
    const orchard = sum(s.pools.orchard.notes);
    if (orchard <= PART_FEE_ZATS) throw E(502, OUTCOME_UNKNOWN);       // no txids came back
    const migrated = orchard - PART_FEE_ZATS;
    s.pools.orchard.notes = [];
    s.pools.ironwood.unc += migrated;
    later(s, 20, () => { s.pools.ironwood.unc -= migrated; s.pools.ironwood.notes.push(migrated); });
    return { mode: "immediate", txids: [R.txid()], migrated_zats: migrated, fee_zats: PART_FEE_ZATS };
  }
  if (!/^[0-9a-f]{64}$/.test(req.plan_hash || "")) throw E(400, "Review the plan first");
  if (s.name === "down") throw E(502, OUTCOME_UNKNOWN);
  // The engine refuses a hash that no longer matches the wallet. Its exact
  // words are not in the repo; main.py passes them on behind "CLI error: ".
  if (!s.plan || s.plan.plan_hash !== req.plan_hash) throw E(500, "CLI error: Error: the plan no longer matches this wallet. Review the plan again");
  const p = s.plan, t = now();
  s.plan = null;
  const parts = p.parts.map((zats, i) => ({ zats, done: false, at: t + 25 + (i + 1) * 20 }));
  s.migration = { mode: "private", started: Math.floor(t), plannedUntil: t + 5, splitUntil: t + 25, parts, residual: p.residual };
  later(s, 25, () => { const left = Math.max(0, sum(s.pools.orchard.notes) - p.split_fee); s.pools.orchard.notes = left ? [left] : []; }, "mig");
  for (const part of parts) later(s, part.at - t, () => confirmPart(s, part), "mig");
  return { mode: "private", started: true };
});

add("POST", "/api/migration/cancel", AUTH, ({ s, session }) => {
  const wn = session.migration_wallet || session.wallet_name;
  if (!wn.startsWith("zw_")) throw E(400, "No migration is open");
  if (s.name === "down") throw E(502, OUTCOME_UNKNOWN);
  s.migration = null;
  s.jobs = s.jobs.filter((j) => j.tag !== "mig");
  return { cancelled: true, message: "Stopped. Transfers already confirmed stay in Ironwood" };
});

// ── messages ─────────────────────────────────────────────────────────────────
add("POST", "/api/message/send", AUTH, ({ s, session, body }) => {
  const req = validate(body, { to_address: ["str", REQUIRED], message: ["str", REQUIRED] });
  if (!req.message || !req.message.trim()) throw E(400, "The message is empty");
  const replyAddr = session.z_address || "";
  const memo = req.message + (replyAddr ? `\nReply-to: ${replyAddr}` : "");
  const over = bytes(memo) - MEMO_BYTES_MAX;
  if (over > 0) throw E(400, `Message too long by about ${over} characters. A memo holds 512 bytes and the reply address uses some`);
  let outputs = [{ address: req.to_address, amount: DUST, memo }];
  const feeZats = msgFeeZats(s);
  if (feeZats) outputs.push({ address: TREASURY_ADDRESS, amount: feeZats });
  outputs = padOutputs(outputs, session.ua_address || session.z_address, MSG_ACTIONS);
  const r = spend(s, session, outputs);
  if (feeZats) s.feeTotal += feeZats;
  return { result: r.result, to: req.to_address, message_preview: req.message.slice(0, 50), fee_zats: feeZats };
});

add("GET", "/api/messages", AUTH, ({ s }) => {
  if (s.name === "down") return OLD_API ? { messages: [], count: 0 } : { messages: [], count: 0, unread: true };
  const messages = [];
  for (const tx of listTxs(s)) {
    const memo = (tx.memos && tx.memos.length ? tx.memos[0] : null) || tx.memo;
    if (!memo) continue;
    const [text, from] = splitReplyTag(String(memo));
    if (!text || text.startsWith("zaim-vault:") || text.startsWith("zaim-sync:")) continue;
    if (!OLD_API && (text.startsWith("ZAIM vault:") || text.startsWith("ZAIM vault returned:"))) continue;
    messages.push({
      memo: text, from, to: tx.recipient_address || "", txid: tx.txid, datetime: tx.datetime, height: tx.blockheight,
      ...(OLD_API ? {} : { status: String(tx.status || "") }),
      amount: Number.isInteger(tx.value) ? tx.value / 1e8 : 0,
      sent: ["send", "sent", "sendtoself", "memotoself"].includes(String(tx.kind).toLowerCase().replace(/[-_]/g, "")),
    });
  }
  return { messages, count: messages.length };
});

// ── payment requests ─────────────────────────────────────────────────────────
add("POST", "/api/request/create", AUTH, ({ s, body }) => {
  const req = validate(body, { amount: ["float", REQUIRED], memo: ["str", ""] });
  if (req.amount <= 0) throw E(400, "Amount must be positive");
  const zats = toZats(req.amount);
  if (zats <= 0) throw E(400, "Amount too small");
  if (req.memo && bytes(req.memo) > 400) throw E(400, "Keep the note under 400 characters");
  engineRead(s);
  const address = R.uo();
  s.selfAddrs.add(address);
  const rec = { id: R.hex(12), address, zats, zec: zats / 1e8, memo: req.memo || "", uri: zip321(address, zats, req.memo || ""),
    created: now(), paid: false, txid: "" };
  s.requests = [rec, ...s.requests].slice(0, 50);
  return { request: rec };
});

add("GET", "/api/request/list", AUTH, ({ s }) => {
  // Same matching as the real one: by the request's address when the engine
  // gives one, otherwise by amount, for a transfer that came after the request
  // was made and has not paid another request.
  const parsed = s.name === "down" ? [] : listTxs(s);
  const used = new Set(s.requests.filter((r) => r.paid && r.txid).map((r) => r.txid));
  for (const r of [...s.requests].sort((a, b) => a.created - b.created)) {
    if (r.paid) continue;
    for (const t of parsed) {
      if (!String(t.kind || "").toLowerCase().includes("receiv")) continue;
      if (!OLD_API && !(t.recipient_address || t.address) && t.txid && used.has(t.txid)) continue;
      const tAddr = t.recipient_address || t.address || "";
      const val = Number.isFinite(Number(t.value)) ? Math.trunc(Number(t.value)) : 0;
      const when = Number(t.datetime) || 0;
      const fresh = OLD_API || (when > 0 && !!t.txid && when >= r.created - 120);
      const atAddress = tAddr && tAddr === r.address && (OLD_API || val >= r.zats);
      if (atAddress || (!tAddr && val === r.zats && fresh)) { r.paid = true; r.txid = t.txid || ""; if (r.txid) used.add(r.txid); break; }
    }
  }
  return { requests: s.requests };
});

// ── contact sync ─────────────────────────────────────────────────────────────
add("POST", "/api/sync/push", AUTH, async ({ s, session, body }) => {
  const req = validate(body, { contacts: ["list", REQUIRED] });
  const contacts = req.contacts.slice(0, 500);
  engineRead(s);
  if (session.view_only) throw E(502, "Could not read the wallet seed to derive the sync key");
  const payload = Buffer.from(JSON.stringify({ contacts }));
  const blobLen = 12 + (await gzipLength(payload)) + 16;
  const b64Len = Math.ceil(blobLen / 3) * 4;
  const ts = Math.floor(now());
  const room = MEMO_BYTES_MAX - `${SYNC_TAG}${SYNC_MAX_CHUNKS}/${SYNC_MAX_CHUNKS}:${ts}:`.length;
  const n = Math.max(1, Math.ceil(b64Len / room));
  if (n > SYNC_MAX_CHUNKS) throw E(400, `The contact book is too large to sync (${n} chunks, max ${SYNC_MAX_CHUNKS})`);
  const outputs = [];
  for (let i = 0, left = b64Len; i < n; i++, left -= room) {
    outputs.push({ address: session.z_address, amount: DUST, memo: `${SYNC_TAG}${i + 1}/${n}:${ts}:${R.b64(Math.min(room, left))}` });
  }
  const r = spend(s, session, outputs);
  s.syncSets.set(ts, contacts);
  return { txid: r.txid, chunks: n, ts, cost_zec: (n * DUST) / 1e8 };
});

add("GET", "/api/sync/pull", AUTH, ({ s, session }) => {
  if (s.name === "down") return { found: false };
  const sets = new Map();
  for (const t of listTxs(s)) {
    for (const m of t.memos || []) {
      const g = SYNC_CHUNK_RE.exec(String(m).trim());
      if (!g) continue;
      const ts = Number(g[3]);
      if (!sets.has(ts)) sets.set(ts, { total: Number(g[2]), parts: new Set() });
      sets.get(ts).parts.add(Number(g[1]));
    }
  }
  for (const ts of [...sets.keys()].sort((a, b) => b - a)) {
    const set = sets.get(ts);
    if (set.parts.size !== set.total) continue;
    if (session.view_only) continue;                  // no seed to derive the key from
    if (s.syncSets.has(ts)) return { found: true, ts, contacts: s.syncSets.get(ts) };
  }
  return { found: false };
});

add("GET", "/api/wallet/transactions", AUTH, ({ s }) => (
  s.name === "down" ? (OLD_API ? { transactions: [] } : { transactions: [], unread: true }) : { transactions: listTxs(s) }));

add("GET", "/api/wallet/seed", AUTH, ({ s, session }) => {
  engineRead(s);
  return { seed: session.view_only ? "" : (session.seed || WALK_SEED), birthday: session.view_only ? 0 : tip(s.t0 - 41 * DAY) };
});

add("GET", "/api/node/info", OPEN, () => ({ server: SERVER, backend: "zingo-cli (zingolib)", synced: true }));

add("GET", "/api/fees", AUTH, ({ s }) => ({
  messenger_fee_enabled: s.cfg.msgFee, msg_fee_zats: msgFeeZats(s), msg_fee_usd: MSG_FEE_USD, zec_usd: zecUsd(s),
  actions: MSG_ACTIONS, lifetime_fees_zats: s.feeTotal,
  scaffold: { hosted_infra_fee: false, support_tip: false, premium_features: false },
}));

// ── inscriptions ─────────────────────────────────────────────────────────────
const INSCRIBE_SPEC = { kind: ["str", "artifact"], content_type: ["ostr", null], content_base64: ["ostr", null], text: ["ostr", null],
  collection: ["ostr", null], supply: ["oint", null], meta_cid: ["ostr", null], royalty_bps: ["oint", null], id: ["oint", null], seed_phrase: ["ostr", null] };
function requireInscriptions(s) { if (!s.cfg.inscriptions) throw E(503, "Inscriptions are not enabled on this server"); }
function zordQuote(s, req) {
  if (s.name === "down") throw E(503, "The mint service is not reachable");
  let content;
  if (req.kind === "text" && req.text) content = Buffer.from(req.text, "utf8");
  else if (req.content_base64) content = Buffer.from(req.content_base64, "base64");
  else throw E(400, "The mint service returned 400");
  return { content, chain: 30000 + content.length * 25, type: req.kind === "text" ? "text/plain;charset=utf-8" : (req.content_type || "application/octet-stream") };
}
function inscriptionFee(s) {
  const usd = zecUsd(s);
  if (!usd) throw E(503, "Price feed unavailable; try again shortly");
  return Math.round(INSCRIPTION_FEE_USD / usd * 1e8);
}

add("GET", "/api/inscriptions/status", AUTH, ({ s, session }) => {
  if (!s.cfg.inscriptions) return { enabled: false };
  if (s.name === "down") return { enabled: false, reachable: false };
  return { enabled: true, reachable: true, network: "mainnet", broadcast_enabled: true, indexed_to: tip() - 1, chain_tip: tip(),
    address: session.t_address || "" };
});

add("POST", "/api/inscriptions/quote", AUTH, ({ s, session, body }) => {
  const req = validate(body, INSCRIBE_SPEC);
  requireInscriptions(s);
  const q = zordQuote(s, req), ours = inscriptionFee(s);
  return { chain_zats: q.chain, fee_zats: ours, total_zats: q.chain + ours, total_zec: (q.chain + ours) / 1e8,
    destination: session.t_address, content_bytes: q.content.length };
});

add("POST", "/api/inscriptions/mint", AUTH, ({ s, session, body }) => {
  const req = validate(body, INSCRIBE_SPEC);
  requireInscriptions(s);
  const q = zordQuote(s, req);
  const total = q.chain + inscriptionFee(s);
  const bal = balanceJson(s.pools);
  const spendable = Math.max(bal.confirmed_ironwood_balance, bal.confirmed_orchard_balance);
  if (spendable < total) throw E(400, `This costs ${(total / 1e8).toFixed(5)} ZEC and the wallet holds ${(spendable / 1e8).toFixed(5)}`);
  const commit = R.txid(), reveal = R.txid(), id = reveal + "i0";
  const item = { id, contentType: q.type, contentBase64: q.content.toString("base64"), height: null, address: session.t_address };
  s.inscriptions.unshift(item);
  later(s, 20, () => { item.height = tip(); });
  let charged = 0, failed = false;
  try {
    const outputs = [{ address: TREASURY_ADDRESS, amount: total }];
    if (session.view_only) {
      if (!req.seed_phrase) throw E(400, "Enter your seed phrase to pay for this inscription");
      spendOnce(s, session, req.seed_phrase, outputs);
    } else {
      spend(s, session, outputs);
    }
    charged = total;
  } catch (e) { failed = true; }        // minted but not charged: never fails the request
  return { inscription_id: id, commit_txid: commit, reveal_txid: reveal, destination: session.t_address,
    charged_zats: charged, charge_failed: failed };
});

add("GET", "/api/inscriptions/owned", AUTH, ({ s, session }) => {
  requireInscriptions(s);
  if (s.name === "down") throw E(503, "The mint service is not reachable");
  // Passed through from the mint sidecar on the real one. That service is not
  // in this repo: the item fields are the ones src/Inscriptions.jsx reads.
  return { address: session.t_address, count: s.inscriptions.length, indexedTo: tip() - 1, inscriptions: s.inscriptions };
});

// ── AI ───────────────────────────────────────────────────────────────────────
function aiWallet(session) {
  if (!session.ai_wallet) throw E(409, "Your AI account is not open. Sign out and sign back in to open it");
  return session.ai_wallet;
}
function aiQuote(s) {
  const usd = zecUsd(s);
  if (!usd) throw E(503, "Price feed unavailable; try again shortly");
  const conv = (u) => Math.round(u / usd * 1e8 * AI_PRICE_BUFFER);
  const c = { reply_network_zats: AI_REPLY_COST_ZATS, inference_zats: conv(AI_INFERENCE_USD), zaim_fee_zats: conv(AI_ZAIM_FEE_USD) };
  const total = c.reply_network_zats + c.inference_zats + c.zaim_fee_zats;
  return { zec_usd: usd, buffer: AI_PRICE_BUFFER, send_fee_zats: AI_SEND_COST_ZATS, ...c, total_zats: total,
    total_usd: Math.round(total / 1e8 * usd * 100) / 100, relay_pubkey: s.cfg.relay ? Buffer.from(zai.pk).toString("hex") : "",
    relay_configured: s.cfg.relay };
}

add("POST", "/api/ai/open", AUTH, ({ s, session, body }) => {
  const req = validate(body, { seed_phrase: ["str", REQUIRED], birthday: ["int", 0] });
  const norm = normalizeSeed(req.seed_phrase);
  engineRead(s);
  const first = !session.ai_wallet;
  session.ai_wallet = "zai_" + fingerprint(norm);
  return { restored: first && s.name === "empty", balance: balanceJson(aiPools(s)), height: tip(), relay_configured: s.cfg.relay };
});

add("GET", "/api/ai/balance", AUTH, ({ s, session }) => {
  aiWallet(session);
  engineRead(s);
  return { balance: balanceJson(aiPools(s)) };
});

add("POST", "/api/ai/address", AUTH, ({ s, session }) => {
  aiWallet(session);
  engineRead(s);
  return { address: R.uo() };
});

add("POST", "/api/ai/topup", AUTH, ({ s, session, body }) => {
  const req = validate(body, { amount_zats: ["int", REQUIRED], seed_phrase: ["str", ""] });
  if (req.amount_zats < DUST) throw E(400, "Amount too small");
  aiWallet(session);
  engineRead(s);
  const outputs = [{ address: R.uo(), amount: req.amount_zats }];
  const land = () => {
    s.ai.pool.unc += req.amount_zats;
    later(s, 20, () => { s.ai.pool.unc -= req.amount_zats; s.ai.pool.notes.push(req.amount_zats); });
  };
  let txid;
  if (session.view_only) {
    if (!req.seed_phrase) throw E(400, "Topping up needs your seed. Enter it once and it is kept in this tab only");
    txid = spendOnce(s, session, req.seed_phrase, outputs);
  } else {
    txid = spend(s, session, outputs).txid;
  }
  land();
  return { txid, amount_zats: req.amount_zats };
});

add("POST", "/api/ai/send", AUTH, ({ s, session, body }) => {
  const req = validate(body, { amount_zats: ["int", REQUIRED], memo_chunks_b64: ["liststr", REQUIRED] });
  if (!s.cfg.relay) throw E(503, "No relay is configured yet. The AI tab is in preview");
  const chunks = req.memo_chunks_b64;
  if (chunks.length < 1 || chunks.length > 8) throw E(400, "1 to 8 memo chunks");
  for (const c of chunks) {
    if (c.length > 512) throw E(400, "Memo chunk exceeds 512 bytes");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(c) || c.length % 4) throw E(400, "Memo chunks must be base64");
  }
  aiWallet(session);
  if (s.name === "down" || sendsUnsure) throw E(502, OUTCOME_UNKNOWN);
  const need = req.amount_zats + DUST * (chunks.length - 1) + 5000 * Math.max(2, chunks.length + 1);
  const got = takeNotes([s.ai.pool], need);
  if (got == null) throw E(400, NOT_ENOUGH);
  const change = got - need;
  s.ai.pool.unc += change;
  later(s, 20, () => { s.ai.pool.unc -= change; if (change > 0) s.ai.pool.notes.push(change); });
  relayAnswer(s, chunks).catch((e) => console.log(`[walk] the relay could not read that request: ${e.message}`));
  return { txid: R.txid() };
});

add("GET", "/api/ai/inbox", AUTH, ({ s, session }) => {
  aiWallet(session);
  if (s.name === "down") return { memos: [] };
  return { memos: s.ai.inbox };
});

add("GET", "/api/ai/quote", OPEN, ({ s }) => aiQuote(s));

// ── indexer choice, price ────────────────────────────────────────────────────
add("GET", "/api/servers", OPEN, () => ({
  servers: DEFAULT_SERVERS.map(([url, label]) => ({ url, label })), default: SERVER, any_allowed: false, same_operator: true,
}));
add("GET", "/api/settings/server", AUTH, ({ s }) => ({ server: s.walletServer || SERVER, is_default: !s.walletServer }));
add("POST", "/api/settings/server", AUTH, ({ s, body }) => {
  const req = validate(body, { server: ["str", REQUIRED] });
  const chosen = validateServer(req.server);
  s.walletServer = req.server.trim() ? chosen : null;
  return { server: s.walletServer || SERVER, is_default: !s.walletServer };
});
add("GET", "/api/price", OPEN, ({ s }) => price(s));

// ── swaps ────────────────────────────────────────────────────────────────────
function mySwap(s, id) {
  const rec = s.swaps.get(id);
  if (!rec) throw E(404, "Swap not found");
  return rec;
}
/** What the swap service would say for this deposit address right now. */
function remoteStatus(s, rec, step) {
  if (rec.direction === "sell" && rec.status === "READY_TO_SEND") return "PENDING_DEPOSIT";
  const sc = s.swapScripts.get(rec.id);
  if (!sc) return "";
  if (!step) return sc.i === 0 ? sc.steps[0] : sc.steps[sc.i - 1];
  const st = sc.steps[Math.min(sc.i, sc.steps.length - 1)];
  sc.i++;
  return st;
}

add("POST", "/api/swap/handoff", AUTH, ({ s, session }) => {
  if (session.view_only || session.wallet_name.startsWith("zv_")) throw E(400, "Sign in with your seed so ZAIM can shield the swap when it lands");
  const tAddr = session.t_address;
  s.shieldWatch = { until: now() + SHIELD_WATCH_MIN * 60, seen: sum(s.pools.transparent.notes) >= SHIELD_FLOOR_ZATS };
  // Only this copy: the swap "pays out" 45 seconds later, so the watch and the shield can be seen.
  if (s.name !== "down") later(s, 45, () => receive(s, { value: 3210000, pool: "transparent", pending: false }));
  return { t_address: tAddr, watch_minutes: SHIELD_WATCH_MIN, url: `${SWAP_SITE}/#get=ZEC&addr=${tAddr}&zaim=1` };
});

add("GET", "/api/swap/assets", AUTH, () => ({
  assets: Object.fromEntries(Object.entries(SWAP_ASSETS).map(([k, v]) => [k, { chain: v.chain, symbol: v.symbol, decimals: v.decimals }])),
  zec_decimals: 8, slippage_bps: SWAP_SLIPPAGE_BPS,
}));

add("POST", "/api/swap/quote", AUTH, ({ s, session, body }) => {
  const req = validate(body, { direction: ["str", REQUIRED], asset: ["str", REQUIRED], amount: ["str", REQUIRED],
    refund_address: ["str", ""], recipient_address: ["str", ""], dry: ["bool", true] });
  if (!["buy", "sell"].includes(req.direction)) throw E(400, "Direction must be buy or sell");
  const asset = SWAP_ASSETS[req.asset];
  if (!asset) throw E(400, "Unknown asset");
  const tAddr = session.t_address;
  const ADDR = /^[A-Za-z0-9:_.-]{10,120}$/;
  let origin, recipient, refundTo;
  if (req.direction === "buy") {
    if (!req.refund_address || !ADDR.test(req.refund_address)) throw E(400, "A refund address on the origin chain is required");
    origin = asset; recipient = tAddr; refundTo = req.refund_address;
  } else {
    if (!req.recipient_address || !ADDR.test(req.recipient_address)) throw E(400, "A destination address is required");
    origin = ZEC_ASSET; recipient = req.recipient_address; refundTo = tAddr;
  }
  const amountUnits = baseUnits(req.amount, origin.decimals);
  if (s.name === "down") throw E(502, OLD_API ? "Swap service unreachable: <urlopen error [Errno -3] Temporary failure in name resolution>"
    : "The swap service is not answering right now. Try again in a minute");
  const view = quoteView(req.direction, req.asset, Number(req.amount), iso(now() + SWAP_DEADLINE_MIN * 60));
  if (req.dry) return { dry: true, direction: req.direction, asset: req.asset, quote: view };
  const t = now();
  const rec = {
    id: uuid(), user_id: session.wallet_name, direction: req.direction, asset: req.asset, chain: asset.chain,
    amount_units: amountUnits,
    deposit_address: req.direction === "sell" ? R.t() : { bitcoin: R.btc, ethereum: R.eth, solana: R.sol }[asset.chain](),
    deposit_memo: "", recipient, refund_to: refundTo, quote: view,
    status: req.direction === "buy" ? "AWAITING_DEPOSIT" : "READY_TO_SEND",
    created: t, updated: t, correlation_id: uuid(), txid: "",
  };
  s.swaps.set(rec.id, rec);
  s.swapScripts.set(rec.id, { i: 0, steps: req.direction === "buy"
    ? ["PENDING_DEPOSIT", "PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX", "PROCESSING", "SUCCESS"]
    : ["PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX", "PROCESSING", "SUCCESS"] });
  return { dry: false, swap: rec };
});

add("POST", "/api/swap/execute", AUTH, ({ s, session, body }) => {
  const req = validate(body, { swap_id: ["str", REQUIRED] });
  const rec = mySwap(s, req.swap_id);
  if (rec.direction !== "sell") throw E(400, "Only sell swaps execute on the server");
  if (rec.status !== "READY_TO_SEND") throw E(409, `The swap is ${rec.status}`);
  if (rec.deposit_memo) throw E(400, "Memo deposits are not supported for ZEC");
  const dl = Date.parse((rec.quote || {}).deadline || "") / 1000 || 0;
  if (dl && dl - now() < 60) {
    rec.status = "EXPIRED"; rec.updated = now();
    throw E(409, "The quote expired. Get a fresh one");
  }
  // Like the real one: the swap leaves READY_TO_SEND before the ZEC does, goes
  // back only when the engine plainly refused, and stays "sent, unsure" when
  // the outcome is not known (the down scenario answers 502 to every send).
  let r;
  if (!OLD_API) { rec.status = "DEPOSIT_SENT"; rec.unsure = true; rec.updated = now(); }
  try { r = spend(s, session, [{ address: rec.deposit_address, amount: Number(rec.amount_units) }]); }
  catch (e) {
    if (!OLD_API && ![502, 504].includes(e.status)) { rec.status = "READY_TO_SEND"; rec.unsure = false; }
    throw e;
  }
  rec.status = "DEPOSIT_SENT"; rec.unsure = false; rec.txid = r.txid; rec.updated = now();
  if (!s.swapScripts.has(rec.id)) s.swapScripts.set(rec.id, { i: 0, steps: ["PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX", "PROCESSING", "SUCCESS"] });
  return { swap: rec };
});

add("POST", "/api/swap/cancel", AUTH, ({ s, body }) => {
  const req = validate(body, { swap_id: ["str", REQUIRED] });
  const rec = mySwap(s, req.swap_id);
  if (TERMINAL_SWAP_STATES.includes(rec.status)) return { swap: rec };
  if (rec.direction === "sell") {
    if (rec.status !== "READY_TO_SEND") throw E(409, `Cannot cancel while ${rec.status}`);
  } else {
    if (!["AWAITING_DEPOSIT", "PENDING_DEPOSIT"].includes(rec.status)) throw E(409, `Cannot cancel while ${rec.status}`);
    const remote = s.name === "down" ? "" : remoteStatus(s, rec, false);      // a service hiccup still lets an unpaid quote cancel
    if (remote && remote !== "PENDING_DEPOSIT") {
      rec.status = remote; rec.updated = now();
      throw E(409, "A deposit was already detected. The swap will complete or refund on its own");
    }
  }
  rec.status = "CANCELLED"; rec.updated = now();
  return { swap: rec };
});

add("GET", "/api/swap/list", AUTH, ({ s }) => ({
  swaps: [...s.swaps.values()].sort((a, b) => b.created - a.created).slice(0, 20),
}));

add("GET", "/api/swap/status/:swap_id", AUTH, ({ s, params }) => {
  const rec = mySwap(s, params.swap_id);
  if (TERMINAL_SWAP_STATES.includes(rec.status)) return { swap: rec };
  if (s.name === "down") return { swap: rec };            // the upstream is unreachable: local state stands
  const remote = remoteStatus(s, rec, true);
  if (remote && !(rec.direction === "sell" && remote === "PENDING_DEPOSIT" && rec.status === "DEPOSIT_SENT")) rec.status = remote;
  if (remote === "SUCCESS" && !rec.details) {
    const out = Number(rec.quote.amount_out) * 0.9993;
    if (rec.direction === "buy") {
      const zats = Math.floor(out * 1e8);
      rec.details = { amount_in: rec.quote.amount_in, amount_out: trim(zats / 1e8, 8), dest_tx: receive(s, { value: zats, pool: "transparent", pending: false }) };
    } else {
      rec.details = { amount_in: rec.quote.amount_in, amount_out: trim(out, Math.min(8, SWAP_ASSETS[rec.asset].decimals)),
        dest_tx: rec.chain === "solana" ? pick(Math.random, B58, 88) : rec.chain === "ethereum" ? "0x" + R.hex(64) : R.txid() };
    }
  }
  rec.updated = now();
  return { swap: rec };
});

// ── GeoVault ─────────────────────────────────────────────────────────────────
add("POST", "/api/geovault/create", AUTH, ({ s, session, body }) => {
  const req = validate(body, { label: ["str", ""], lat: ["float", REQUIRED], lng: ["float", REQUIRED], radius: ["int", 50],
    zec: ["float", REQUIRED], message: ["str", ""], opens_at: ["float", REQUIRED], closes_at: ["float", REQUIRED], target_address: ["str", ""] });
  if (s.name === "down") throw E(503, "Escrow is not available right now. Try again shortly");
  if (!(req.lat >= -90 && req.lat <= 90) || !(req.lng >= -180 && req.lng <= 180)) throw E(400, "Those coordinates are not on Earth");
  if (!(req.radius >= 5 && req.radius <= MAX_RADIUS_M)) throw E(400, `Radius must be between 5 and ${MAX_RADIUS_M} meters`);
  const zats = toZats(req.zec);
  if (zats < VAULT_MIN_ZATS) throw E(400, `Minimum vault is ${(VAULT_MIN_ZATS / 1e8).toFixed(4)} ZEC`);
  if (zats > VAULT_MAX_ZATS) throw E(400, `Maximum vault is ${(VAULT_MAX_ZATS / 1e8).toFixed(4)} ZEC`);
  const t = now();
  if (req.closes_at <= req.opens_at) throw E(400, "The window has to close after it opens");
  if (req.closes_at <= t) throw E(400, "That window has already closed");
  if (req.closes_at - req.opens_at > MAX_WINDOW_SEC) throw E(400, "A window can run for at most 90 days");
  if (Buffer.byteLength(req.message || "") > MEMO_MAX) throw E(400, "That message is too long for a Zcash memo. Shorten it");
  const vid = R.hex(16), total = zats + PAYOUT_RESERVE;
  const v = {
    id: vid, creator_wn: ME.wn, creator_address: session.z_address, label: (req.label || "Unnamed vault").slice(0, 60),
    lat: req.lat, lng: req.lng, radius: req.radius, zats, funded_zats: total,
    message_enc: req.message ? "enc" : "", message: req.message || "", target_address: (req.target_address || "").trim(),
    opens_at: req.opens_at, closes_at: req.closes_at, status: "funding", fund_txid: "", created: t,
    claimed_wn: "", claimed_address: "", claim_txid: "", claimed_at: 0, attempts: [],
  };
  s.vaults.set(vid, v);
  let r;
  try {
    r = spend(s, session, [{ address: ESCROW.z, amount: total, memo: `zaim-vault:${vid}` }],
      { onConfirm: () => { if (v.status === "funding") { v.status = "armed"; v.armed_at = now(); } } });
  } catch (e) {
    if (e instanceof HttpError && (e.status === 502 || e.status === 504)) {
      return { vault: vaultPublic(v), funding_zec: total / 1e8,
        message: "The funding payment is taking longer than usual. The vault arms by itself if it lands" };
    }
    s.vaults.delete(vid);
    const detail = String(e.detail || "").toLowerCase();
    if (detail.includes("insufficient") || detail.includes("funds")) {
      throw E(400, `Not enough ZEC. A ${(zats / 1e8).toFixed(4)} ZEC vault costs ${(total / 1e8).toFixed(4)} ZEC including the payout fee reserve`);
    }
    throw e;
  }
  v.fund_txid = r.txid;
  return { vault: vaultPublic(v), funding_zec: total / 1e8, message: "Vault funded. It arms as soon as the escrow payment lands." };
});

add("GET", "/api/geovault/mine", AUTH, ({ s, session }) => {
  const me = session.z_address || session.ua_address || "";
  const out = [...s.vaults.values()]
    .filter((v) => v.creator_wn === ME.wn || v.claimed_wn === ME.wn || (v.target_address && v.target_address === me))
    .map((v) => vaultPublic(v)).sort((a, b) => b.created - a.created);
  return { vaults: out, escrow_address: ESCROW.z };
});

add("GET", "/api/geovault/nearby", AUTH, ({ s, query }) => {
  const lat = queryFloat(query, "lat"), lng = queryFloat(query, "lng");
  let km = queryFloat(query, "km", 50);
  if (!(lat >= -90 && lat <= 90) || !(lng >= -180 && lng <= 180)) throw E(400, "Those coordinates are not on Earth");
  km = Math.max(0.1, Math.min(km, 50));
  const t = now(), out = [];
  for (const v of s.vaults.values()) {
    if (v.status !== "armed" || v.target_address || v.closes_at <= t) continue;
    if (haversine(lat, lng, v.lat, v.lng) <= km * 1000) out.push(vaultPublic(v, lat, lng));
  }
  out.sort((a, b) => a.distance_m - b.distance_m);
  return { vaults: out.slice(0, 50) };
});

add("GET", "/api/geovault/:vault_id", AUTH, ({ s, session, params }) => {
  const v = s.vaults.get(params.vault_id);
  if (!v) throw E(404, "No vault with that id");
  if (v.target_address && v.target_address !== (session.z_address || session.ua_address) && v.creator_wn !== ME.wn) throw E(404, "No vault with that id");
  return { vault: vaultPublic(v) };
});

add("POST", "/api/geovault/:vault_id/claim", AUTH, ({ s, session, params, body }) => {
  const req = validate(body, { lat: ["float", REQUIRED], lng: ["float", REQUIRED], accuracy: ["float", 0] });
  if (![req.lat, req.lng, req.accuracy].every(Number.isFinite) || Math.abs(req.lat) > 90 || Math.abs(req.lng) > 180 || req.accuracy < 0) {
    throw E(400, "Your location did not come through. Try again");
  }
  const toAddr = session.z_address || session.ua_address || "";
  const t = now();
  const v = s.vaults.get(params.vault_id);
  if (!v) throw E(404, "No vault with that id");
  if (v.status === "claimed") throw E(409, "Someone already opened this vault");
  if (v.status === "claiming") throw E(409, "A claim is already going through");
  if (v.status === "funding") throw E(409, "This vault is still being funded");
  if (v.status === "review") throw E(409, "This vault is being checked. Try again later");
  if (v.status !== "armed") throw E(409, `This vault is ${v.status}`);
  if (t < v.opens_at) throw E(403, "The window has not opened yet");
  if (t > v.closes_at) throw E(403, "The window has closed");
  if (v.creator_wn === ME.wn) throw E(403, "You cannot claim your own vault. Cancel it instead");
  if (v.target_address && v.target_address !== toAddr) throw E(403, "This vault is addressed to a different wallet");
  const acc = Math.max(0, req.accuracy || 0);
  if (acc > MAX_ACCURACY_M) throw E(400, `Your GPS fix is ${Math.trunc(acc)}m vague. Move somewhere with a clearer sky`);
  const dist = haversine(req.lat, req.lng, v.lat, v.lng);
  const slack = Math.min(acc, v.radius);
  v.attempts = [...v.attempts, { wn: ME.wn, at: t, dist: Math.trunc(dist), acc: Math.trunc(acc) }].slice(-20);
  if (dist > v.radius + slack) throw E(403, `You are ${Math.trunc(dist)}m away. This vault opens within ${v.radius}m`);
  v.claimed_wn = ME.wn; v.claimed_address = toAddr;
  if (s.name === "down") {
    v.status = "review";
    throw E(504, "The payout timed out on the network. We are checking it, do not try again yet");
  }
  let memo = `ZAIM vault: ${v.label}`.trim();
  if (v.message) memo = (memo + "\n\n" + v.message).slice(0, MEMO_MAX + 60);
  const txid = receive(s, { value: v.zats, memo });
  v.status = "claimed"; v.claim_txid = txid; v.claimed_at = now();
  return { ok: true, zec: v.zats / 1e8, txid, message: v.message, vault: vaultPublic(v) };
});

add("POST", "/api/geovault/:vault_id/cancel", AUTH, ({ s, params }) => {
  const v = s.vaults.get(params.vault_id);
  if (!v || v.creator_wn !== ME.wn) throw E(404, "No vault with that id");
  if (!["armed", "funding"].includes(v.status)) throw E(409, `This vault is ${v.status}`);
  if (v.status === "funding") throw E(409, "Wait for funding to land, then cancel");
  v.status = "refunding";
  if (!refundVault(s, v, "cancelled")) throw E(502, "The refund did not go through. The vault is unchanged, try again");
  return { ok: true, vault: vaultPublic(v) };
});

// ── admin ────────────────────────────────────────────────────────────────────
add("GET", "/api/admin/geovaults", ADMIN, ({ s }) => ({
  geovaults: [...s.vaults.values()].sort((a, b) => b.created - a.created).map((v) => ({
    id: v.id, label: v.label, status: v.status, zec: v.zats / 1e8, funded_zec: v.funded_zats / 1e8,
    lat: v.lat, lng: v.lng, radius: v.radius, opens_at: v.opens_at, closes_at: v.closes_at,
    creator_wn: v.creator_wn, claimed_wn: v.claimed_wn, fund_txid: v.fund_txid, claim_txid: v.claim_txid,
    refund_txid: v.refund_txid || "", attempts: v.attempts.length, has_message: !!v.message_enc, gated: !!v.target_address,
  })),
}));

add("GET", "/api/admin/stats", ADMIN, ({ s }) => {
  const names = new Set();
  for (const x of sessions.values()) { names.add(x.wallet_name); if (x.ai_wallet) names.add(x.ai_wallet); }
  const all = [...s.swaps.values()];
  return { wallets_active: [...names].sort(), wallets_sealed: 3, active_sessions: sessions.size, cached_wallets: names.size ? 1 : 0,
    swaps_total: all.length, swaps_open: all.filter((r) => !TERMINAL_SWAP_STATES.includes(r.status)).length };
});

add("GET", "/api/admin/sessions", ADMIN, () => ({
  sessions: [...sessions.entries()].map(([sid, x]) => ({
    session_id: sid.slice(0, 8) + "...", wallet_name: x.wallet_name,
    created: new Date(x.created * 1000).toISOString().replace("Z", "000"),
  })),
}));

add("GET", "/api/admin/escrow", ADMIN, ({ s }) => {
  const byStatus = {};
  let owed = 0, held = 0;
  for (const v of s.vaults.values()) {
    byStatus[v.status] = (byStatus[v.status] || 0) + 1;
    if (["armed", "claiming", "refunding", "review"].includes(v.status)) { owed += v.zats; held += v.funded_zats; }
  }
  const pools = { sapling: pool(), orchard: pool(), ironwood: pool(held ? [held] : []), transparent: pool() };
  return { address: ESCROW.z, balance: s.name === "down" ? { error: "504: Timeout" } : balanceJson(pools), vaults: byStatus,
    owed_zats: owed, owed_zec: owed / 1e8 };
});

add("POST", "/api/admin/seal_all", ADMIN, () => {
  const names = new Set();
  for (const x of sessions.values()) { names.add(x.wallet_name); if (x.ai_wallet) names.add(x.ai_wallet); }
  sessions.clear();
  return { sealed: [...names].sort(), left_plaintext: [] };
});

// ── only this copy has these ─────────────────────────────────────────────────
function setScenario(name) { S = seedScenario(name); }
add("GET", "/api/__walk/scenario", OPEN, ({ s }) => ({ name: s.name, names: SCENARIOS, since: s.t0 }));
add("POST", "/api/__walk/scenario", OPEN, ({ body }) => {
  const name = body && body.name;
  if (!SCENARIOS.includes(name)) throw E(400, `Unknown scenario. Use one of: ${SCENARIOS.join(", ")}`);
  setScenario(name);
  return { name: S.name, names: SCENARIOS, since: S.t0 };
});
// Someone else's vault next to the walker that opens (or closes) a few seconds
// from now, so a screen can be watched changing with the clock.
//   POST /api/__walk/soon {"in": 10}                  opens in 10 s
//   POST /api/__walk/soon {"in": -60, "closes_in": 8} open now, closes in 8 s
add("POST", "/api/__walk/soon", OPEN, ({ s, body }) => {
  const b = body || {}, t = now(), id = R.hex(16);
  const num = (x, d) => { const n = Number(x ?? d); if (!Number.isFinite(n)) throw E(400, "Numbers only"); return n; };
  const at = offset(num(b.north, 15), num(b.east, 10)), opens = t + num(b.in, 10), closes = t + num(b.closes_in, 2 * DAY);
  if (closes <= opens) throw E(400, "The window has to close after it opens");
  s.vaults.set(id, {
    id, creator_wn: OTHER.a, creator_address: OTHER.az, label: String(b.label || "Soon Drop").slice(0, 60),
    lat: at.lat, lng: at.lng, radius: 80, zats: 1000000, funded_zats: 1000000 + PAYOUT_RESERVE, message_enc: "", message: "",
    target_address: "", opens_at: opens, closes_at: closes, status: "armed",
    fund_txid: R.txid(), created: t - 60, claimed_wn: "", claimed_address: "", claim_txid: "", claimed_at: 0, attempts: [],
  });
  return { id };
});
add("POST", "/api/__walk/pay", OPEN, ({ s, body }) => {
  const r = body && body.id ? s.requests.find((x) => x.id === body.id) : s.requests.find((x) => !x.paid);
  if (!r) throw E(404, "No open request with that id");
  return { txid: receive(s, { value: r.zats, memo: r.memo }), request: r.id };
});
add("POST", "/api/__walk/receive", OPEN, ({ s, body }) => {
  const b = body || {};
  const who = PEOPLE[b.from] ? PEOPLE[b.from].address : (b.from || "");
  const zats = b.zec ? toZats(b.zec) : DUST;
  const memo = (b.memo || "") + (who && b.memo ? `\nReply-to: ${who}` : "");
  return { txid: receive(s, { value: zats, memo }) };
});
add("POST", "/api/__walk/seal", OPEN, () => { walletSealed = true; return { sealed: true }; });
// Every send answers "may still go through" until switched off, with nothing
// else changed: how a swap or a payment behaves when its outcome is not known.
add("POST", "/api/__walk/unsure", OPEN, ({ body }) => { sendsUnsure = !!(body && body.on); return { unsure: sendsUnsure }; });

// ── the server ───────────────────────────────────────────────────────────────
const SWAP_PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ZAIM Swap, test copy</title>
<body style="font-family:system-ui;margin:0;padding:32px 16px;background:#f4f1ea;color:#111">
<h1 style="font-size:28px;margin:0 0 12px">ZAIM Swap, test copy</h1>
<p style="font-size:16px;line-height:1.5;max-width:520px">The real app opens the swap site here. This copy stays on your computer. The made up swap pays out in about 45 seconds, then ZAIM shields it.</p>
<p><a href="#" onclick="history.back();return false" style="font-size:16px;color:#1f3bff">Back to ZAIM</a></p>`;

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on("data", (c) => { size += c.length; if (size > 4e6) { reject(E(413, "Request body too large")); req.destroy(); } else parts.push(c); });
    req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
    req.on("error", reject);
  });
}
function getSession(req) {
  const token = String(req.headers.authorization || "").replaceAll("Bearer ", "");
  const session = sessions.get(token);
  if (!session) throw E(401, "Not authenticated");
  if (now() - session.created > 7 * DAY) { sessions.delete(token); throw E(401, "Session expired. Enter your seed to sign in again"); }
  if (walletSealed) throw E(401, "Wallet is sealed. Enter your seed to unlock it");
  return { token, session };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, "") : url.pathname;
  let status = 200, out = null, type = "application/json";
  try {
    advance();
    if (req.method === "OPTIONS") { status = 204; out = ""; }
    else if (req.method === "GET" && path === "/__walk/swap") { type = "text/html; charset=utf-8"; out = SWAP_PAGE; }
    else {
      const hits = routes.filter((r) => r.re.test(path));
      if (!hits.length) throw E(404, "Not Found");
      const route = hits.find((r) => r.method === req.method);
      if (!route) throw E(405, "Method Not Allowed");
      const ctx = { s: S, req, query: url.searchParams, params: {} };
      route.re.exec(path).slice(1).forEach((v, i) => { ctx.params[route.keys[i]] = decodeURIComponent(v); });
      if (route.opts.admin && String(req.headers["x-admin-token"] || "") !== ADMIN_PASSWORD) throw E(403, "Admin access denied");
      if (route.opts.auth) Object.assign(ctx, getSession(req));
      if (req.method === "POST") {
        const raw = await readBody(req);
        if (raw.trim()) {
          try { ctx.body = JSON.parse(raw); }
          catch (e) { throw E(422, [{ type: "json_invalid", loc: ["body", 0], msg: "JSON decode error", input: {}, ctx: { error: e.message } }]); }
        }
      }
      out = JSON.stringify(await route.fn(ctx));
    }
  } catch (e) {
    if (e instanceof HttpError) { status = e.status; out = JSON.stringify({ detail: e.detail }); }
    else {
      // An error nothing catches: the real server answers in plain text, not JSON.
      console.error("[walk] unhandled:", e);
      status = 500; type = "text/plain; charset=utf-8"; out = "Internal Server Error";
    }
  }
  const origin = req.headers.origin;
  const headers = { "content-type": type, "cache-control": "no-store" };
  if (origin && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-headers"] = "authorization, content-type, x-admin-token";
    headers["access-control-allow-methods"] = "GET, POST, OPTIONS";
  }
  res.writeHead(status, headers);
  res.end(out);
  console.log(`${req.method} ${path} ${status}`);
});

const first = process.env.WALK_SCENARIO || "full";
if (!SCENARIOS.includes(first)) { console.error(`walk: unknown WALK_SCENARIO "${first}". Use one of: ${SCENARIOS.join(", ")}`); process.exit(2); }
setScenario(first);
setInterval(advance, 1000);
server.listen(PORT, HOST, () => {
  console.log(`[walk] ZAIM test copy on http://${HOST}:${PORT}  scenario=${S.name}  AI relay=${RELAY_ON ? "on" : "off"}  admin password=${ADMIN_PASSWORD}`);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { server.close(); process.exit(0); });
