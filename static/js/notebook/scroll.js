// Scrolling anywhere off the notebook turns pages: one for each notch or flick. (Over the wheel, the wheel spins freely as it
// always has; over the notebook, the page under the pointer scrolls.)

const PAUSE_MS = 180; // quiet this long, and the next scroll is a new one
const TAIL_MS = 400; // a coasting trackpad is never quiet for longer than this
const AGAIN_MS = 250; // the soonest a second flick can follow while the first is still coasting
const LEAST = 4; // px: less than this never starts a turn

/**
 * @param {HTMLElement} root  the #notebook element
 * @param {() => HTMLElement} bookOf  the .nb-book element now on screen
 * @param {(dir: 1|-1) => void} turn
 */
export function watchScroll(root, bookOf, turn) {
  let at = -Infinity; // the last wheel event
  let turnedAt = -Infinity;
  let way = 0;
  let peak = 0;
  let low = 0; // the smallest step since the peak: a trackpad's tail only shrinks, so a jump up from here is a new flick

  addEventListener("wheel", (e) => {
    if (e.ctrlKey) return; // zoom
    const book = bookOf();
    const target = e.target instanceof Node ? e.target : null;
    if (target?.parentElement?.closest(".wheel") || target?.closest?.(".wheel")) return;
    if (target && target !== book && book.contains(target)) return;
    e.preventDefault(); // nothing else scrolls out here, and a sideways flick must not leave the site
    let d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    d *= e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    if (!d) return;
    const now = e.timeStamp; // when the hand moved, however busy the page has been since
    const size = Math.abs(d);
    const dir = Math.sign(d);
    const gap = now - at;
    // per frame: a busy page hands over several steps of a tail as one bigger one, and that is not a push
    const rate = size * 16.7 / Math.min(Math.max(gap, 16.7), PAUSE_MS);
    const tail = low < peak * 0.5 && gap < TAIL_MS && rate <= low * 1.5; // still coasting, only heard from late
    const fresh = (gap > PAUSE_MS && !tail) || (dir !== way && size >= LEAST)
      || (now - turnedAt > AGAIN_MS && low < peak * 0.5 && rate > Math.max(24, low * 3));
    at = now;
    if (!fresh) {
      if (rate > peak) { peak = rate; low = rate; } else low = Math.min(low, rate);
      return;
    }
    if (size < LEAST) { at = -Infinity; return; }
    way = dir;
    peak = low = size;
    turnedAt = now;
    turn(dir);
  }, { passive: false });
}
