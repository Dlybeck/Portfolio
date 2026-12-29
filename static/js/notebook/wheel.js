// The wheel: one notch per page, plus one before page 1 for the cover.
// Drag, flick or scroll it. It coasts, eases to a stop and settles on a notch, and every page it
// passes turns on the way, so a fast spin riffles through the book.

import { el, reducedMotion } from "./motion.js";

const SPRING = 150;
const DAMPING = 2 * Math.sqrt(SPRING);
const FRICTION = 3.2;
const WHEEL_DIRECT = 0.004;
const WHEEL_GAIN = 0.024;
const MAX_SPEED = 26;
const COVER = -1;
const AROUND_MS = 560; // the dial coming the long way round, from one end of the notebook to the other
const REST_MS = 250; // how long the wheel must have sat on an end notch before a push takes it around
const PUSH = 0.6; // of a notch: how far a first push jumps between the cover and page 1, so the cover moves with it
const LEAST = 4; // px of scrolling: less than this is not a push

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * @param {object} o
 * @param {HTMLElement} o.root
 * @param {object} o.data  table of contents
 * @param {string[]} o.order  page ids in turning order for this layout
 * @param {boolean} o.phone
 * @param {{ follow(pos: number, input: number): void, open(input: number): void, close(input: number): void, isClosed(): boolean, current(): string|null,
 *           around(dir: number, input: number): boolean }} o.hooks
 *   `input` numbers what the visitor did: every turn one spin, drag, click or key press makes carries the same number.
 *   `around` carries the notebook from the back cover on to the front (dir 1) or back again (dir -1); false if it cannot now.
 */
export function createWheel({ root, data, order, phone, hooks }) {
  const count = order.length;
  const step = Math.min(phone ? 16 : 14, 300 / count); // degrees per notch
  const radius = phone ? 100 : 196;
  const tickRadius = phone ? 112 : 212;
  const base = phone ? -90 : 0; // where notch 0 sits on the circle
  const firstOf = data.sections.map((s) => order.findIndex((id) => data.pages[id].section === s.id));

  const wrap = el("nav", "wheel", { "aria-label": "Page wheel" });
  wrap.innerHTML = `<div class="wheel-pointer"></div>
    <div class="wheel-dial" role="slider" tabindex="0" aria-label="Turn the pages" aria-valuemin="0" aria-valuemax="${count}">
      ${order.map((_, i) => `<i class="wheel-tick" style="--a:${base + i * step}deg;--tr:${tickRadius}px"></i>`).join("")}
      <div class="wheel-dot is-cover"><span class="wheel-hit" data-notch="${COVER}"><i></i></span></div>
      ${data.sections.map((s, k) => (firstOf[k] < 0 ? "" : `<div class="wheel-dot"><span class="wheel-hit" data-notch="${firstOf[k]}" data-section="${k}" style="--dot:var(--paper-${s.color})"><i></i></span></div>`)).join("")}
    </div>
    <div class="wheel-name"><b></b><small></small></div>`;
  root.append(wrap);
  const dial = wrap.querySelector(".wheel-dial");
  const buttons = [...dial.querySelectorAll(".wheel-hit")];
  const nameEl = wrap.querySelector(".wheel-name b");
  const subEl = wrap.querySelector(".wheel-name small");
  for (const b of buttons) {
    const angle = ((base + Number(b.dataset.notch) * step) * Math.PI) / 180;
    b.style.left = `${Math.cos(angle) * radius}px`;
    b.style.top = `${Math.sin(angle) * radius}px`;
  }

  // Position is in notches (a float); speed is notches per second.
  const nearest = (p) => clamp(Math.round(p), COVER, count - 1);
  let pos = COVER;
  let speed = 0;
  let target = null;
  let drag = null;
  let raf = 0;
  let lastFrame = 0;
  let shown = COVER; // the notch the book is showing
  let sent = COVER; // the last position the book was told
  let quiet = false; // something else turned the page; glide without flipping again
  let lastInput = 0;
  let scrollAcc = 0;
  let input = 0; // which visitor input the flips belong to: a spin of the wheel, a drag, a click, one key press
  let lastWheelAt = -Infinity;
  const aimedBy = new Map(); // notch -> the key press that aimed the wheel at it, so each press's page is its own input
  let samples = [];
  let laps = 0; // whole turns of the dial: going around keeps it spinning the same way
  let restedAt = -Infinity;
  let swallowing = false; // the scroll that took the wheel around does nothing more
  let glide = null; // the opening: the wheel carries itself to a notch over a set time, flipping the pages it passes

  const angleAt = (p) => -p * step - 360 * laps;

  function render() {
    dial.style.rotate = `${angleAt(pos)}deg`;
    const i = nearest(pos);
    if (i < 0) {
      for (const b of buttons) b.classList.toggle("is-current", b.dataset.notch === String(COVER));
      nameEl.textContent = "Cover";
      subEl.textContent = "";
      dial.setAttribute("aria-valuenow", 0);
      dial.setAttribute("aria-valuetext", "Cover");
      return;
    }
    const id = order[i];
    const info = data.pages[id];
    const k = data.sections.findIndex((s) => s.id === info.section);
    for (const b of buttons) b.classList.toggle("is-current", b.dataset.section === String(k));
    const back = info.layout === "back"; // the last notch is the back cover, which has no page number
    nameEl.textContent = data.sections[k].tab;
    subEl.textContent = back ? "" : `p.${i + 1}`;
    dial.setAttribute("aria-valuenow", i + 1);
    dial.setAttribute("aria-valuetext", back ? `${info.title}, back cover` : `${info.title}, page ${i + 1}`);
  }

  /** Tell the book where the wheel is: the pages go with it, part of the way when the wheel is part of the way. */
  function flipTo() {
    const i = nearest(pos);
    if (quiet) { shown = i; sent = pos; return; }
    const by = aimedBy.get(i) ?? input;
    if (i !== shown) {
      aimedBy.delete(i); // one press, one page
      const was = shown;
      shown = i;
      if (i < 0) { sent = pos; hooks.close(by); return; }
      if (was < 0 && hooks.isClosed()) hooks.open(by);
    }
    if (i < 0 || pos === sent) return;
    sent = pos;
    hooks.follow(clamp(pos, 0, count - 1), by);
  }

  function frame(t) {
    const dt = Math.min(0.05, (t - lastFrame) / 1000 || 0.016);
    lastFrame = t;
    if (glide) {
      glide.elapsed += dt * 1000; // counted from the clamped frame time, so a tab that was hidden does not jump to the end
      const u = clamp(glide.elapsed / glide.ms, 0, 1);
      pos = glide.from + (glide.to - glide.from) * ((1 - Math.cos(Math.PI * u)) / 2);
      speed = ((glide.to - glide.from) * (Math.PI / 2) * Math.sin(Math.PI * u)) / (glide.ms / 1000); // the flips quicken and ease with it
      if (u >= 1) { const { done } = glide; pos = glide.to; speed = 0; target = null; quiet = false; glide = null; done?.(true); }
    } else if (drag) {
      // the position follows the finger
    } else if (target !== null) {
      if (reducedMotion()) { pos = target; speed = 0; } else {
        speed += (-SPRING * (pos - target) - DAMPING * speed) * dt;
        pos += speed * dt;
      }
      if (Math.abs(pos - target) < 0.003 && Math.abs(speed) < 0.03) { pos = target; speed = 0; target = null; quiet = false; }
    } else {
      speed *= Math.exp(-FRICTION * dt);
      pos += speed * dt;
      if (pos < COVER || pos > count - 1) target = nearest(pos);
      else if (Math.abs(speed) < 1.4 && t - lastInput > 140) target = nearest(pos + speed * 0.08);
    }
    render();
    flipTo();
    raf = glide || drag || target !== null || Math.abs(speed) > 0.01 ? requestAnimationFrame(frame) : 0;
    if (!raf) restedAt = performance.now();
  }
  const kick = () => { if (!raf) { lastFrame = performance.now(); raf = requestAnimationFrame(frame); } };
  const take = () => {
    if (glide) { const { done } = glide; glide = null; target = nearest(pos); speed = 0; done?.(false); } // the visitor takes the wheel from the opening
    if (!quiet) return;
    quiet = false;
    shown = hooks.isClosed() ? COVER : Math.max(0, order.indexOf(hooks.current()));
  };

  /**
   * A push into or out of a cover: from the shut front to page 1 or back, or between the last page and the back cover.
   * The cover moves with the input, not once the dial has travelled there. Returns where the dial is now, or null if this
   * is not such a push.
   */
  function push(dir) {
    const from = shown;
    const front = from === (dir > 0 ? COVER : 0);
    const back = from === (dir > 0 ? count - 2 : count - 1);
    if (!front && !back) return null;
    // the front cover opens once the dial is past half way; the back board swings as far as the dial has gone, so all of it
    const reach = from + dir * (front ? PUSH : 1);
    pos = dir > 0 ? Math.max(pos, reach) : Math.min(pos, reach);
    return pos;
  }

  /** Is the wheel lying on the end notch that `dir` pushes against? Only then can a push take it around: a spin stops at the end. */
  const atEnd = (dir) => !drag && !glide && pos === (dir > 0 ? count - 1 : COVER) && (target === null || target === pos) && performance.now() - restedAt > REST_MS;

  /** From the back cover on to the front one, or back again: the book flips over and the dial comes the long way round. */
  function around(dir) {
    if (!hooks.around(dir, input)) return false;
    const from = angleAt(pos);
    pos = dir > 0 ? COVER : count - 1;
    shown = sent = pos;
    target = null;
    speed = 0;
    quiet = false;
    aimedBy.clear();
    laps += dir;
    render();
    restedAt = performance.now();
    if (!reducedMotion()) dial.animate([{ rotate: `${from}deg` }, { rotate: `${angleAt(pos)}deg` }], { duration: AROUND_MS, easing: "cubic-bezier(0.65, 0, 0.35, 1)" });
    return true;
  }

  /** One notch on (or back): an arrow key, or one scroll away from the wheel. */
  function nudge(dir) {
    take();
    input += 1;
    if (atEnd(dir) && around(dir)) return;
    target = nearest((target ?? Math.round(pos)) + dir);
    aimedBy.set(target, input);
    speed = 0;
    if (!reducedMotion() && push(dir) !== null) { render(); flipTo(); }
    kick();
  }

  // scrolling over the wheel turns it and keeps the page still
  wrap.addEventListener("wheel", (e) => {
    e.preventDefault();
    take();
    const now = performance.now();
    const fresh = now - lastWheelAt > 400;
    if (fresh) { input += 1; swallowing = false; } // a pause ends one spin; the next scroll starts another
    lastWheelAt = now;
    if (swallowing) return;
    aimedBy.clear();
    let d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    d *= e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    if (fresh && d && atEnd(Math.sign(d)) && around(Math.sign(d))) { swallowing = true; scrollAcc = 0; return; }
    if (reducedMotion()) {
      scrollAcc += d;
      if (Math.abs(scrollAcc) >= 70) { target = nearest(Math.round(pos) + Math.sign(scrollAcc)); scrollAcc = 0; kick(); }
      return;
    }
    target = null;
    lastInput = performance.now();
    pos = clamp(pos + d * WHEEL_DIRECT, COVER - 0.4, count - 0.6);
    speed = clamp(speed + d * WHEEL_GAIN, -MAX_SPEED, MAX_SPEED);
    if (fresh && Math.abs(d) >= LEAST && push(Math.sign(d)) !== null) { render(); flipTo(); }
    kick();
  }, { passive: false });

  // drag and flick
  const angleOf = (e) => {
    const r = dial.getBoundingClientRect();
    return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
  };
  const rubber = (p) => (p < COVER ? COVER + (p - COVER) * 0.3 : p > count - 1 ? count - 1 + (p - (count - 1)) * 0.3 : p);
  dial.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    take();
    input += 1;
    aimedBy.clear();
    drag = { angle: angleOf(e), raw: pos, moved: false, target: e.target, end: atEnd(1) ? 1 : atEnd(-1) ? -1 : 0 };
    target = null;
    speed = 0;
    samples = [[performance.now(), pos]];
    try { dial.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
    kick();
  });
  dial.addEventListener("pointermove", (e) => {
    if (!drag) return;
    let da = angleOf(e) - drag.angle;
    if (da > 180) da -= 360;
    if (da < -180) da += 360;
    const first = !drag.moved && Math.abs(da) > 3;
    if (first) { drag.moved = true; dial.classList.add("is-dragging"); }
    if (!drag.moved) return;
    drag.angle = angleOf(e);
    drag.raw -= da / step;
    pos = rubber(drag.raw);
    const now = performance.now();
    // (only the front cover: it opens by itself. The back board is under the hand, and follows it)
    if (first && !reducedMotion() && shown === (da < 0 ? COVER : 0) && push(-Math.sign(da)) !== null) { drag.raw = pos; samples = [[now, pos]]; render(); flipTo(); } // (no flick speed from the jump)
    samples.push([now, pos]);
    while (samples.length > 2 && now - samples[0][0] > 90) samples.shift();
  });
  const release = () => {
    if (!drag) return;
    const { moved, target: hit, end, raw } = drag;
    drag = null;
    dial.classList.remove("is-dragging");
    // dragged most of a notch past the end it started on: around
    if (moved && end && (end > 0 ? raw - (count - 1) : COVER - raw) > 0.6) {
      pos = end > 0 ? count - 1 : COVER;
      if (around(end)) return;
    }
    if (moved) {
      const [t0, p0] = samples[0];
      const now = performance.now();
      speed = reducedMotion() ? 0 : clamp(now - t0 > 8 ? (pos - p0) / ((now - t0) / 1000) : 0, -MAX_SPEED, MAX_SPEED);
      lastInput = 0;
      if (reducedMotion() || Math.abs(speed) < 1.4) target = nearest(pos + speed * 0.08);
    } else {
      const dot = hit.closest && hit.closest(".wheel-hit");
      target = dot ? Number(dot.dataset.notch) : nearest(pos);
      if (target === COVER && shown !== COVER) { // the cover's own dot: shut now, and let the dial travel on by itself
        shown = COVER;
        quiet = true;
        hooks.close(input);
      } else if (shown === COVER && target > COVER && !reducedMotion() && push(1) !== null) flipTo();
    }
    kick();
  };
  dial.addEventListener("pointerup", release);
  dial.addEventListener("pointercancel", release);
  dial.addEventListener("keydown", (e) => {
    const k = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 }[e.key];
    if (!k) return;
    e.preventDefault();
    if (e.repeat && atEnd(k)) return; // a held key stops at the end
    nudge(k);
  });

  render();
  return {
    nudge,
    around,
    /** Something else turned the page (a corner, a swipe, a link): glide the wheel there without flipping again. */
    sync(id) {
      aimedBy.clear(); // something else turned the page: no key press is still aiming the wheel
      const i = id === "cover" ? COVER : order.indexOf(id);
      if (i < COVER) return;
      quiet = true;
      shown = i;
      target = i;
      speed = 0;
      kick();
    },
    /** Spin to a page (or "cover") over `ms`, flipping every page on the way. `done(true)` when it arrives, `done(false)` if the visitor takes over first. */
    glideTo(id, ms, done) {
      const to = id === "cover" ? COVER : order.indexOf(id);
      if (to < COVER) return;
      quiet = false;
      target = null;
      glide = { from: pos, to, ms, elapsed: 0, done };
      kick();
    },
    /** Hand the wheel back (the opening stops where it is). */
    cancelGlide() { if (glide) take(); },
    /** Put the wheel on a notch with no glide. */
    set(id) {
      aimedBy.clear();
      const i = id === "cover" ? COVER : order.indexOf(id);
      pos = i;
      shown = i;
      target = null;
      speed = 0;
      render();
    },
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      wrap.remove();
    },
  };
}
