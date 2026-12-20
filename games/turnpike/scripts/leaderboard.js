// js/leaderboard.js — local top-10 + optional online sync
const LOCAL_KEY = "turnpike.lb.local";
const NAME_KEY = "turnpike.lb.name";
const ENDPOINT_KEY = "turnpike.lb.endpoint";
// Public shared backend, baked in so every player syncs automatically.
// The start-screen box overrides it (empty box = local-only).
const DEFAULT_LB = "https://turnpike-leaderboard.tigerjohnson.workers.dev";

export function lbName() {
  return localStorage.getItem(NAME_KEY) || "DRIVER";
}

export function setLbName(n) {
  localStorage.setItem(NAME_KEY, n);
}

/** Online endpoint: ?lb=<url> wins once and is remembered; else the stored
 *  value, else the built-in default. An empty stored value means local-only.
 *  Headless runs (CLI, playtests, replays) skip the default: they reach only
 *  the game folder, so the board stays local there and runs stay repeatable. */
export function lbEndpoint() {
  const q = new URLSearchParams(location.search).get("lb");
  if (q) localStorage.setItem(ENDPOINT_KEY, q);
  const stored = localStorage.getItem(ENDPOINT_KEY);
  if (stored !== null) return stored;
  if (navigator.webdriver) return "";
  return DEFAULT_LB;
}

/** Save the endpoint from the start-screen input box. */
export function setLbEndpoint(url) {
  localStorage.setItem(ENDPOINT_KEY, url || "");
}

export function localTop() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY)) || [];
  } catch {
    return [];
  }
}

export function saveLocal(entry) {
  const list = localTop();
  list.push(entry);
  list.sort((a, b) => b.score - a.score);
  const top = list.slice(0, 50);
  localStorage.setItem(LOCAL_KEY, JSON.stringify(top));
  return top.slice(0, 10);
}

/** GET the shared top list; null when no endpoint configured. */
export async function fetchRemote() {
  const url = lbEndpoint();
  if (!url) return null;
  // The online board is a real-time extra: headless runs skip it (empty
  // localStorage, no endpoint) and the studio shows it as OFFLINE when the
  // worker is unreachable. The game itself never depends on it.
  // habit-ok: remote-url
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : data.scores || [];
}

/** POST a run to the shared board; true when accepted. */
export async function submitRemote(entry) {
  const url = lbEndpoint();
  if (!url) return false;
  // habit-ok: remote-url
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(entry),
  });
  return res.ok;
}