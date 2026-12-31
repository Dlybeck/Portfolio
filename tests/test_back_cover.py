"""Say hi is the notebook's back cover, the wheel goes around, scrolling off the notebook turns one page, and one quiet link sits outside."""

from __future__ import annotations

import pytest

from core import notebook

PHONE = {"width": 390, "height": 844}
DESKTOP = {"width": 1440, "height": 900}
SIZES = [PHONE, DESKTOP]
IDS = ["phone", "desktop"]
OUTSIDE = {"phone": (370, 90), "desktop": (1420, 700)}  # empty screen beside the notebook


def open_at(browser_page, address: str, viewport: dict):
    page, base = browser_page
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.set_viewport_size(viewport)
    page.goto(base + address)
    page.wait_for_selector("#notebook.nb--phone, #notebook.nb--desktop")
    page.wait_for_timeout(900)
    return page, errors


def where(page) -> str:
    return page.evaluate("(() => { const n = document.getElementById('notebook'); return n.classList.contains('is-closed') ? 'cover' : n.dataset.page; })()")


def settle(page, ms: int = 1500) -> None:
    page.wait_for_timeout(ms)


def outside(page, viewport: dict) -> None:
    page.mouse.move(*OUTSIDE["phone" if viewport == PHONE else "desktop"])


def notch(page, delta: int = 100) -> None:
    page.mouse.wheel(0, delta)


def flick(page, at, sign: int = 1) -> None:
    """A trackpad flick: a swell, then a long shrinking tail, about 1.3 s of events. Each carries the time the hand made
    it (a 60th of a second apart), so a busy test machine cannot stretch the flick into several."""
    cdp = page.context.new_cdp_session(page)
    start = page.evaluate("(performance.timeOrigin + performance.now()) / 1000")
    for i, d in enumerate([4, 12, 30, 55, 80, 90, 80] + [max(1, int(70 * 0.95**i)) for i in range(70)]):
        cdp.send("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": at[0], "y": at[1], "deltaX": 0, "deltaY": sign * d, "timestamp": start + i / 60})
    cdp.detach()


def test_the_back_cover_is_not_a_page() -> None:
    assert notebook.PAGES_BY_ID[notebook.DESKTOP_ORDER[-1]].layout == "back"
    assert notebook.PHONE_ORDER[-2] == "tennis" and notebook.PHONE_ORDER[-1] == "say"


def test_without_scripts_the_contacts_and_the_link_are_in_the_html(client) -> None:
    html = client.get("/").text
    assert "If found, return to" not in html
    assert html.index("mailto:Dlybeck383@gmail.com") < html.index('href="https://github.com/Dlybeck"') < html.index("linkedin.com/in/davidlybeck\"")
    assert "Curious how this notebook was made" not in html
    assert 'class="nb-made" href="/projects/websites/this_website"' in html


LINKS = [
    ("Email Dlybeck383@gmail.com", "mailto:Dlybeck383@gmail.com", "Dlybeck383@gmail.com"),
    ("GitHub github.com/Dlybeck", "https://github.com/Dlybeck", "github.com/Dlybeck"),
    ("LinkedIn linkedin.com/in/davidlybeck", "https://www.linkedin.com/in/davidlybeck", "davidlybeck"),
]


@pytest.mark.parametrize("size", [(1440, 900), (390, 844), (320, 568)], ids=lambda s: f"{s[0]}x{s[1]}")
def test_each_of_the_three_stickers_is_a_link_that_a_click_follows(browser_page, size) -> None:
    page, errors = open_at(browser_page, "/#say-hi", {"width": size[0], "height": size[1]})
    # note where a click would go instead of leaving the site; `followed` says nothing cancelled it
    page.evaluate("""() => { window.followed = []; addEventListener('click', e => {
        const a = e.target.closest('a'); if (a && !e.defaultPrevented) window.followed.push(a.getAttribute('href'));
        e.preventDefault(); }); }""")
    for name, href, written in LINKS:
        link = page.get_by_role("link", name=name, exact=True)
        assert link.get_attribute("href") == href
        assert written in link.locator("svg").text_content()
        box = link.bounding_box()
        assert box["width"] >= 44 and box["height"] >= 44
        link.click()
    assert page.evaluate("window.followed") == [href for _, href, _ in LINKS]
    assert where(page) == "say"
    assert errors == []


def test_a_drag_that_starts_on_a_sticker_turns_the_page_and_follows_nothing(browser_page) -> None:
    page, errors = open_at(browser_page, "/#say-hi", DESKTOP)
    box = page.locator(".backboard .wd-github").bounding_box()
    x, y = box["x"] + 30, box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 250, y, steps=8)
    page.mouse.up()
    settle(page)
    assert where(page) == "tennis"
    assert len(page.context.pages) == 1 and errors == []


@pytest.mark.parametrize("viewport", SIZES, ids=IDS)
def test_the_old_address_lands_on_the_shut_back_cover_with_live_links(browser_page, viewport) -> None:
    page, errors = open_at(browser_page, "/#say-hi", viewport)

    assert where(page) == "say"
    assert page.locator("#notebook.is-back .backboard a").count() == 3
    for link in page.locator(".backboard a").all():
        assert link.is_visible()
        box = link.bounding_box()
        assert box["height"] >= 40 and box["x"] >= 0 and box["x"] + box["width"] <= viewport["width"]
        assert link.evaluate("a => { const r = a.getBoundingClientRect(); return a.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }")
    assert page.locator(".wheel-name b").inner_text() == "Say hi"
    assert page.locator(".wheel-name small").inner_text() == ""
    assert page.locator("#nb-status").inner_text() == "Say hi, the back cover"
    assert page.locator(".nb-tab").evaluate_all("els => els.every(e => e.tabIndex === -1)")
    # keyboard: the links are reachable, and nothing hidden under the board is
    page.locator(".backboard a").first.focus()
    page.keyboard.press("Tab")
    assert page.evaluate("document.activeElement.getAttribute('aria-label')") == "GitHub github.com/Dlybeck"
    assert errors == []


def test_the_counts_leave_the_back_cover_out(browser_page) -> None:
    page, _ = open_at(browser_page, "/#contents", PHONE)
    assert page.locator(".nb-pn.rgt").inner_text() == "p.1 of 12"
    assert page.locator('.nb-page [data-pg-for="say"]').inner_text() == "back cover"


@pytest.mark.parametrize("viewport", SIZES, ids=IDS)
def test_one_notch_or_one_flick_off_the_notebook_turns_one_page(browser_page, viewport) -> None:
    page, errors = open_at(browser_page, "/hobbies/tennis", viewport)
    outside(page, viewport)
    name = "phone" if viewport == PHONE else "desktop"

    notch(page, -100)
    settle(page)
    assert where(page) == "gaming"
    flick(page, OUTSIDE[name], -1)
    settle(page)
    assert where(page) == "printing"
    flick(page, OUTSIDE[name], 1)
    settle(page)
    assert where(page) == "gaming"
    notch(page)
    page.wait_for_timeout(400)
    notch(page)  # a second, deliberate notch
    settle(page)
    assert where(page) == "say"
    notch(page, -100)
    settle(page)
    assert where(page) == "tennis"
    assert errors == []


def test_scrolling_over_the_notebook_or_with_ctrl_turns_nothing(browser_page) -> None:
    page, _ = open_at(browser_page, "/jobs", DESKTOP)
    box = page.locator(".nb-page.r").bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    notch(page, 300)
    settle(page)
    assert where(page) == "work" and page.locator(".nb-page.r .nb-in").evaluate("n => n.scrollTop") > 0
    tab = page.locator('.nb-tab[data-section="school"]').bounding_box()
    page.mouse.move(tab["x"] + 5, tab["y"] + 20)
    notch(page)
    settle(page)
    assert where(page) == "work"
    outside(page, DESKTOP)
    assert page.evaluate("""() => window.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, cancelable: true }))""")  # not prevented
    settle(page)
    assert where(page) == "work"


@pytest.mark.parametrize("viewport", SIZES, ids=IDS)
def test_scrolling_goes_around_from_cover_to_cover(browser_page, viewport) -> None:
    page, errors = open_at(browser_page, "/#say-hi", viewport)
    outside(page, viewport)

    notch(page)
    settle(page)
    assert where(page) == "cover" and page.evaluate("location.pathname + location.hash") == "/"
    notch(page)
    settle(page)
    assert where(page) == "toc"
    notch(page, -100)
    settle(page)
    assert where(page) == "cover"
    notch(page, -100)
    settle(page)
    assert where(page) == "say"

    # Back and Forward in the browser follow the same steps
    page.go_back()
    settle(page)
    assert where(page) == "cover"
    page.go_forward()
    settle(page)
    assert where(page) == "say"
    assert page.locator("#notebook.is-back .backboard a").first.is_visible()
    assert errors == []


@pytest.mark.parametrize("viewport", SIZES, ids=IDS)
def test_a_fast_spin_of_the_wheel_stops_at_the_back_cover_and_the_next_push_goes_around(browser_page, viewport) -> None:
    page, errors = open_at(browser_page, "/#contents", viewport)
    box = page.locator(".wheel-dial").bounding_box()
    x = box["x"] + box["width"] / 2 if viewport == PHONE else 120
    y = box["y"] + 30 if viewport == PHONE else box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    for _ in range(30):
        page.mouse.wheel(0, 120)
        page.wait_for_timeout(16)
    settle(page, 2500)
    assert where(page) == "say" and page.locator(".nb-leaf").count() == 0

    notch(page)
    settle(page)
    assert where(page) == "cover"
    notch(page, -100)
    settle(page)
    assert where(page) == "say"
    assert errors == []


@pytest.mark.parametrize("viewport", SIZES, ids=IDS)
def test_arrow_keys_corners_and_drags_reach_the_back_cover_and_leave_it(browser_page, viewport) -> None:
    page, errors = open_at(browser_page, "/hobbies/tennis", viewport)

    page.locator(".nb-ear.next").click()
    settle(page)
    assert where(page) == "say"
    page.locator(".nb-ear.prev").click()  # the "open" written on the back cover
    settle(page)
    assert where(page) == "tennis"

    def drag(by: float) -> None:
        shut_front = where(page) == "cover"
        box = page.locator(".nb-leaf.cover" if shut_front else ".nb-book").bounding_box()
        left = max(box["x"], 0)
        x = left + box["width"] * (0.8 if viewport == PHONE else 0.35) if by < 0 else left + box["width"] * (0.2 if viewport == PHONE else 0.15)
        y = box["y"] + box["height"] * 0.85
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + by, y, steps=8)
        page.mouse.up()
        settle(page)

    drag(-220)
    assert where(page) == "say"
    drag(200)
    assert where(page) == "tennis"
    drag(-220)
    drag(-220)  # on past the back cover
    assert where(page) == "cover"
    drag(200)  # and round again
    assert where(page) == "say"

    page.locator(".wheel-dial").focus()
    for key, expected in (("ArrowRight", "cover"), ("ArrowLeft", "say"), ("ArrowLeft", "tennis"), ("ArrowRight", "say")):
        page.keyboard.press(key)
        settle(page)
        assert where(page) == expected, key
    assert errors == []


@pytest.mark.parametrize("viewport", SIZES, ids=IDS)
def test_the_tab_and_the_contents_link_reach_it_from_open_or_shut(browser_page, viewport) -> None:
    page, errors = open_at(browser_page, "/", viewport)
    if viewport == DESKTOP:  # a shut book's tabs only peek on a phone
        tab = page.locator('.nb-tab[data-section="say"]').bounding_box()
        page.mouse.click(tab["x"] + tab["width"] - 3, tab["y"] + tab["height"] / 2)
        settle(page)
        assert where(page) == "say"
        page.go_back()
        settle(page, 2500)
        assert where(page) == "cover"
    page.locator(".cover-open").click()
    settle(page)
    page.locator('.nb-page [data-open="say"]').click()
    settle(page, 2000)
    assert where(page) == "say"
    page.locator(".nb-brand").click()
    settle(page, 2500)
    assert where(page) == "cover"
    assert errors == []


@pytest.mark.parametrize("size", [(1280, 720), (1440, 900), (1920, 1080), (320, 568), (360, 740), (390, 844), (844, 390)], ids=lambda s: f"{s[0]}x{s[1]}")
def test_the_made_link_sits_bottom_left_clear_of_everything(browser_page, size) -> None:
    viewport = {"width": size[0], "height": size[1]}
    page, errors = open_at(browser_page, "/jobs", viewport)
    link = page.locator(".nb-made")
    box = link.bounding_box()
    assert box["x"] < 40 and box["y"] + box["height"] > size[1] - (80 if size[0] <= 340 else 40)  # higher on the narrowest, above the wheel
    assert box["x"] >= 0 and box["y"] + box["height"] <= size[1]
    others = [".nb-book", ".nb-ear.prev", ".nb-ear.next"]
    for selector in others:
        o = page.locator(selector).bounding_box()
        assert box["x"] + box["width"] <= o["x"] or o["x"] + o["width"] <= box["x"] or box["y"] >= o["y"] + o["height"] or o["y"] >= box["y"] + box["height"], selector
    # clear of the wheel as drawn (a circle), at every corner of the link
    w = page.locator(".wheel").bounding_box()
    cx, cy, r = w["x"] + w["width"] / 2, w["y"] + w["height"] / 2, w["width"] / 2
    nearest_x = min(max(cx, box["x"]), box["x"] + box["width"])
    nearest_y = min(max(cy, box["y"]), box["y"] + box["height"])
    assert (nearest_x - cx) ** 2 + (nearest_y - cy) ** 2 > r**2
    # it is what a click there hits
    assert page.evaluate("([x, y]) => !!document.elementFromPoint(x, y).closest('.nb-made')", [box["x"] + box["width"] / 2, box["y"] + box["height"] / 2])
    page.keyboard.press("Tab")
    link.focus()
    assert link.evaluate("e => getComputedStyle(e).outlineStyle") == "solid"
    page.keyboard.press("Enter")
    settle(page, 2000)
    assert where(page) == "site"
    assert errors == []


@pytest.mark.parametrize("size", [(390, 844), (320, 568), (768, 1024)], ids=lambda s: f"{s[0]}x{s[1]}")
def test_on_one_page_the_spine_crosses_with_the_back_cover_as_it_swings(browser_page, size) -> None:
    """Positions part way through, both ways. The board stays hinged on the spine, and the spine itself travels from the
    page's left side to its right in step with the swing, so the shut cover is already where it lies when it lands."""
    page, errors = open_at(browser_page, "/hobbies/tennis", {"width": size[0], "height": size[1]})

    def look() -> dict:
        return page.evaluate("""() => {
            const box = (s) => { const n = document.querySelector(s); return n && n.getBoundingClientRect(); };
            const book = box('.nb-book'), board = box('.nb-leaf.is-board'), under = document.querySelector('.nb-page');
            return { spine: book.left, width: book.width, left: board && board.left, right: board && board.right,
                     under: getComputedStyle(under).visibility, tab: box('.nb-tab').left };
        }""")

    start = page.locator(".nb-book").bounding_box()
    spine, width = start["x"], start["width"]
    travel = width * 0.8  # a finger's whole turn (book.js)
    y = start["y"] + start["height"] * 0.8

    def held(from_x: float, sign: int) -> list[dict]:
        page.mouse.move(from_x, y)
        page.mouse.down()
        frames = []
        for amount in (0.08, 0.25, 0.75, 0.95):
            page.mouse.move(from_x + sign * travel * amount, y, steps=3)
            page.wait_for_timeout(80)
            frames.append(look())
        page.mouse.up()
        settle(page)
        return frames

    def check(frames: list[dict], turns: tuple[float, ...]) -> None:
        for frame, turned in zip(frames, turns):
            assert frame["spine"] == pytest.approx(spine + width * turned, abs=1.5), turned
            # hinged on the spine: the board is all to its right until upright, and all to its left after
            near, far = ("left", "right") if turned < 0.5 else ("right", "left")
            assert frame[near] == pytest.approx(frame["spine"], abs=1.5), turned
            assert (frame[far] > frame["spine"]) == (turned < 0.5), turned
            assert frame["under"] == "hidden", turned  # nothing is left lying to the right of the spine

    closing = held(spine + width - 12, -1)
    check(closing, (0.08, 0.25, 0.75, 0.95))
    assert where(page) == "say"
    shut = page.locator(".nb-page").bounding_box()
    assert shut["x"] + shut["width"] == pytest.approx(spine + width, abs=1.5)  # its spine on the right
    assert closing[-1]["right"] == pytest.approx(shut["x"] + shut["width"], abs=width * 0.06)

    check(held(spine + 12, 1), (0.92, 0.75, 0.25, 0.05))
    assert where(page) == "tennis"
    assert page.locator(".nb-book").bounding_box()["x"] == pytest.approx(spine, abs=0.5)
    assert errors == []
