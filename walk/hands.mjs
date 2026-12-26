#!/usr/bin/env node
/* Hands for the walk: one browser, a computer window and a phone window, kept
   open so every screen can be used a press at a time.

     node walk/hands.mjs            start (stays up; WALK_HANDS_PORT, default 9444)
     curl -s 127.0.0.1:9444 -H "x-walk-secret: $(cat ~/.zaim-walk-hands)" --data-binary '<js>'

   The posted text is the body of an async function with these in scope:
     desktop, phone      Playwright pages (1280x800 and a 390x844 touch phone)
     both(fn)            run fn(page, name) on each, returns {desktop, phone}
     see(page)           what a person reads: the frame's visible text
     shot(page, name)    save a picture in WALK_SHOTS (never leaves this Mac)
     faults(page)        measured faults: sideways scroll, clipped words, small taps
     log()               console errors and failed requests since the last call
     fresh               true when the browser was just opened (screens start over)
   Only ever pointed at the local test copy. */
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const PORT = Number(process.env.WALK_HANDS_PORT || 9444);
const APP = process.env.WALK_APP || "http://127.0.0.1:5199";
const REST_MS = Number(process.env.WALK_HANDS_REST_MS || 20000);
const SHOTS = process.env.WALK_SHOTS || path.join(os.tmpdir(), "zaim-walk-shots");
const PW = process.env.WALK_PLAYWRIGHT ||
  path.join(os.homedir(), "Developer/Projects/Code/11river-platform-v2/node_modules/playwright");
const { chromium } = createRequire(import.meta.url)(PW);

if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(APP)) {
  console.error("hands: WALK_APP must be a local address"); process.exit(2);
}
fs.mkdirSync(SHOTS, { recursive: true });

/* The browser is opened when a press needs it and shut after a short rest:
   this Mac allows two at a time and sweeps up ones left idle. Sign ins are
   kept between openings; where a screen was is not, so each run starts from
   the first screen. */
const events = [];
const KINDS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};
const kept = {};            // name -> storage state from the last run
let browser = null, pages = {}, rest = null;
async function open(name) {
  const ctx = await browser.newContext({
    ...KINDS[name], baseURL: APP, permissions: ["geolocation", "clipboard-read", "clipboard-write"],
    geolocation: { latitude: 36.1147, longitude: -115.1728 },
    ...(kept[name] ? { storageState: kept[name] } : {}),
  });
  // Nothing but the local copy is ever reached, whatever a link says.
  await ctx.route((u) => !/^(127\.0\.0\.1|localhost)$/.test(new URL(u).hostname), (r) => {
    events.push(`${name} BLOCKED outside request ${r.request().url()}`); r.abort();
  });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") events.push(`${name} console: ${m.text().slice(0, 300)}`); });
  page.on("pageerror", (e) => events.push(`${name} crash: ${String(e.message).slice(0, 300)}`));
  page.on("requestfailed", (r) => events.push(`${name} failed: ${r.method()} ${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => { if (r.status() >= 400) events.push(`${name} ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  page.on("dialog", (d) => { events.push(`${name} dialog(${d.type()}): ${d.message()}`); d.accept(); });
  return page;
}
async function ensure() {
  clearTimeout(rest);
  const alive = browser && browser.isConnected() && pages.desktop && !pages.desktop.isClosed() && pages.phone && !pages.phone.isClosed();
  if (alive) return false;
  try { await browser?.close(); } catch {}
  browser = await chromium.launch({ headless: true });
  pages = { desktop: await open("desktop"), phone: await open("phone") };
  return true;
}
async function keep() {
  for (const n of Object.keys(pages)) { try { kept[n] = await pages[n].context().storageState(); } catch {} }
  clearTimeout(rest);
  rest = setTimeout(async () => { try { await browser?.close(); } catch {} browser = null; pages = {}; }, REST_MS);
}

const both = async (fn) => ({ desktop: await fn(pages.desktop, "desktop"), phone: await fn(pages.phone, "phone") });
const see = (page) => page.evaluate(() => {
  const f = document.querySelector(".mp-frame") || document.body;
  return f.innerText.replace(/\n{2,}/g, "\n").trim();
});
const shot = async (page, name) => {
  const f = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: f, fullPage: false });
  return f;
};
const log = () => events.splice(0);
const faults = (page) => page.evaluate(() => {
  const out = [];
  const frame = document.querySelector(".mp-frame") || document.body;
  const fr = frame.getBoundingClientRect();
  if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${window.innerWidth})`);
  const seen = new Set();
  const label = (el) => (el.getAttribute("aria-label") || el.innerText || el.placeholder || el.tagName).trim().replace(/\s+/g, " ").slice(0, 40);
  for (const el of frame.querySelectorAll("*")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    if (r.right > fr.right + 1 || r.left < fr.left - 1) {
      const k = "out:" + label(el); if (!seen.has(k)) { seen.add(k); out.push(`sticks out of the frame: "${label(el)}"`); }
    }
    // Words cut off with an ellipsis, or a box whose words are wider than it.
    if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && cs.overflow !== "visible" && el.innerText) {
      const k = "cut:" + label(el); if (!seen.has(k)) { seen.add(k); out.push(`words cut off: "${label(el)}"`); }
    }
    // cursor is inherited, so only the outermost pointer box counts as the target.
    const inherits = el.parentElement && getComputedStyle(el.parentElement).cursor === "pointer";
    const tappable = el.matches("button, a, input, textarea, select, [role=button]") || (cs.cursor === "pointer" && !inherits && !el.closest("button, a"));
    if (tappable && window.innerWidth < 500 && r.height < 43.5 && !el.matches("input[type=range]")) {
      const k = "tap:" + label(el); if (!seen.has(k)) { seen.add(k); out.push(`tap target ${Math.round(r.height)}px tall: "${label(el)}"`); }
    }
    const fs = parseFloat(cs.fontSize);
    if (el.children.length === 0 && el.innerText && el.innerText.trim() && fs < 10) {
      const k = "tiny:" + label(el); if (!seen.has(k)) { seen.add(k); out.push(`${fs}px words: "${label(el)}"`); }
    }
  }
  return out;
});

/* This port runs what it is sent, so it only listens to its own starter: a
   fresh secret per run, kept in a file only this user can read, must come in
   a header no web page can set without asking first. A request from a browser
   page (it carries Origin) or for another host name is turned away. */
const SECRET = crypto.randomBytes(32).toString("hex");
const SECRET_FILE = process.env.WALK_HANDS_SECRET_FILE || path.join(os.homedir(), ".zaim-walk-hands");
fs.writeFileSync(SECRET_FILE, SECRET, { mode: 0o600 });
fs.chmodSync(SECRET_FILE, 0o600);
const allowed = (req) => {
  if (req.method !== "POST") return false;
  if (req.headers.origin || req.headers.referer) return false;
  if (req.headers.host !== `127.0.0.1:${PORT}`) return false;
  const got = Buffer.from(String(req.headers["x-walk-secret"] || ""));
  const want = Buffer.from(SECRET);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
};

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
http.createServer((req, res) => {
  if (!allowed(req)) { res.statusCode = 403; res.end("no\n"); req.resume(); return; }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", async () => {
    let out;
    try {
      const fresh = await ensure();
      const fn = new AsyncFunction("desktop", "phone", "both", "see", "shot", "faults", "log", "fresh", body);
      out = { ok: await fn(pages.desktop, pages.phone, both, see, shot, faults, log, fresh) };
    } catch (e) { out = { error: String(e.message || e).slice(0, 1500) }; }
    await keep();
    // The same line many times over (a poll failing while a server is down)
    // is said once, with its count.
    const seen = new Map();
    for (const e of events.splice(0)) seen.set(e, (seen.get(e) || 0) + 1);
    const ev = [...seen].filter(([e]) => !/console: Failed to load resource/.test(e)).map(([e, n]) => (n > 1 ? `${e} (x${n})` : e));
    if (ev.length) out.events = ev;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(out, null, 1) + "\n");
  });
}).listen(PORT, "127.0.0.1", () => console.log(`hands: up on ${PORT}, app ${APP}, pictures in ${SHOTS}`));

const bye = async () => {
  try { fs.rmSync(SECRET_FILE, { force: true }); } catch {}
  try { await browser?.close(); } catch {}
  process.exit(0);
};
process.on("SIGINT", bye); process.on("SIGTERM", bye);
