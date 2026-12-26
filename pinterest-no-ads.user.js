// ==UserScript==
// @name          Pinterest: No Ads
// @description   Hides sponsored pins and closes the gaps they leave.
// @version       1.1.0
// @match         *://*.pinterest.com/*
// @exclude-match *://ads.pinterest.com/*
// @exclude-match *://business.pinterest.com/*
// @run-at        document-start
// @inject-into   content
// @noframes
// @grant         GM.addStyle
// ==/UserScript==

(() => {
  "use strict";

  // "hide" removes ads. "outline" draws a red box around them instead,
  // so you can check the script is catching the right pins.
  const MODE = "hide";

  // The label on an ad must match one of these exactly (upper/lower case ignored).
  // If your Pinterest isn't in English, add the word you see, e.g. /^sponsorisé$/
  const LABELS = [/^sponsored$/, /^promoted$/, /^(promoted|sponsored) by\b.{0,60}$/];

  const CARD = '[data-grid-item], [role="listitem"], [data-test-id="pin"]';
  const MARK = "data-no-ads";

  // Closing the gap: Pinterest's own grid watches the wrapper inside each pin
  // ([data-grid-item-idx]) and moves the pins below when its height changes.
  // It ignores a height of 0, so the wrapper is shrunk to 1px instead.
  GM.addStyle(MODE === "outline"
    ? `[${MARK}] { outline: 4px solid red !important; outline-offset: -4px; }`
    : `[${MARK}] { height: 0 !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important;
         overflow: hidden !important; visibility: hidden !important; pointer-events: none !important; }
       [${MARK}] * { visibility: hidden !important; }
       [${MARK}] [data-grid-item-idx] { height: 1px !important; min-height: 0 !important; overflow: hidden !important; }`);

  // Lowercase, and strip invisible characters that are sometimes used to dodge blockers.
  const clean = (text) => (text ?? "").replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const isLabel = (text) => {
    if (!text || text.length > 200) return false; // too long to be a label
    const t = clean(text);
    return LABELS.some((label) => label.test(t));
  };

  function isAd(card) {
    for (const el of card.querySelectorAll("*")) {
      // Never judge a pin by its title: someone may have saved a pin called "Sponsored".
      if (el.closest("h1, h2, h3")) continue;
      // 1. In an attribute
      if (isLabel(el.getAttribute("title")) || isLabel(el.getAttribute("aria-label"))) return true;
      // 2. As text, including a word split across several elements
      if (isLabel(el.textContent) && !el.querySelector("h1, h2, h3")) return true;
      // 3. As an SVG that points at text stored elsewhere on the page
      if (el.localName === "use") {
        const ref = el.getAttribute("href") ?? el.getAttribute("xlink:href");
        if (ref?.startsWith("#") && isLabel(document.getElementById(ref.slice(1))?.textContent)) return true;
      }
    }
    return false;
  }

  // Pinterest loads pins as you scroll and can reuse old cards for new pins,
  // so changed cards are re-checked, and un-hidden if they are no longer ads.
  // This runs straight away, before the browser draws the page, so ads don't flash up
  // and Pinterest never measures them at full height.
  const queue = new Set();

  function check() {
    for (const card of queue) if (card.isConnected) card.toggleAttribute(MARK, isAd(card));
    queue.clear();
  }

  function add(node) {
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el) return;
    // Use the outermost card, so the whole pin goes and not just part of it.
    for (let card = el.closest(CARD); card; card = card.parentElement?.closest(CARD)) {
      if (!card.parentElement?.closest(CARD)) queue.add(card);
    }
    for (const card of el.querySelectorAll(CARD)) if (!card.parentElement?.closest(CARD)) queue.add(card);
  }

  new MutationObserver((changes) => {
    for (const { type, target, addedNodes } of changes) {
      if (type === "childList") addedNodes.forEach(add);
      if (target !== document) {
        const card = target.nodeType === Node.ELEMENT_NODE ? target.closest(CARD) : target.parentElement?.closest(CARD);
        if (card) add(card);
      }
    }
    check();
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["title", "aria-label"] });

  if (document.documentElement) add(document.documentElement);
  check();
})();
