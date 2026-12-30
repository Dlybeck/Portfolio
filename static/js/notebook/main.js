// Starts the notebook: picks phone or desktop, builds the book, the wheel and the cover,
// and keeps the address bar in step with the page that is showing.

import { createBook } from "./book.js?v=8";
import { createCover } from "./cover.js?v=9";
import { enhance, settled } from "./media.js";
import { createTabs } from "./tabs.js?v=3";
import { createWheel } from "./wheel.js?v=8";
import { createWheelTip } from "./wheel-tip.js?v=1";
import { watchScroll } from "./scroll.js?v=1";
import { hasSeenOpening, liftCornerOnce, playOpening, rememberOpening } from "./opening.js?v=2";
import { reducedMotion } from "./motion.js";

const root = document.getElementById("notebook");
const data = JSON.parse(document.getElementById("nb-data").textContent);
const sourceNode = document.getElementById("nb-sources");
const sources = new Map([...sourceNode.querySelectorAll(":scope > article")].map((a) => [a.dataset.page, a]));
const wide = window.matchMedia("(min-width: 900px), (orientation: landscape) and (min-width: 640px), (orientation: landscape) and (max-height: 520px) and (min-width: 560px)");

/** Where an address points: a page and maybe a part of it, or null for the closed cover. */
function targetFor({ pathname, hash }) {
  const route = data.routes[pathname.replace(/(.)\/$/, "$1")];
  if (route) return route;
  const name = hash.slice(1);
  const found = Object.entries(data.pages).find(([, page]) => page.hash && page.hash === name);
  if (found) return { page: found[0], anchor: null };
  const old = data.hashAliases[name]; // an address from before the intro page went
  return old ? { page: old, anchor: null } : null;
}

/** The address a page lives at. Pages without a route of their own use a hash on "/". */
const addressOf = (id) => data.pages[id].path || `/#${data.pages[id].hash}`;
const here = () => location.pathname + location.hash;

// ---------- the history ----------
// A turn is a step, so Back undoes it: every turn writes its entry at once (a link, the contents, the cover, a corner, a swipe, a key).
// The turns one wheel input makes (a spin through several pages, a drag, opening the cover and then turning) share one entry, so a
// fast spin does not bury the history; wheel.js numbers each input. One continuous scroll that goes forward and then back to where it
// began leaves that start page on the history twice. Back or Forward ends the input, and showing the page of an entry they landed on
// only tidies that entry's address, so Forward keeps working.
let replaying = false; // Back or Forward is showing the page of an entry that is already in the history
let lastInput = null; // the wheel input that wrote the entry on top; null when anything else did

function remember(page, input = null) {
  const state = { page };
  const address = page ? addressOf(page) : "/";
  if (replaying || (input !== null && input === lastInput)) history.replaceState(state, "", address);
  else history.pushState(state, "", address);
  lastInput = replaying ? null : input;
}

function mount(initial) {
  lastInput = null; // a new wheel numbers its inputs from the start again, so an input of the old one must not match
  const phone = !wide.matches;
  root.classList.remove("nb--phone", "nb--desktop", "is-closed", "is-turned");
  root.classList.add(phone ? "nb--phone" : "nb--desktop");
  if (!initial) root.classList.add("is-closed"); // shut from the start, so the book does not slide into place on load

  let book; let wheel; let cover; let tabs = null;
  let spinning = false; // the wheel is turning the pages, so it must not be re-aimed
  let spinInput = null; // the wheel input whose turn is being shown (see wheel.js)
  let opening = false; // the first-visit spin is running: the address stays "/" and it writes nothing to the history
  let stopOpening = null; // ends the opening silently
  let closing = false; // the pages are leafing back to the front, and the cover shuts when they get there
  const hooks = {
    follow: (pos, input) => {
      spinning = true;
      spinInput = input;
      book.follow(pos);
      spinning = false;
    },
    open: (input) => openCover({ fromWheel: true, input }),
    close: (input) => closeCover({ fromWheel: true, input, push: !opening }),
    isClosed: () => cover.closed || closing,
    current: () => book.current,
    around: (dir, input) => goAround(dir, input),
  };
  // The wheel and the address follow whatever page the book shows, however it was turned.
  book = createBook({
    root, data, sources, mode: phone ? "phone" : "desktop", onFill: enhance, onSettled: settled,
    canDrag: () => !cover.closed && !closing,
    onPastEnd: () => wheel.nudge(1),
    onView: (id) => {
      if (!spinning) wheel?.sync(id);
      if (opening || cover.closed || here() === addressOf(id)) return; // (a link or tab already wrote its entry in go(); the opening writes none)
      remember(id, spinning ? spinInput : null);
    },
  });
  wheel = createWheel({ root, data, order: book.order, phone, hooks });
  const tip = createWheelTip(root);
  cover = createCover({ root, book: book.book, phone, onTap: () => openCover(), onSwipeBack: () => wheel.nudge(-1) });
  tabs = createTabs({ root, book: book.book, data, addressOf }); // a phone gets slim tabs too

  // ---------- around: the back cover and the front one are the two faces of the shut notebook ----------
  const FLIP_MS = 190; // each half of turning the shut book over
  const last = () => book.order.at(-1);
  let flip = null; // the book is being turned over: { finish() }

  /** Turn the shut notebook over, changing what it shows while it is edge on. */
  function turnOver(change) {
    flip?.finish();
    if (reducedMotion()) { change(); return; }
    const half = (from, to, easing) => book.book.animate([{ scale: `${from} 1` }, { scale: `${to} 1` }], { duration: FLIP_MS, easing, fill: "forwards" });
    let animation = half(1, 0, "cubic-bezier(0.3, 0.2, 0.8, 0.8)");
    let changed = false;
    const swap = () => { if (!changed) { changed = true; change(); } };
    const done = () => { animation.cancel(); flip = null; };
    flip = { finish() { animation.onfinish = null; swap(); done(); } };
    animation.onfinish = () => {
      swap();
      const out = animation;
      animation = half(0, 1, "ease-out");
      out.cancel();
      animation.onfinish = done;
    };
  }

  /** From the back cover on to the shut front (dir 1), or from the shut front round to the back (dir -1). */
  function goAround(dir, input = null) {
    if (flip || opening || closing) return false;
    if (dir > 0) {
      if (cover.closed || book.current !== last() || !book.still) return false;
      remember(null, input);
      closing = true; // shut as far as anyone asking is concerned, while it turns over
      turnOver(() => { closing = false; book.show(book.order[0]); cover.close(); });
    } else {
      if (!cover.closed) return false;
      remember(last(), input);
      turnOver(() => { cover.open({ animate: false }); book.show(last()); });
    }
    return true;
  }

  function openCover({ fromWheel = false, input = null } = {}) {
    flip?.finish();
    const turnedBack = closing; // opened again before it had shut
    closing = false;
    if (!cover.closed && !turnedBack) return;
    if (cover.closed) {
      cover.open();
      if (fromWheel) book.hold(200); // the first pages follow the cover over, not through it
    }
    if (!fromWheel) wheel.sync(book.current);
    if (here() !== addressOf(book.current)) remember(book.current, fromWheel ? input : null);
  }
  function closeCover({ push = true, fromWheel = false, input = null } = {}) {
    flip?.finish();
    if (cover.closed || closing) return;
    if (!fromWheel && book.current === last() && book.still) { // lying on its back: turn it over, no leafing back
      closing = true;
      turnOver(() => { closing = false; book.show(book.order[0]); cover.close(); });
      wheel.sync("cover");
      if (push) remember(null);
      return;
    }
    // leaf back to the first page, then shut the cover over it
    const shut = () => { closing = false; cover.close({ animate: true }); };
    if (book.current === book.order[0] && book.still) shut();
    else {
      closing = true;
      book.turn(book.order[0], { silent: true, near: shut });
    }
    if (!fromWheel) wheel.sync("cover");
    if (push) remember(null, fromWheel ? input : null);
  }

  /** Something other than the visitor's hands (a link, Back, a new address) is navigating: the first-visit spin stops where it is. */
  function endOpening() {
    if (!opening) return;
    wheel.cancelGlide();
    stopOpening();
    opening = false;
  }

  /** Show a page (a link, the contents, back and forward): turn to it, opening the cover first if it is shut. */
  function go(id, anchor, { push = true } = {}) {
    endOpening(); // a link, Back or a new address takes over from the spin
    flip?.finish();
    closing = false;
    const page = book.normalize(id);
    if (push && here() !== addressOf(page)) remember(page);
    replaying = !push;
    try {
      if (cover.closed && page === last()) {
        turnOver(() => { cover.open({ animate: false }); book.show(page, anchor); }); // shut to shut: the book turns over
      } else if (cover.closed) {
        book.show(page, anchor);
        cover.open();
      } else {
        book.turn(page, { anchor });
      }
    } finally {
      replaying = false;
    }
    wheel.sync(page);
  }

  if (initial) {
    book.show(initial.page, initial.anchor);
    wheel.set(book.current);
    if (!initial.opening && here() !== addressOf(book.current)) history.replaceState({ page: book.current }, "", addressOf(book.current));
  } else {
    book.show(book.order[0]);
    cover.close();
    wheel.set("cover");
  }

  return {
    /** First visit: spin the book from its last page back to the cover (see opening.js). The address is "/" the whole time. */
    playOpening() {
      opening = true;
      stopOpening = playOpening({
        wheel, tip,
        finish() {
          opening = false;
          if (!cover.closed && here() !== addressOf(book.current)) history.replaceState({ page: book.current }, "", addressOf(book.current)); // the visitor took over on a page
        },
      });
    },
    showTip: () => tip.show(),
    go,
    home: (options) => {
      const midOpening = opening; // the address is already "/" and the spin wrote no entry: shutting the cover adds none either
      endOpening();
      closeCover(midOpening ? { ...options, push: false } : options);
    },
    nudge: (dir) => { if (!flip) wheel.nudge(dir); },
    get book() { return book.book; },
    focusPage() {
      const side = book.current === last() ? null : book.book.querySelector(".nb-page.r .nb-in"); // the back cover lies on the left
      (side ?? book.book.querySelector(".nb-page .nb-in"))?.focus({ preventScroll: true });
    },
    get isClosed() { return cover.closed || closing; },
    get tipWanted() { return opening || tip.wanted; },
    get page() { return cover.closed || closing || opening ? null : book.current; }, // mid-opening, a rebuild starts again from the cover
    destroy() { flip?.finish(); stopOpening?.(); tip.hide(); tabs?.destroy(); cover.destroy(); wheel.destroy(); book.destroy(); },
  };
}

// Scrolling anywhere off the notebook turns one page at a time (the wheel handles its own scrolling).
watchScroll(root, () => view.book, (dir) => view.nudge(dir));

// A first visit to plain "/" (not a page address, not ?intro=0) gets the opening; ?intro=1 plays it again.
const introParam = new URLSearchParams(location.search).get("intro");
const firstVisit = !targetFor(location) && introParam !== "0" && (introParam === "1" || !hasSeenOpening());
const spin = firstVisit && !reducedMotion();
let view = mount(spin ? { page: data[wide.matches ? "desktop" : "phone"].at(-2), anchor: null, opening: true } : targetFor(location));
if (firstVisit) {
  rememberOpening();
  liftCornerOnce(root);
  if (spin) view.playOpening();
  else view.showTip(); // reduced motion: no spin, just the tooltip on the cover
}

root.addEventListener("click", (e) => {
  const link = e.target.closest("[data-open], [data-home]");
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; // keep "open in a new tab" working
  e.preventDefault();
  if (link.hasAttribute("data-home")) view.home();
  else {
    view.go(link.dataset.open);
    view.focusPage(); // the clicked link is gone once the page is rewritten; keep keyboard users in the book
  }
});

window.addEventListener("popstate", () => {
  lastInput = null; // Back or Forward ends a wheel input: its next turn starts an entry of its own
  const target = targetFor(location);
  if (target) view.go(target.page, target.anchor, { push: false });
  else if (!view.isClosed) view.home({ push: false });
});

// moving between phone and desktop sizes rebuilds the book at the same page
wide.addEventListener("change", () => {
  const page = view.page;
  const tipWanted = view.tipWanted; // the spin was cut short, or the tip was up: the rebuilt cover still gets it
  view.destroy();
  view = mount(page ? { page, anchor: null } : null);
  if (tipWanted) view.showTip();
});
