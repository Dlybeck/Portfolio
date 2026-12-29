"""Dragging a page: it follows the hand both ways, nothing is highlighted or picked up, and no page changes without a turn."""

from __future__ import annotations

DESKTOP = {"width": 1440, "height": 900}
LEAVES = ".nb-book > .nb-leaf:not(.cover)"


def open_at(browser_page, route):
    page, base = browser_page
    page.set_viewport_size(DESKTOP)
    page.goto(base + route)
    page.wait_for_selector("#notebook.nb--desktop")
    page.wait_for_timeout(900)
    return page


def current(page) -> str:
    return page.locator("#notebook").get_attribute("data-page")


def drag(page, x0, y, x1, release=True) -> None:
    page.mouse.move(x0, y)
    page.mouse.down()
    page.mouse.move(x1, y + 8, steps=10)
    if release:
        page.mouse.up()
        page.wait_for_timeout(1100)


def test_the_page_follows_a_held_drag_and_turns_when_let_go(browser_page) -> None:
    page = open_at(browser_page, "/jobs")
    right = page.locator(".nb-page.r").bounding_box()
    drag(page, right["x"] + 350, 300, right["x"] + 200, release=False)

    assert page.locator(LEAVES).count() == 1
    assert current(page) == "work"
    assert page.evaluate("getSelection().toString()") == ""
    page.mouse.up()
    page.wait_for_timeout(1100)
    assert current(page) == "school"
    assert page.locator(LEAVES).count() == 0


def test_a_drag_back_that_starts_on_a_link_turns_back(browser_page) -> None:
    page = open_at(browser_page, "/projects/nba_predictions")
    link = page.locator(".nb-page.l .toc a").first.bounding_box()

    drag(page, link["x"] + 30, link["y"] + 10, link["x"] + 330)

    assert current(page) == "site"
    assert page.evaluate("getSelection().toString()") == ""


def test_a_drag_pushed_back_to_where_it_began_does_not_turn(browser_page) -> None:
    page = open_at(browser_page, "/jobs")
    right = page.locator(".nb-page.r").bounding_box()
    drag(page, right["x"] + 350, 300, right["x"] + 150, release=False)
    page.mouse.move(right["x"] + 345, 300, steps=10)
    page.mouse.up()
    page.wait_for_timeout(1100)

    assert current(page) == "work"
    assert page.locator(LEAVES).count() == 0


def test_a_tab_jump_turns_several_pages_at_once(browser_page) -> None:
    page = open_at(browser_page, "/#contents")

    # the pages before the back cover are brief, so count the most that are ever in the air rather than looking at one instant
    most = page.evaluate("""async (leaves) => {
      document.querySelector('.nb-tab[data-section="say"]').click();
      let most = 0;
      for (const t0 = performance.now(); performance.now() - t0 < 500; await new Promise(requestAnimationFrame))
        most = Math.max(most, document.querySelectorAll(leaves).length);
      return most;
    }""", LEAVES)
    assert most >= 3
    page.wait_for_timeout(1200)
    assert page.locator(LEAVES).count() == 0
    assert current(page) == "say"


def test_the_3d_models_are_whole_squares_on_the_page(browser_page) -> None:
    page = open_at(browser_page, "/hobbies/3d_printing/puzzles")

    cut = page.evaluate("""() => { const box = document.querySelector('.nb-page.r .nb-in').getBoundingClientRect();
      return [...document.querySelectorAll('.nb-page.r .model-view')].filter((m) => { const r = m.getBoundingClientRect(); return r.left < box.left || r.right > box.right; }).length; }""")
    assert cut == 0


def test_going_home_from_further_in_always_shuts_the_cover(browser_page) -> None:
    # a leaf once stopped a hair short of flat and was never cleared, so the cover waited for ever
    for _ in range(8):
        page = open_at(browser_page, "/jobs")
        page.evaluate("document.querySelector('[data-home]').click()")
        page.wait_for_selector("#notebook.is-closed", timeout=4000)
