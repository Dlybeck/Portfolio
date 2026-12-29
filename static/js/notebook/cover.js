// The cover: a leaf that lies over page 1 until the notebook is opened, and swings back over it
// when you spin the wheel past page 1.

import { el, reducedMotion, tuck } from "./motion.js";
import { createSwing, easeFrom } from "./swing.js?v=3";
import { stickersHtml, wireStickers } from "./stickers/index.js?v=3";

// One timing for the whole opening: the cover swinging on its spine and the book sliding to its open spot.
// It is defined once, in notebook.css, as --nb-open-ms and --nb-open-ease; the cover reads the same values.
// On desktop one frame loop (swing.js) drives the cover, the book's slide and the brown back board together.
const FADE_MS = 260; // with reduced motion the cover fades instead of swinging
// A phone's spine is the screen's edge, so past upright the cover cannot be seen. It swings only this far, and the whole
// swing is on screen: a cover coming back shows at once, and one opening does not vanish half way through its time.
const PHONE_OPEN_DEG = -96;
const SWIPE_OPEN = 12; // px: a press on the cover that moves left this far is a swipe (a tap opens it too)
const SWIPE_BACK = 40; // px to the right: round to the back cover

/**
 * @param {object} o
 * @param {HTMLElement} o.root
 * @param {HTMLElement} o.book  the .nb-book element
 * @param {boolean} o.phone
 * @param {() => void} o.onTap   the visitor tapped, clicked or swiped the cover
 * @param {() => void} o.onSwipeBack  the visitor pulled the shut cover the other way, round to the back
 */
export function createCover({ root, book, phone, onTap, onSwipeBack }) {
  let leaf = null;
  let timer = 0;
  let moving = 0;
  let closed = false;
  const css = getComputedStyle(root);
  const OPEN_MS = parseFloat(css.getPropertyValue("--nb-open-ms")) || 420;
  const SWING = css.getPropertyValue("--nb-open-ease").trim() || "cubic-bezier(0.3, 0.2, 0.35, 1)";
  const swing = phone ? null : createSwing({ book, back: book.querySelector(".nb-back"), ease: easeFrom(SWING), ms: OPEN_MS });
  // While the cover is shut, what lies under it must not be reachable by keyboard or screen reader.
  const covered = () => book.querySelectorAll(":scope > .nb-page, :scope > .nb-ear");
  const setCovered = (on) => covered().forEach((n) => { n.inert = on; });

  /** The cover's inside: the board's kraft with the left page set into it, exactly where the real page lands (see .cover-page). */
  function backFace() {
    const left = book.querySelector(".nb-page.l .nb-in");
    const inside = el("div", "nb-in");
    inside.append(...[...left.childNodes].map((n) => n.cloneNode(true)));
    const page = el("div", "cover-page");
    page.inert = true; // only a picture of the page: nothing on it can be reached while it is a copy
    page.append(inside);
    return page;
  }

  function build({ swingShut }) {
    leaf = el("div", "nb-leaf cover");
    const front = el("div", "face front cover-front");
    front.innerHTML = `<i class="cover-stitch"></i>${stickersHtml("front")}<span class="cover-label">David Lybeck</span><i class="cover-band"></i><button type="button" class="cover-open">open</button>`;
    const back = el("div", "face back");
    // on desktop the cover's inside is the left page, so it lands on the left as the book opens
    if (!phone) back.append(backFace());
    leaf.append(front, back);
    book.append(leaf);
    wireStickers(front);

    // A swipe to the left opens the cover as soon as it is one, without waiting for the hand to lift; one that starts on a
    // sticker belongs to the sticker.
    let start = null;
    let onSticker = false;
    let swiped = false; // the click that follows a swipe is not a tap
    const swipe = (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      if (Math.abs(dx) < Math.abs(e.clientY - start.y)) return;
      if (dx > -SWIPE_OPEN && dx < SWIPE_BACK) return;
      start = null;
      swiped = true;
      if (dx < 0) onTap(); else onSwipeBack?.();
    };
    leaf.addEventListener("pointerdown", (e) => { swiped = false; onSticker = Boolean(e.target.closest(".wd")); start = onSticker ? null : { x: e.clientX, y: e.clientY }; }, true);
    leaf.addEventListener("pointermove", swipe, true);
    leaf.addEventListener("pointerup", (e) => { swipe(e); start = null; }, true);
    leaf.addEventListener("pointercancel", () => { start = null; }, true);
    leaf.addEventListener("pointerdown", (e) => e.stopPropagation());
    leaf.addEventListener("pointerup", (e) => e.stopPropagation());
    leaf.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!onSticker && !swiped) onTap(); // a press that began on a sticker and ended elsewhere is not a tap on the cover
    });

    if (!swingShut) return;
    if (reducedMotion()) {
      // a simple cross-fade: the cover appears over the book in place, with no swing and no slide
      leaf.style.opacity = "0";
      void leaf.offsetWidth;
      leaf.style.transition = `opacity ${FADE_MS}ms ease`;
      leaf.style.opacity = "1";
      return;
    }
    // closing is the opening played backwards: the leaf starts lying open on the left and swings shut on its spine
    inMotion(OPEN_MS);
    if (phone) tuck(leaf, PHONE_OPEN_DEG, 0, OPEN_MS, SWING).onfinish = (e) => e.target.cancel();
    else swing.run(leaf, 1, 0);
  }

  /** The book is mid-move: the real left page waits until it settles while the tabs slide with the book. */
  function inMotion(ms) {
    root.classList.add("is-opening");
    clearTimeout(moving);
    moving = setTimeout(() => root.classList.remove("is-opening"), ms + 30);
  }

  return {
    get closed() { return closed; },
    /** Lay the cover over the book (when it first loads, or when the wheel goes back past page 1). */
    close({ animate = false } = {}) {
      clearTimeout(timer);
      book.querySelectorAll(":scope > .cover").forEach((n) => n.remove());
      closed = true;
      root.classList.add("is-closed");
      setCovered(true);
      build({ swingShut: animate });
    },
    /** Swing the cover open to the left (or, with `animate: false`, just take it away). */
    open({ animate = true } = {}) {
      closed = false;
      clearTimeout(timer);
      root.classList.remove("is-closed");
      setCovered(false);
      const gone = leaf;
      leaf = null;
      if (!gone) return;
      if (!animate) { swing?.cancel(); root.classList.remove("is-opening"); gone.remove(); return; }
      if (!phone) gone.querySelector(".back").replaceChildren(backFace()); // the page now showing, not the one it was built over
      if (reducedMotion()) {
        gone.style.transition = `opacity ${FADE_MS}ms ease`;
        gone.style.opacity = "0";
        timer = setTimeout(() => gone.remove(), FADE_MS + 30);
        return;
      }
      inMotion(OPEN_MS);
      if (phone) {
        tuck(gone, 0, PHONE_OPEN_DEG, OPEN_MS, SWING);
        timer = setTimeout(() => gone.remove(), OPEN_MS + 30);
      } else swing.run(gone, 0, 1, () => gone.remove());
    },
    destroy() {
      clearTimeout(timer);
      clearTimeout(moving);
      swing?.cancel();
      root.classList.remove("is-opening");
      setCovered(false);
      book.querySelectorAll(":scope > .cover").forEach((n) => n.remove());
    },
  };
}
