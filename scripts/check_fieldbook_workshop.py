"""Rehearse choosing, teaching and forwarding an edited print-workshop shelf."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright
from check_fieldbook_shelf import button, credited, download, zip_share
from tfp_core_v4.fieldbook import edition, shelf


def link(page, name):
    return page.get_by_role("link", name=name, exact=True)


def check(source, out, engine, channel):
    out.mkdir(parents=True, exist_ok=False)
    shelf_data = shelf.read(source)
    books = {b["library"]: b for b in shelf_data["books"]}
    assert set(books) == {"quick-proof", "full-proof", "print-table-host"}
    checks, network, errors = [], [], []
    with sync_playwright() as pw:
        browser = getattr(pw, engine).launch(channel=channel)

        def open_copy(path, width=1250):
            context = browser.new_context(
                offline=True, viewport={"width": width, "height": 880}
            )
            page = context.new_page()
            page.on(
                "request",
                lambda r: (
                    network.append(r.url)
                    if r.url.startswith(("https:", "http:"))
                    else None
                ),
            )
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("dialog", lambda d: d.accept())
            page.goto(path.resolve().as_uri())
            return page

        chooser = open_copy(source)
        expect(button(chooser, "Compare books")).to_be_visible()
        chooser.screenshot(path=out / "shelf.png", full_page=True)
        button(chooser, "Compare books").click()
        expect(chooser.get_by_label("First book")).to_have_value("quick-proof")
        expect(chooser.get_by_label("Second book")).to_have_value("full-proof")
        expect(
            chooser.get_by_text("5 pages with differences · 12 unchanged")
        ).to_be_visible()
        chooser.get_by_label("Include unchanged pages").check()
        expect(chooser.locator(".compare-page")).to_have_count(17)
        chooser.get_by_label("Include unchanged pages").uncheck()
        changed = chooser.locator(".compare-page").filter(
            has=chooser.locator(
                "summary", has_text="Concert ticket — two edge readings"
            )
        )
        changed.locator("summary").click()
        expect(changed.locator(".compare-value").first).to_contain_text(
            "Call the slide sufficient"
        )
        expect(changed.locator(".compare-value").last).to_contain_text(
            "Write two possible middle positions"
        )
        chooser.screenshot(path=out / "teaching-difference.png")
        button(
            changed, "Read Concert ticket — two edge readings in Quick proof"
        ).click()
        link(chooser, "Call the slide sufficient").click()
        expect(chooser.locator("article h1")).to_have_text(
            "Concert ticket — challenge the claim"
        )
        chooser.go_back()
        expect(
            link(chooser, "Keep the call provisional and check the middle")
        ).to_be_visible()
        link(chooser, "Keep the call provisional and check the middle").click()
        link(chooser, "Check the ticket after the slide").click()
        expect(chooser.locator("article.reader")).to_contain_text("10, 54 and 90")
        chooser.emulate_media(media="print")
        expect(chooser.locator("article.reader")).to_be_visible()
        expect(button(chooser, "Print page")).to_be_hidden()
        expect(chooser.get_by_role("complementary")).to_have_count(0)
        chooser.emulate_media(media="screen")
        chooser.context.close()
        checks.append(
            "first leader compares both stopping rules and tests the misleading pair of edge readings"
        )

        lab = open_copy(source, 390)
        button(lab, "Compare books").click()
        lab.get_by_label("Second book").select_option("print-table-host")
        expect(
            lab.get_by_text("23 pages with differences · 0 unchanged")
        ).to_be_visible()
        assert lab.locator("dialog[open]").evaluate(
            "d => d.scrollWidth <= d.clientWidth + 1"
        )
        button(lab, "Close").click()
        button(lab, "Open Full proof").click()
        button(lab, "Read first page").click()
        link(lab, "Concert ticket").click()
        link(lab, "Uncover the far ticket mark").click()
        expect(link(lab, "Call the slide sufficient")).to_have_count(0)
        link(lab, "Measure the middle before choosing an adjustment").click()
        expect(lab.locator("article.reader")).to_contain_text("57 mm")
        lab.screenshot(path=out / "narrow-reading.png", full_page=True)
        lab.context.close()
        checks.append(
            "the second teaching edition requires the middle observation along its authored path"
        )

        auditor = open_copy(source)
        link_count = 0
        for book in books.values():
            form = edition.working_copy(book)
            ids = {p["id"] for p in form["pages"]}
            for page in form["pages"]:
                auditor.goto(
                    source.resolve().as_uri()
                    + "#book/"
                    + book["library"]
                    + "/page/"
                    + page["id"]
                )
                expect(auditor.locator("article h1")).to_have_text(page["title"])
                expect(auditor.locator(".missing-link")).to_have_count(0)
                destinations = auditor.locator(".reader .page-link").evaluate_all(
                    "links => links.map(a => a.getAttribute('href'))"
                )
                for href in destinations:
                    prefix = "#book/" + book["library"] + "/page/"
                    assert href.startswith(prefix) and href[len(prefix) :] in ids
                link_count += len(destinations)
        auditor.context.close()
        checks.append(
            "every link displayed in all 40 teaching and facilitator pages resolves within its book"
        )

        author = open_copy(source)
        button(author, "Remix Full proof").click()
        author.get_by_label("Title for my version").fill("Saturday proof")
        author.get_by_role("textbox", name="Credit this editor", exact=True).fill(
            "River"
        )
        button(author, "Add my version").click()
        button(author, "Add page").click()
        author.get_by_label("Page title", exact=True).fill("Saturday trial")
        author.get_by_label("Page text", exact=True).fill(
            "We set the orange middle at 55 mm. The slide left 2 mm of offset."
        )
        button(author, "Choose a proof").click()
        body = author.get_by_label("Page text", exact=True)
        body.focus()
        body.press("Control+End")
        body.press("Enter")
        button(author, "Link to a page").click()
        author.get_by_label("Destination page").select_option(label="Saturday trial")
        author.get_by_label("Link text").fill("Run Saturday [55 mm]")
        button(author, "Insert page link").click()
        button(author, "Preview page").click()
        button(author, "Run Saturday [55 mm]").click()
        expect(author.get_by_role("dialog")).to_contain_text("left 2 mm")
        button(author, "Close").click()
        credited(author, "River", "Add a local middle reading and link the new trial.")
        button(author, "Save book to shelf").click()
        expect(button(author, "Open Saturday proof")).to_be_visible()
        shared = zip_share(author, out / "returned.zip")
        author.context.close()
        with ZipFile(shared) as z:
            assert z.testzip() is None
            receipt_path = out / "received alone.html"
            receipt_path.write_bytes(z.read("Open Shelf.html"))
            manifest = json.loads(z.read("shelf-manifest.json"))
            assert len(manifest["books"]) == 4
        incoming = shelf.read(receipt_path)
        remix = next(
            b
            for b in incoming["books"]
            if b["revisions"][-1]["title"] == "Saturday proof"
        )
        assert books["full-proof"]["head"] in remix["revisions"][-2]["note"]
        assert all(b in incoming["books"] for b in books.values())
        checks.append(
            "a simulated leader remixes a book, adds a fourth proof, inserts its link, previews it, and forwards the complete ZIP"
        )

        receiver = open_copy(receipt_path)
        button(receiver, "Open Saturday proof").click()
        button(receiver, "Read first page").click()
        link(receiver, "Run Saturday [55 mm]").click()
        expect(receiver.locator("article.reader")).to_contain_text("left 2 mm")
        button(receiver, "Share edition").click()
        loose = download(receiver, "Download fieldbook HTML", out / "loose book.html")
        receiver.context.close()
        isolated = open_copy(loose)
        button(isolated, "Read first page").click()
        assert (
            link(isolated, "Run Saturday [55 mm]")
            .get_attribute("href")
            .startswith("#page/")
        )
        link(isolated, "Run Saturday [55 mm]").click()
        expect(isolated.locator("article h1")).to_have_text("Saturday trial")
        assert not isolated.locator("#shelf-data").count()
        isolated.context.close()
        checks.append(
            "the next recipient follows the custom path from the single received HTML and from a separately exported book"
        )
        version = browser.version
        browser.close()
    assert not network and not errors, (network, errors)
    result = {
        "browser": channel or engine,
        "version": version,
        "input_sha256": sha256(source.read_bytes()).hexdigest(),
        "books": len(books),
        "pages": sum(len(edition.working_copy(b)["pages"]) for b in books.values()),
        "rendered_links": link_count,
        "checks": checks,
        "external_requests": network,
        "browser_errors": errors,
    }
    (out / "receipt.json").write_text(
        json.dumps(result, indent=2) + "\n", encoding="utf-8"
    )
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--engine", choices=["chromium", "firefox", "webkit"], default="chromium"
    )
    parser.add_argument("--channel")
    args = parser.parse_args()
    print(json.dumps(check(args.source, args.out, args.engine, args.channel), indent=2))
