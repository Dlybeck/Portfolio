// The book: puts the server-written pages onto one page (phone) or a two-page spread (desktop)
// and turns them.
//
// There is one leaf between each pair of neighbouring views, and each has a turn amount from 0 (not lifted) to 1 (landed).
// Everything that turns pages (the wheel, a drag, a corner, a tab, Back) only says where the book should be; one frame loop
// moves the leaves there. So a page never changes without a leaf turning over it, and when several are in the air they keep
// an even distance, a fan, and never pass through each other.

import { insideCover } from "./inside.js?v=2";
import { el, reducedMotion, tuckScale } from "./motion.js";
import { easeFrom, edgeOffset } from "./swing.js?v=4";

const TURN_MS = 720; // one page, turned by itself
const JUMP_MS = 850; // about how long a jump over many pages takes, however many there are
const LEAF_MIN_MS = 260; // no leaf in a fan turns faster than this
const LEAD_MS = 240; // about how long the pages take when a cover waits on them or leads them
const LEAD_LEAF_MIN_MS = 60;
const FOLLOW_MAX_MS = 420; // the slowest a leaf trails the wheel
const SPACING = 0.26; // how far ahead a leaf must be before the next one lifts (so at most four are in the air)
const SWIPE_MIN = 56; // px sideways: a quick stroke this long turns the page
const PAST_END_MIN = 16; // px sideways on the shut back cover: nothing to follow the hand, so it goes at once
const DRAG_START = 8; // px before a press becomes a drag
const DRAG_RATIO = 1.5; // and it must go this much further sideways than up or down
const COMMIT = 0.35; // a slow drag turns the page if it is let go past this much of the turn

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const ease = (u) => (1 - Math.cos(Math.PI * u)) / 2;
const uneased = (d) => Math.acos(1 - 2 * clamp01(d)) / Math.PI;
/** The time at which a rising easing reaches `d`: the easing, read backwards. */
const inverse = (curve) => (d) => {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (curve(mid) < d) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
};
const leadMs = (n) => Math.max(LEAD_LEAF_MIN_MS, LEAD_MS / (1 + SPACING * Math.max(0, n - 1)));

/**
 * @param {object} o
 * @param {HTMLElement} o.root      the #notebook element
 * @param {object} o.data           the table of contents (core/notebook.py client_data)
 * @param {Map<string, HTMLElement>} o.sources  page id -> its <article> as written by the server
 * @param {"phone"|"desktop"} o.mode
 * @param {(id: string) => void} o.onView  called when a page is showing
 * @param {(side: HTMLElement) => void} [o.onFill]  a page was written onto a side of the book
 * @param {(sides: HTMLElement[]) => void} [o.onSettled]  the book has stopped turning
 * @param {(e: PointerEvent) => boolean} [o.canDrag]  false while the pages may not be dragged (the cover is shut)
 * @param {() => void} [o.onPastEnd]  the shut back cover was pulled on, past the last view
 */
export function createBook({ root, data, sources, mode, onView, onFill, onSettled, canDrag = () => true, onPastEnd }) {
  const phone = mode === "phone";
  const order = phone ? data.phone : data.desktop;
  const total = order.length;
  // The last view is not a page: it is the notebook shut, showing its back cover. The leaf that leads to it is the back board
  // itself (BOARD), the front cover's mirror, and the pages are counted without it.
  const BOARD = total - 2;
  const pages = total - 1;
  // the back board is a cover: it takes the front cover's time and curve, not a page's
  const css = getComputedStyle(root);
  const coverMs = parseFloat(css.getPropertyValue("--nb-open-ms")) || 420;
  const coverEase = easeFrom(css.getPropertyValue("--nb-open-ease"));
  const coverUneased = inverse(coverEase);

  root.insertAdjacentHTML(
    "beforeend",
    `<div class="nb-book" role="main" aria-label="David Lybeck's notebook">
       <div class="nb-back"></div>
       ${phone
         ? `<div class="nb-page one"><div class="nb-in" role="region" tabindex="0"></div></div>`
         : `<div class="nb-page l"><div class="nb-in" role="region" tabindex="0"></div></div><div class="nb-page r"><div class="nb-in" role="region" tabindex="0"></div></div><div class="nb-gutter"></div>`}
       <div class="nb-band"></div>
       <span class="nb-pn lft"></span><span class="nb-pn rgt"></span>
       <button type="button" class="nb-ear prev" aria-label="Previous page"></button>
       <button type="button" class="nb-ear next" aria-label="Next page"></button>
       <span class="nb-hint-flip" aria-hidden="true">flip</span>
     </div>
     <p class="sr-only" role="status" aria-live="polite" id="nb-status"></p>`,
  );
  const book = root.querySelector(".nb-book");
  const status = root.querySelector("#nb-status");
  const inL = book.querySelector(".nb-page .nb-in");
  const inR = phone ? null : book.querySelector(".nb-page.r .nb-in");
  const pnL = book.querySelector(".nb-pn.lft");
  const pnR = book.querySelector(".nb-pn.rgt");
  const prev = book.querySelector(".prev");
  const next = book.querySelector(".next");
  const hint = book.querySelector(".nb-hint-flip");

  let current = null; // the page the visitor is on, or is heading to
  const turned = new Array(total - 1).fill(0); // one entry per leaf, 0 to 1; never larger than the one before it
  const leaves = new Map(); // leaf number -> its element, while it is in the air
  const stash = new Map(); // "side:page" -> a page taken off the book mid-turn, so turning back finds it as it was
  let goal = 0; // where the book should be, in pages (a fraction while the wheel is between two)
  let timed = true; // a turn of its own (eased), or trailing the wheel
  let leafMs = TURN_MS;
  let raf = 0;
  let lastFrame = 0;
  let holdUntil = 0;
  let pendingAnchor = null;
  let whenRest = null;
  let whenNear = null; // called once every page in the air is nearly down on the right
  let brief = false; // a turn a cover waits on: it keeps to its time even when frames are slow
  const isBack = (id) => data.pages[id].layout === "back";

  /** The back cover's face: the board's stitching and elastic, mirrored from the front, with its stickers on it. */
  function backBoard(page) {
    const board = el("div", "backboard");
    const trim = (cls) => el("i", cls, { "aria-hidden": "true" });
    board.append(trim("back-stitch"), trim("back-band"), ...page.childNodes);
    page.append(board);
    return page;
  }

  // ---------- which page is on which side ----------
  /** The list pages are not spreads on desktop: a list folds into its first story. */
  const normalize = (id) => (phone || order.includes(id) ? id : (data.lists[id] || [data.desktop[0]])[0]);

  function wrap(nodes, { cur } = {}) {
    const page = el("div", "page");
    for (const node of nodes) {
      const copy = node.cloneNode(true);
      for (const keep of [copy, ...copy.querySelectorAll("[id]")]) {
        if (keep.id) {
          keep.dataset.id = keep.id;
          keep.removeAttribute("id");
        }
      }
      page.append(copy);
    }
    if (cur) page.querySelector(`[data-page-link="${cur}"]`)?.classList.add("cur");
    return page;
  }
  const sectionsOf = (id) => [...sources.get(id).children];

  /** The element(s) a page is made of: one on a phone, a left and a right on desktop. */
  function compose(id) {
    if (phone) return [isBack(id) ? backBoard(wrap(sectionsOf(id))) : wrap(sectionsOf(id))];
    const info = data.pages[id];
    // like a real notebook: the first page sits alone on the right of the inside front cover (bare, ready for stickers),
    // and after the last spread the book is shut on its back cover, which lies where the left page did
    if (info.layout === "front") return [insideCover("front"), wrap(sectionsOf(id))];
    if (info.layout === "back") return [backBoard(wrap(sectionsOf(id))), el("div", "page")];
    if (info.layout === "split") {
      const parts = sectionsOf(id);
      const at = info.split ?? 1;
      return [wrap(parts.slice(0, at)), wrap(parts.slice(at))];
    }
    // "list": the section's list of stories on the left, this story on the right
    return [wrap(sectionsOf(info.section), { cur: id }), wrap(sectionsOf(id))];
  }

  const numberOf = (id) => order.indexOf(normalize(id)) + 1;
  const sectionTab = (id) => data.sections.find((s) => s.id === data.pages[id].section).tab;

  /** The "p.N" beside each entry of a contents or list page: its width reflows the entry, so a face must have them before it turns. */
  function numberSlots(scope) {
    for (const slot of scope.querySelectorAll("[data-pg-for]")) slot.textContent = isBack(slot.dataset.pgFor) ? "back cover" : `p.${numberOf(slot.dataset.pgFor)}`;
  }

  const flying = () => leaves.size > 0 || raf !== 0;

  /** Put a view's page on one side of the book. */
  function fill(side, id) {
    const target = side === "L" ? inL : inR;
    stopWatching(target);
    const old = target.firstElementChild;
    if (old && shown[side]) stash.set(`${side}:${shown[side]}`, { page: old, seen: scrollOf(target) });
    const kept = stash.get(`${side}:${id}`);
    stash.delete(`${side}:${id}`);
    const parts = kept ? null : compose(id);
    const page = kept ? kept.page : parts[side === "L" ? 0 : 1];
    target.replaceChildren(page);
    target.scrollTop = 0;
    numberSlots(target);
    if (kept) restoreScroll(target, kept.seen);
    else onFill?.(target);
    sideChrome(side, id);
    settleSoon();
  }

  // Heavy things (3D models) wait until the book has been still for a moment.
  let settleTimer = 0;
  function settleSoon() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { if (!flying()) onSettled?.([inL, inR]); }, 320);
  }

  /** A copy of a page for a turning leaf: pictures and text only, no live 3D models. */
  function lookalike(page) {
    const copy = page.cloneNode(true);
    for (const live of copy.querySelectorAll("model-viewer")) live.replaceWith(el("div", "model-ph"));
    return copy;
  }

  /**
   * What belongs to one side of the book: the left side's folio and whether it is the inside front cover, the right side's page
   * number. They follow the page that is actually on that side, so while a leaf is in the
   * air they change when that side's page does (the leaf's start side at once, its landing side when it lands), never early.
   * (A folio or a corner fold that shows up over a bare inside cover before the page has landed was this.)
   */
  const shown = { L: null, R: null }; // the page whose chrome each side is showing right now
  function sideChrome(side, id) {
    shown[side] = id;
    if (phone) {
      // one page: its number and which corners it has
      const i = order.indexOf(id);
      pnR.textContent = `p.${i + 1} of ${pages}`;
      return;
    }
    const layout = data.pages[id].layout;
    if (side === "L") {
      root.classList.toggle("is-first-spread", layout === "front");
      pnL.textContent = sectionTab(id);
    } else {
      pnR.textContent = `p.${order.indexOf(id) + 1}`;
    }
  }

  /** The book-wide state of a view. What belongs to one side follows the page on that side (see sideChrome). */
  function chrome(id) {
    const i = order.indexOf(id);
    root.dataset.page = id;
    root.dispatchEvent(new CustomEvent("nb:view", { detail: id }));
    const title = data.pages[id].title;
    const layout = data.pages[id].layout;
    const shutBack = layout === "back";
    inL.setAttribute("aria-label", shutBack ? `${title}, back cover` : phone ? title : layout === "front" ? "Inside front cover" : `${title}, left page`);
    inR?.setAttribute("aria-label", `${title}, right page`);
    prev.setAttribute("aria-label", shutBack ? "Open at the last page" : "Previous page");
    root.classList.toggle("is-turned", i > 0);
    prev.disabled = i <= 0;
    next.disabled = i >= total - 1;
  }

  /**
   * What belongs to a page itself, for the face of a turning leaf: its folio and its corner fold(s). The live ones are on the book;
   * the leaf carries copies so they turn with the page and nothing pops in once it lands. Mirrors sideChrome().
   * side is "L" or "R" on desktop; on a phone there is one page ("L") with its folio on the right.
   */
  function pageChrome(side, id) {
    const i = order.indexOf(id);
    const layout = data.pages[id].layout;
    const bits = [];
    if (layout === "back") return bits; // a cover has no folio and no corner fold
    const folio = (cls, text) => {
      const n = el("span", `face-pn ${cls}`, { "aria-hidden": "true" });
      n.textContent = text;
      bits.push(n);
    };
    const ear = (cls) => bits.push(el("i", `face-ear ${cls}`, { "aria-hidden": "true" }));
    if (phone) {
      folio("rgt", `p.${i + 1} of ${pages}`);
      if (i > 0) ear("prev");
      if (i < total - 1) ear("next");
    } else if (side === "L" && layout !== "front") {
      folio("lft", sectionTab(id));
      ear("prev");
    } else if (side === "R") {
      folio("rgt", `p.${i + 1}`);
      if (i < total - 1) ear("next");
    }
    return bits;
  }

  /** How far a page is scrolled, and its swipe rows, so the leaf shows the same part of it. */
  const scrollOf = (scroller) => ({ top: scroller.scrollTop, rows: [...scroller.querySelectorAll("[data-slides]")].map((r) => r.scrollLeft) });
  function restoreScroll(wrapper, seen) {
    wrapper.scrollTo({ top: seen.top, behavior: "instant" });
    wrapper.querySelectorAll("[data-slides]").forEach((r, n) => r.scrollTo({ left: seen.rows[n] || 0, behavior: "instant" }));
  }

  // Fonts and pictures arriving can move the part of the page we scrolled to. For a moment after
  // arriving we keep it in place, unless the visitor has scrolled on their own.
  const watching = new Map();
  function stopWatching(scroller) {
    watching.get(scroller)?.stop();
    watching.delete(scroller);
  }
  function scrollToAnchor(anchor) {
    if (!anchor) return;
    for (const scroller of [inL, inR]) {
      const target = scroller?.querySelector(`[data-id="${anchor}"]`);
      if (!target) continue;
      stopWatching(scroller);
      const place = () => {
        const box = scroller.getBoundingClientRect();
        scroller.scrollTo({ top: scroller.scrollTop + target.getBoundingClientRect().top - box.top - 14, behavior: "instant" });
      };
      place();
      // anything the visitor does with the page ends the watch; the browser's own scroll adjustments do not
      const done = () => stopWatching(scroller);
      const gestures = ["wheel", "touchstart", "pointerdown", "keydown"];
      for (const type of gestures) scroller.addEventListener(type, done, { once: true, passive: true });
      const observer = new ResizeObserver(place);
      observer.observe(scroller.firstElementChild);
      const timer = setTimeout(done, 2500);
      watching.set(scroller, { stop() { observer.disconnect(); clearTimeout(timer); for (const type of gestures) scroller.removeEventListener(type, done); } });
    }
  }

  function announce(id) {
    status.textContent = isBack(id) ? `${data.pages[id].title}, the back cover` : `${data.pages[id].title}, page ${order.indexOf(id) + 1} of ${pages}`;
  }

  // ---------- the leaves ----------
  /** A face of a leaf is a whole page: its content, scrolled where the real page is, and its own folio and corner fold. */
  function dress(faceEl, side, id, placed) {
    const wrapper = el("div", "nb-in");
    const live = side === "L" ? inL : inR;
    const kept = stash.get(`${side}:${id}`);
    let page;
    let seen = null;
    if (shown[side] === id) {
      page = lookalike(live.firstElementChild);
      seen = scrollOf(live);
    } else if (kept) {
      page = lookalike(kept.page);
      seen = kept.seen;
    } else {
      page = compose(id)[side === "L" ? 0 : 1];
    }
    numberSlots(page);
    wrapper.append(page);
    if (shown[side] !== id && !kept) onFill?.(wrapper); // a page not yet on the book gets its swipe rows and predictor now, not when it lands
    faceEl.append(wrapper, ...pageChrome(side, id));
    if (seen) placed.push(() => restoreScroll(wrapper, seen));
  }

  /** Leaf k lies between page k and page k + 1. */
  function makeLeaf(k) {
    const leaf = el("div", "nb-leaf is-flying is-riffle");
    const front = el("div", "face front");
    const back = el("div", "face back");
    leaf.append(front, back);
    const placed = [];
    if (k === BOARD) {
      // The back board swinging over on the spine, the front cover's mirror: the last page on its inside, the back cover
      // outside. A phone's board is the same one, seen through a narrower window: the book slides along as it turns (boardAt).
      leaf.classList.add("is-board");
      leaf.style.transformOrigin = "left center"; // the spine
      const inside = el("div", phone ? "board-page" : "board-page r-face");
      front.classList.add("board-in");
      front.append(inside);
      dress(inside, phone ? "L" : "R", order[k], placed);
      dress(back, "L", order[k + 1], placed);
    } else if (phone) {
      Object.assign(leaf.style, { left: 0, right: 0, transformOrigin: "left center" });
      dress(front, "L", order[k], placed);
    } else {
      Object.assign(leaf.style, { left: "50%", right: 0, transformOrigin: "left center" });
      front.classList.add("r-face");
      dress(front, "R", order[k], placed);
      dress(back, "L", order[k + 1], placed);
    }
    book.append(leaf);
    for (const place of placed) place();
    leaves.set(k, leaf);
    return leaf;
  }

  /** Draw the book as `turned` says: the leaves in the air, and under them the pages they have left or are about to cover. */
  function render() {
    let landed = 0;
    while (landed < turned.length && turned[landed] >= 1) landed += 1;
    let lifted = landed;
    while (lifted < turned.length && turned[lifted] > 0) lifted += 1;
    // leaves first: a new one copies the page it lifts off before that side is rewritten
    for (let k = landed; k < lifted; k++) {
      const leaf = leaves.get(k) ?? makeLeaf(k);
      const angle = -180 * turned[k];
      leaf.style.transform = phone && k !== BOARD ? `rotateY(${angle}deg) scaleX(${tuckScale(angle)})` : `rotateY(${angle}deg)`;
      leaf.style.zIndex = turned[k] < 0.5 ? 40 - k : 20 + k; // the top of the right-hand stack, then of the left-hand one
    }
    if (phone) {
      // the back board lands over the last page, so that page stays underneath until it has
      const under = lifted > BOARD && landed <= BOARD ? BOARD : lifted;
      if (shown.L !== order[under]) fill("L", order[under]);
    } else {
      if (shown.L !== order[landed]) fill("L", order[landed]);
      if (shown.R !== order[lifted]) fill("R", order[lifted]);
    }
    for (const [k, leaf] of leaves) {
      if (k >= landed && k < lifted) continue;
      leaf.remove();
      leaves.delete(k);
    }
    boardAt(turned[BOARD]);
  }

  /**
   * What goes with the back board as it swings: the book sliding to where the shut cover lies (on a phone that is its
   * whole width, taking the spine from the left of the screen to the right), the board's clip, the pile of turned pages a
   * phone slides into view, and the tabs riding on the board's free edge. Lying flat, either way, the stylesheet holds all of it (.is-back).
   */
  let boardShown = 0;
  function boardAt(p) {
    if (p === boardShown) return;
    boardShown = p;
    const swinging = p > 0 && p < 1;
    root.classList.toggle("is-backing", swinging);
    root.classList.toggle("is-back", p >= 1);
    root.style.setProperty("--nb-board-p", p);
    book.style.transform = swinging ? `translateX(${((phone ? 1 : 0.25) * book.offsetWidth * p).toFixed(2)}px)` : "";
    const rim = parseFloat(getComputedStyle(root).getPropertyValue("--nb-rim")) || 12;
    const half = (phone ? book.offsetWidth : book.offsetWidth / 2) + rim; // the board's width, spine to free edge
    // the board's free edge from the spine (to its right, then to its left), brought in by the rim to where the tabs sit
    const eye = phone ? book.offsetWidth / 2 : 0; // the perspective looks from the book's middle: the spine of a spread
    const edge = edgeOffset(half, p, parseFloat(getComputedStyle(book).perspective) || 2400, eye) * (1 - rim / half);
    root.dispatchEvent(new CustomEvent("nb:board", { detail: swinging ? { edge, over: p >= 0.5 } : null }));
  }

  const wanted = (k) => clamp01(goal - k);
  const unfinished = () => turned.reduce((n, t, k) => n + (Math.abs(wanted(k) - t) > 1e-4 ? 1 : 0), 0);
  const jumpMs = (n, slowest) => Math.max(LEAF_MIN_MS, Math.min(slowest, JUMP_MS / (1 + SPACING * Math.max(0, n - 1))));

  /** Move every leaf towards where it should be by `dt` ms. */
  function advance(dt) {
    const ms = timed ? leafMs : jumpMs(unfinished(), FOLLOW_MAX_MS);
    // an eased turn is stepped in time (and drawn eased); trailing the wheel is stepped in the turn itself
    // (the back board's curve is read the way it is going, so it leaves at speed and settles, whichever way it swings)
    const toStep = (back) => (k, d) => (!timed ? d : k !== BOARD ? uneased(d) : back ? 1 - coverUneased(1 - d) : coverUneased(d));
    const fromStep = (back) => (k, u) => (!timed ? u : k !== BOARD ? ease(u) : back ? 1 - coverEase(1 - u) : coverEase(u));
    const [onStep, offStep, backStep, undoStep] = [toStep(false), fromStep(false), toStep(true), fromStep(true)];
    const by = (k) => dt / (timed && k === BOARD ? coverMs : ms);
    // forwards, lowest first: a leaf may only go as far as the one before it allows
    for (let k = 0; k < turned.length; k++) {
      const to = wanted(k);
      if (to <= turned[k]) continue;
      const ahead = k === 0 || turned[k - 1] >= 1 ? 1 : Math.max(0, onStep(k - 1, turned[k - 1]) - SPACING);
      const u = Math.min(onStep(k, turned[k]) + by(k), onStep(k, to), Math.max(onStep(k, turned[k]), ahead));
      turned[k] = u >= onStep(k, to) - 1e-4 ? to : offStep(k, u);
    }
    // backwards, highest first
    for (let k = turned.length - 1; k >= 0; k--) {
      const to = wanted(k);
      if (to >= turned[k]) continue;
      const behind = k === turned.length - 1 || turned[k + 1] <= 0 ? 0 : Math.min(1, backStep(k + 1, turned[k + 1]) + SPACING);
      const u = Math.max(backStep(k, turned[k]) - by(k), backStep(k, to), Math.min(backStep(k, turned[k]), behind));
      turned[k] = u <= backStep(k, to) + 1e-4 ? to : undoStep(k, u);
    }
    // close enough to count as finished (see unfinished) is finished: a leaf left a hair off would never be cleared away
    for (let k = 0; k < turned.length; k++) if (Math.abs(wanted(k) - turned[k]) <= 1e-4) turned[k] = wanted(k);
  }

  function frame(now) {
    const dt = Math.max(0, Math.min(brief ? 100 : 34, now - lastFrame)); // a slow frame slows a page turn a little instead of skipping part of it
    lastFrame = now;
    if (now >= holdUntil) advance(dt);
    render();
    if (whenNear && turned.every((t) => t < 0.5)) { const near = whenNear; whenNear = null; near(); }
    if (unfinished()) { raf = requestAnimationFrame(frame); return; }
    raf = 0;
    rest();
  }
  function run() {
    if (raf) return;
    lastFrame = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function halt() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  /** The book is where it was asked to be. */
  function rest() {
    if (leaves.size) return; // held between two pages by the wheel
    stash.clear();
    scrollToAnchor(pendingAnchor);
    pendingAnchor = null;
    settleSoon();
    const then = whenRest ?? whenNear;
    whenRest = whenNear = null;
    then?.();
  }

  /** Everything where `goal` says, with no turning. */
  function snap() {
    halt();
    for (let k = 0; k < turned.length; k++) turned[k] = wanted(k);
    render();
    rest();
  }

  function arrive(id, silent) {
    current = id;
    hint.style.opacity = 0;
    if (!silent) onView(id);
    announce(id);
    chrome(id);
  }

  // ---------- turning ----------
  /** Turn to a page, leafing through every page on the way. */
  function turn(to, { duration, anchor, silent = false, then = null, near = null } = {}) {
    const id = normalize(to);
    const first = current === null;
    whenRest = then;
    whenNear = near;
    pendingAnchor = anchor ?? null;
    if (id === current && goal === order.indexOf(id)) {
      if (!flying()) {
        if (!anchor) for (const scroller of [inL, inR]) scroller?.scrollTo({ top: 0, behavior: "instant" });
        rest();
      }
      return;
    }
    goal = order.indexOf(id);
    timed = true;
    holdUntil = 0;
    if (id !== current) arrive(id, silent);
    if (first || reducedMotion() || duration === 0) {
      stash.clear();
      shown.L = shown.R = null;
      for (const scroller of [inL, inR]) scroller?.replaceChildren();
      snap();
      return;
    }
    const n = unfinished();
    // to or from the back cover, or back to shut the front one: the pages are brief, so the cover is not kept waiting
    const covering = near || (n > 1 && turned.length > BOARD && (turned[BOARD] > 0 || wanted(BOARD) > 0));
    brief = Boolean(covering);
    leafMs = covering ? leadMs(n) : n > 1 ? jumpMs(n, TURN_MS) : TURN_MS;
    advance(16); // the first leaf lifts at once, not a frame later
    render();
    run();
  }

  /** The wheel is at `pos` (in pages, between two of them while it moves): the pages go with it. */
  function follow(pos) {
    goal = Math.max(0, Math.min(total - 1, pos));
    timed = false;
    brief = false;
    whenRest = whenNear = null;
    pendingAnchor = null;
    const id = order[Math.round(goal)];
    if (id !== current) arrive(id, false);
    if (reducedMotion()) { goal = Math.round(goal); snap(); return; }
    run();
  }

  const step = (d) => {
    const target = order[order.indexOf(current) + d];
    if (target) turn(target);
  };
  prev.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));

  // ---------- dragging a page ----------
  // Press on a page and pull it sideways: the leaf follows the hand. Let go past COMMIT, or flick, and it goes over;
  // otherwise it falls back.
  let press = null;
  // a drag that starts on a swipe row, a model, a video or a field belongs to that thing, not the book
  const OWN_GESTURE = "[data-slides], model-viewer, video, select, input, button.slides-prev, button.slides-next, .nb-tab, .nb-leaf.cover";

  function lift(e, dx) {
    const dir = dx < 0 ? 1 : -1;
    const from = order.indexOf(current);
    if (!order[from + dir]) {
      if (dir < 0 || !isBack(current) || flying()) return; // only the shut back cover can be pulled on past the end
      press.dir = dir;
      press.pastEnd = true;
      return;
    }
    press.dir = dir;
    press.travel = book.offsetWidth * (phone ? 0.8 : 0.45);
    // a book still turning is left to finish; letting go then turns one more page
    press.leaf = flying() || reducedMotion() ? null : dir > 0 ? from : from - 1;
    if (press.leaf !== null) {
      whenRest = whenNear = null;
      pendingAnchor = null;
    }
    try { book.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    book.classList.add("is-grabbing");
    getSelection()?.removeAllRanges();
  }

  function pull(dx) {
    if (press.pastEnd) {
      if (!press.gone && -dx >= PAST_END_MIN) { press.gone = true; onPastEnd?.(); }
      return;
    }
    if (press.leaf === null) return;
    const amount = clamp01((-dx * press.dir) / press.travel);
    goal = press.dir > 0 ? press.leaf + amount : press.leaf + 1 - amount;
    timed = false;
    turned[press.leaf] = wanted(press.leaf);
    render();
  }

  function letGo(e, cancelled) {
    const was = press;
    press = null;
    book.classList.remove("is-grabbing");
    if (!was?.dir) return;
    if (was.pastEnd) return; // it went when it became a swipe (see pull)
    const dx = e.clientX - was.x;
    const along = -dx * was.dir;
    const quick = e.timeStamp - was.at < 900;
    const backing = -(e.clientX - was.lastX) * was.dir < -2; // the hand was on its way back
    const go = !cancelled && !backing && (along / was.travel >= COMMIT || (quick && along >= SWIPE_MIN));
    if (was.leaf === null) { if (go) step(was.dir); return; }
    const to = order[was.dir > 0 ? was.leaf + (go ? 1 : 0) : was.leaf + (go ? 0 : 1)];
    goal = order.indexOf(to);
    timed = true;
    leafMs = TURN_MS;
    brief = false;
    if (to !== current) arrive(to, false);
    run();
  }

  // the click that follows a drag is not a click on whatever the drag began on
  let dragged = false;
  book.addEventListener("click", (e) => {
    if (!dragged) return;
    dragged = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  // Only a single finger can drag: a second finger (a pinch or a two-finger drag) is a non-primary pointer and cancels it.
  book.addEventListener("pointerdown", (e) => {
    dragged = false;
    if (!e.isPrimary) { if (press) letGo(e, true); return; }
    if (e.button || !canDrag(e) || e.target.closest(OWN_GESTURE)) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, at: e.timeStamp, mouse: e.pointerType === "mouse", dir: 0, leaf: null, scroll: false };
  });
  const moved = (e) => {
    if (!press || press.scroll || e.pointerId !== press.id) return;
    if (e.type === "pointermove" && e.pointerType === "mouse" && !(e.buttons & 1)) { letGo(e, true); return; } // released somewhere we never heard about
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    if (!press.dir) {
      if (Math.hypot(dx, dy) < DRAG_START) return;
      if (Math.abs(dx) < Math.abs(dy) * DRAG_RATIO) { press.scroll = true; return; } // a scroll, or a slanted stroke (kept, so it highlights nothing)
      lift(e, dx);
      if (!press.dir) return;
      dragged = true;
    }
    pull(dx);
    if (Math.abs(e.clientX - press.lastX) > 3) press.lastX = e.clientX;
  };
  // The browser takes a gesture that starts moving up or down (it scrolls the page and cancels ours).
  const up = (e) => { if (press && e.pointerId === press.id) { moved(e); if (press) letGo(e, false); } };
  const cancel = (e) => { if (press && e.pointerId === press.id) letGo(e, true); };
  addEventListener("pointermove", moved);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", cancel);
  // A drag must never highlight words or pick up a link or a picture. (A double or triple click still selects.)
  book.addEventListener("dragstart", (e) => e.preventDefault());
  let presses = 0;
  book.addEventListener("mousedown", (e) => { presses = e.detail; });
  book.addEventListener("selectstart", (e) => { if (press?.mouse && presses < 2) e.preventDefault(); });

  return {
    mode,
    order,
    book,
    turn,
    follow,
    normalize,
    /** Show a page at once, with no turn. */
    show(id, anchor) { turn(id, { duration: 0, anchor, silent: true }); },
    /** Let nothing lift for a moment (the cover is still swinging over the pages). */
    hold(ms) { holdUntil = performance.now() + ms; },
    get current() { return current; },
    /** True when every page is lying flat on the current one. */
    get still() { return !flying(); },
    destroy() {
      halt();
      removeEventListener("pointermove", moved);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      clearTimeout(settleTimer);
      book.remove();
      status.remove();
    },
  };
}
