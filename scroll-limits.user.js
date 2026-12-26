// ==UserScript==
// @name         Scroll Limits
// @description  Daily limits for Instagram, LinkedIn and Facebook. No YouTube Shorts.
// @version      1.1.0
// @match        *://instagram.com/*
// @match        *://www.instagram.com/*
// @match        *://linkedin.com/*
// @match        *://www.linkedin.com/*
// @match        *://facebook.com/*
// @match        *://www.facebook.com/*
// @match        *://m.facebook.com/*
// @match        *://web.facebook.com/*
// @match        *://mbasic.facebook.com/*
// @match        *://youtube.com/*
// @match        *://www.youtube.com/*
// @match        *://m.youtube.com/*
// @run-at       document-start
// @inject-into  content
// @noframes
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.addStyle
// ==/UserScript==

(() => {
"use strict";

// ---------------------------------------------------------------
// YOUR LIMITS. Edit here, then reload the extension.
// There is deliberately no settings screen: a limit you can change
// in two clicks is not much of a limit.
// ---------------------------------------------------------------
const MINUTE = 60_000;

const RULES = {
  // Time limit: the clock runs only while the tab is visible.
  instagram: {
    label: "Instagram",
    type: "time",
    limit: 5 * MINUTE,
    // Never counted or blocked: login, and "Log in with Instagram".
    free: [/^\/(accounts|challenge|oauth)(\/|$)/],
  },

  // The clock runs only on scrolling pages. Everything else (search, jobs,
  // messages, profiles, company pages, settings) is always open.
  linkedin: {
    label: "LinkedIn",
    type: "time",
    limit: 5 * MINUTE,
    only: [
      /^\/(home)?$/,
      /^\/(feed|posts|pulse|video|news|groups|games)(\/|$)/, // the feed, single posts, articles, videos
      /^\/(notifications|mynetwork)(\/|$)/,                 // delete this line to leave these open too
      /^\/in\/[^/]+\/recent-activity(\/|$)/,               // someone's post history
      /^\/(company|school|showcase)\/[^/]+\/posts(\/|$)/,  // the Posts tab on a company page
    ],
    stillOpen: "Search, jobs, messages, profiles and company pages are still open.",
    search: { label: "Search LinkedIn", href: "https://www.linkedin.com/search/results/all/?keywords=" },
    exits: [
      { text: "Jobs", href: "https://www.linkedin.com/jobs/" },
      { text: "Messages", href: "https://www.linkedin.com/messaging/" },
    ],
  },

  // One visit a day. It ends when you have been away for `awayFor`,
  // or after `limit` of viewing, whichever comes first.
  facebook: {
    label: "Facebook",
    type: "visit",
    limit: 10 * MINUTE,
    awayFor: 2 * MINUTE,
    // Login, "Log in with Facebook", share dialogs, and the ads/business tools.
    free: [
      /^\/(login|dialog|checkpoint|recover|two_step_verification|two_factor|sharer|share_channel|ads|adsmanager|business)(\.php)?(\/|$)/,
      /^\/v\d+\.\d+\/dialog\//,
    ],
  },

  // Always blocked, but only on the matching pages.
  youtube: {
    label: "YouTube Shorts",
    type: "block",
    only: [/^\/shorts(\/|$)/, /^\/feed\/shorts(\/|$)/],
    exits: [{ text: "Go to YouTube", href: "https://www.youtube.com/" }],
  },
};

// ---------- storage: the same shape the Safari extension uses ----------
const store = {
  runtime: { id: "userscript" },
  storage: { local: {
    async get(key) {
      const text = await GM.getValue(key, "");
      return text ? { [key]: JSON.parse(text) } : {};
    },
    async set(entry) {
      for (const [key, value] of Object.entries(entry)) await GM.setValue(key, JSON.stringify(value));
    },
  } },
};

GM.addStyle(`
/* Hide the page under the block screen */
html[data-scroll-limits] { overflow: hidden !important; }
html[data-scroll-limits] > body { visibility: hidden !important; }
html[data-scroll-limits] > body * { visibility: hidden !important; }

/* Remove Shorts from YouTube's home, search, sidebar and channel pages.
   Cosmetic only: opening a Short is blocked by address even if these go stale. */
ytd-reel-shelf-renderer,
ytd-rich-shelf-renderer[is-shorts],
ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),
grid-shelf-view-model:has(a[href^="/shorts/"]),
ytd-rich-item-renderer:has(a[href^="/shorts/"]),
ytd-video-renderer:has(a[href^="/shorts/"]),
ytd-grid-video-renderer:has(a[href^="/shorts/"]),
ytd-compact-video-renderer:has(a[href^="/shorts/"]),
ytd-guide-entry-renderer:has(a[title="Shorts"]),
ytd-mini-guide-entry-renderer[aria-label="Shorts"],
yt-tab-shape[tab-title="Shorts"],
ytm-reel-shelf-renderer,
ytm-shorts-lockup-view-model,
ytm-rich-section-renderer:has(a[href^="/shorts/"]),
ytm-pivot-bar-item-renderer:has(.pivot-shorts) { display: none !important; }
`);

// Decides what should happen. No DOM and no storage in here, so it is easy to test.

function siteFor(hostname) {
  return Object.keys(RULES).find((s) => hostname === `${s}.com` || hostname.endsWith(`.${s}.com`));
}

function dayKey(now) {
  const d = new Date(now); // local time, so limits reset at your midnight
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function freshState(now) {
  return { day: dayKey(now), used: 0, last: 0, started: false, done: false };
}

function todayState(saved, now) {
  return saved && saved.day === dayKey(now) ? { ...saved } : freshState(now);
}

// Closes a visit once you have been away long enough.
function settle(rule, state, now) {
  if (rule.type === "visit" && state.started && !state.done && now - state.last > rule.awayFor) state.done = true;
  if (rule.type !== "block" && state.used >= rule.limit) state.done = true;
  return state;
}

// Returns { view: "free" | "running" | "ask" | "blocked", state, left }
function step(rule, saved, now, path) {
  if (rule.type === "block") return { view: rule.only.some((r) => r.test(path)) ? "blocked" : "free" };
  // A rule lists either the pages that count (`only`) or the pages that don't (`free`).
  const counts = rule.only ? rule.only.some((r) => r.test(path)) : !rule.free.some((r) => r.test(path));
  if (!counts) return { view: "free" };

  const state = settle(rule, todayState(saved, now), now);
  if (state.done) return { view: "blocked", state };
  if (rule.type === "visit" && !state.started) return { view: "ask", state };

  // `last` is shared by every tab, so two open tabs never count double.
  // A gap of more than 3s means you were elsewhere, so it is not counted.
  const gap = now - state.last;
  if (gap > 0 && gap <= 3000) state.used += gap;
  state.last = now;
  settle(rule, state, now);
  return { view: state.done ? "blocked" : "running", state, left: Math.max(0, rule.limit - state.used) };
}

function clock(ms) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

(() => {
  const api = store;
  const site = siteFor(location.hostname);
  const rule = RULES[site];
  if (!rule) return;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; margin: 0; }
    .screen, .pill { font-family: -apple-system, system-ui, sans-serif; color: #1d2a26; }
    .screen { position: fixed; inset: 0; z-index: 2147483647; background: #eef2ee;
      display: grid; place-content: center; gap: 12px; padding: 32px; max-width: none; }
    .screen > * { width: min(30rem, calc(100vw - 64px)); }
    h1 { font-size: 30px; line-height: 1.2; font-weight: 650; letter-spacing: -0.01em; }
    p { font-size: 17px; line-height: 1.5; color: #4b5c56; }
    .row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
    button, a { font: 600 16px/1 -apple-system, system-ui, sans-serif; padding: 13px 18px; border-radius: 9px;
      border: 1px solid #1f5c4a; background: #1f5c4a; color: #fff; text-decoration: none; cursor: pointer; }
    button.quiet { background: transparent; color: #1f5c4a; }
    form { display: flex; gap: 10px; width: 100%; }
    input { flex: 1; min-width: 0; font: 400 16px/1.2 -apple-system, system-ui, sans-serif; padding: 11px 14px;
      border-radius: 9px; border: 1px solid #8fa39b; background: #fff; color: #1d2a26; }
    :focus-visible { outline: 3px solid #d98e2b; outline-offset: 2px; }
    .pill { position: fixed; left: 14px; bottom: 14px; z-index: 2147483647; pointer-events: none;
      font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; padding: 7px 11px;
      border-radius: 8px; background: #1d2a26; color: #fff; }
    .pill.low { background: #a8480f; }
    @media (max-width: 600px) { .pill { bottom: calc(68px + env(safe-area-inset-bottom)); } }
    @media (prefers-color-scheme: dark) {
      .screen { background: #14201c; color: #edf3ef; }
      p { color: #a9bab3; }
      button, a { background: #8fd0b8; border-color: #8fd0b8; color: #10231c; }
      button.quiet { background: transparent; color: #8fd0b8; }
      input { background: #1d2c27; border-color: #4e655c; color: #edf3ef; }
    }`;

  // ---------- drawing ----------
  const host = document.createElement("scroll-limits");
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  root.adoptedStyleSheets = [sheet];
  let drawn = "";

  const el = (tag, text, props = {}) => Object.assign(document.createElement(tag), { textContent: text, ...props });

  function screen(title, body, actions) {
    const box = el("div", "", { className: "screen" });
    const row = el("div", "", { className: "row" });
    row.append(...actions);
    box.append(el("h1", title), el("p", body), row);
    return box;
  }

  function searchBox() {
    const form = el("form", "");
    const input = el("input", "", { type: "search", placeholder: rule.search.label });
    input.setAttribute("aria-label", rule.search.label);
    form.append(input, el("button", "Search", { type: "submit" }));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const words = input.value.trim();
      if (words) location.href = rule.search.href + encodeURIComponent(words);
    });
    return form;
  }

  // Keep typing on the block screen away from the site's own keyboard shortcuts.
  for (const type of ["keydown", "keypress", "keyup"]) host.addEventListener(type, (e) => e.stopPropagation());

  function buildScreen(view) {
    if (view === "ask") {
      const mins = Math.round(rule.limit / MINUTE);
      const start = el("button", "Start today's check");
      start.addEventListener("click", startVisit);
      const leave = el("button", "Not now", { className: "quiet" });
      leave.addEventListener("click", goBack);
      return screen(`Use today's ${rule.label} check?`,
        `You get one a day. It lasts up to ${mins} minutes and ends once you have been away for ${Math.round(rule.awayFor / MINUTE)}.`,
        [start, leave]);
    }
    const actions = (rule.exits ?? []).map(({ text, href }) => el("a", text, { href }));
    if (rule.search) actions.unshift(searchBox());
    if (rule.type === "block") return screen("Shorts are blocked", "The rest of YouTube works as usual.", actions);
    const why = rule.type === "visit" ? "You've used today's check." : `You've used today's ${Math.round(rule.limit / MINUTE)} minutes.`;
    const extra = rule.stillOpen ? ` ${rule.stillOpen}` : "";
    return screen(`${rule.label} is done for today`, `${why} It opens again at midnight.${extra}`, actions);
  }

  function draw(view, left) {
    const covered = view === "blocked" || view === "ask";
    if (covered) {
      document.documentElement.setAttribute("data-scroll-limits", "covered");
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      document.querySelectorAll("video, audio").forEach((m) => m.pause());
    } else {
      document.documentElement.removeAttribute("data-scroll-limits");
    }

    if (view === "free") { host.remove(); drawn = ""; return; }
    if (!host.isConnected) document.documentElement.append(host);

    if (drawn !== view) {
      root.replaceChildren(covered ? buildScreen(view) : el("div", "", { className: "pill" }));
      drawn = view;
    }
    if (view === "running") {
      const pill = root.querySelector(".pill");
      pill.textContent = `${clock(left)} left`;
      pill.classList.toggle("low", left <= MINUTE);
    }
  }

  // Autoplay can fire after the page is covered.
  document.addEventListener("play", (e) => {
    if (document.documentElement.hasAttribute("data-scroll-limits")) e.target.pause?.();
  }, true);

  // ---------- running ----------
  let busy = false;
  let href = location.href;

  async function tick() {
    if (busy || document.visibilityState !== "visible") return;
    busy = true;
    try {
      const saved = rule.type === "block" ? null : (await api.storage.local.get(site))[site];
      const result = step(rule, saved, Date.now(), location.pathname);
      if (result.state) await api.storage.local.set({ [site]: result.state });
      draw(result.view, result.left);
    } catch (err) {
      // The extension was reloaded or removed; this copy of the script is orphaned.
      if (!api.runtime?.id) timers.forEach(clearInterval);
      else console.warn("Scroll Limits:", err);
    } finally {
      busy = false;
    }
  }

  async function startVisit() {
    const now = Date.now();
    const state = todayState((await api.storage.local.get(site))[site], now);
    if (!state.started) await api.storage.local.set({ [site]: { ...state, started: true, last: now } });
    tick();
  }

  function goBack() {
    if (history.length > 1) history.back();
    else location.href = "about:blank";
  }

  const timers = [
    setInterval(tick, 1000),
    // These sites change page without reloading, so watch the address too.
    setInterval(() => { if (location.href !== href) { href = location.href; tick(); } }, 200),
  ];
  document.addEventListener("visibilitychange", tick);
  addEventListener("pageshow", tick);
  tick();
})();

})();
