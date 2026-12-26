// One fetch layer for every screen. The part that matters: a 401 means the
// wallet sealed itself (idle timeout, server restart, expired session), and
// before this existed each screen just showed raw errors forever while the
// user looked signed in. Now any 401 signs out cleanly and says why.

export const NOTICE_KEY = "zaim_notice";

function headers() {
  const t = localStorage.getItem("zaim_token");
  return { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) };
}

async function handle(r) {
  if (r.status === 401 && localStorage.getItem("zaim_token")) {
    localStorage.removeItem("zaim_token");
    try {
      const d = await r.json();
      localStorage.setItem(NOTICE_KEY, d.detail || "Your wallet sealed itself. Enter your seed to open it again.");
    } catch (e) {
      localStorage.setItem(NOTICE_KEY, "Your wallet sealed itself. Enter your seed to open it again.");
    }
    location.reload();
    throw new Error("Signed out");
  }
  // A server that is down answers with an error page, not JSON, and a dropped
  // connection answers with nothing. Neither may reach the screen as a parser
  // error: say what happened in plain words.
  let d = null;
  try { d = await r.json(); } catch (e) { d = null; }
  // The status rides on the error. A screen that has to tell "the server said
  // no" from "nobody knows what happened" reads that, never the wording.
  if (!r.ok) throw Object.assign(new Error(plain(detailOf(d), r.status) || (r.status >= 500 ? DOWN : "That did not work. Try again.")), { status: r.status });
  if (d === null) throw Object.assign(new Error(DOWN), { status: r.status, unread: true });
  return d;
}

const DOWN = "ZAIM is not answering right now. Try again in a minute.";
const OFFLINE = "Could not reach ZAIM. Check your connection and try again.";

// FastAPI sends a string for its own errors and a list for a rejected field.
function detailOf(d) {
  const x = d && d.detail;
  if (!x) return "";
  if (typeof x === "string") return x;
  if (Array.isArray(x) && x[0] && x[0].msg) return String(x[0].msg);
  return "";
}

// The wallet engine's own words never reach a person. What it means does.
function plain(text, status) {
  if (!text) return "";
  if (text === "Timeout") return "That took too long. Try again in a minute.";
  if (text === "CLI not found") return DOWN;
  if (/^CLI error/i.test(text)) {
    if (/address/i.test(text)) return "That address does not look right. Check it and try again.";
    if (/memo/i.test(text)) return "That memo is too long or has letters Zcash cannot carry.";
    return "The wallet could not do that. Try again in a minute.";
  }
  if (status === 503 && /engine/i.test(text)) return "The wallet is restarting. Try again in a minute.";
  // A server not yet updated still sends the resolver's own error after this.
  if (/^Swap service unreachable/i.test(text)) return "The swap service is not answering right now. Try again in a minute.";
  return text;
}

const call = (p, init) => fetch(`/api${p}`, init).catch(() => { throw new Error(OFFLINE); }).then(handle);

export const apiGet = (p) => call(p, { headers: headers() });
export const apiPost = (p, b) => call(p, { method: "POST", headers: headers(), body: JSON.stringify(b) });

// The sign-out notice for the auth screen: read it when the screen is built,
// clear it once the screen is up. Doing both in one step lost the notice
// whenever the screen was built twice before it showed.
export const readNotice = () => localStorage.getItem(NOTICE_KEY) || "";
export const clearNotice = () => localStorage.removeItem(NOTICE_KEY);
