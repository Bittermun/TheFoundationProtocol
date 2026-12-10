"""Use actual returned files to check a three-person offline shelf handoff."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright
from tfp_core_v4.fieldbook import edition


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def download(page, name, path):
    with page.expect_download() as pending:
        button(page, name).click()
    pending.value.save_as(path)
    return path


def zip_share(page, path):
    button(page, "Collection download options").click()
    return download(page, "Download sharing ZIP", path)


def credited(page, who, note):
    page.get_by_role("textbox", name="Credit this editor", exact=True).fill(who)
    page.get_by_role("textbox", name="What changed?", exact=True).fill(note)


def edit_first_page(page, book_title, text, who):
    button(page, "Edit " + book_title).click()
    page.get_by_label("Page text", exact=True).fill(text)
    credited(page, who, "Record the club’s revised guidance.")
    button(page, "Save book to shelf").click()
    expect(button(page, "Create a book")).to_be_visible()


def add_book(page, author, text):
    button(page, "Create a book").click()
    page.get_by_label("Book title", exact=True).fill("Club ledger")
    page.get_by_label("Summary", exact=True).fill("Local supplies from " + author)
    page.get_by_label("Page title", exact=True).fill(author + " inventory")
    page.get_by_label("Page text", exact=True).fill(text)
    credited(page, author, "Open an independent ledger.")
    button(page, "Save book to shelf").click()
    expect(button(page, "Create a book")).to_be_visible()


def incoming(page, source):
    button(page, "Import books").click()
    page.get_by_label("Book or shelf file").set_input_files(source)


def check(html, out, engine, channel):
    out.mkdir(parents=True, exist_ok=False)
    initial_hash = sha256(html.read_bytes()).hexdigest()
    problems, requests, checks = [], [], []
    sketch, makers = "The Field Sketchbook", "The Makers’ Room"
    with sync_playwright() as playwright:
        browser = getattr(playwright, engine).launch(channel=channel)

        def open_copy(path, width=1230):
            ctx = browser.new_context(
                offline=True, viewport={"width": width, "height": 870}
            )
            page = ctx.new_page()
            page.on("pageerror", lambda err: problems.append(str(err)))
            page.on(
                "request",
                lambda req: (
                    requests.append(req.url)
                    if req.url.startswith(("http:", "https:"))
                    else None
                ),
            )
            page.on("dialog", lambda dialog: dialog.accept())
            page.goto(path.resolve().as_uri())
            expect(button(page, "Download collection")).to_be_visible()
            expect(page.locator("#shelf-search")).to_be_visible()
            return page

        first = open_copy(html)
        first.screenshot(path=out / "shelf-desktop.png", full_page=True)
        search = first.get_by_role("searchbox")
        search.fill("binder clips")
        target = button(first, "Open Map the supply shelf in " + makers)
        expect(target).to_be_visible()
        target.click()
        expect(first.get_by_role("article")).to_contain_text("binder clips")
        expect(first.locator("article mark")).to_have_text("binder clips")
        first.go_back()
        expect(search).to_have_value("binder clips")
        first.get_by_label("Limit search to a book").select_option(
            "night-observers-notebook"
        )
        expect(first.get_by_text("No books or pages matched.")).to_be_visible()
        button(first, "Clear search").click()
        checks.append(
            "cross-book body search, page deep link, back navigation and book filter"
        )

        edit_first_page(
            first,
            sketch,
            "River used an amber pencil for the contour exercise.",
            "River",
        )
        add_book(
            first, "River", "The indigoledger records pigment batches. دفتر الألوان."
        )
        first.reload()
        expect(button(first, "Open Club ledger")).to_be_visible()
        moved = out / "received in a new folder"
        moved.mkdir()
        first_zip = zip_share(first, out / "river.zip")
        with ZipFile(first_zip) as archive:
            assert archive.testzip() is None
            names = archive.namelist()
            assert len([n for n in names if n.startswith("books/")]) == 4
            # The recipient receives only the root HTML. Loose siblings cannot mask dependencies.
            carried = moved / "club library.html"
            carried.write_bytes(archive.read("Open Shelf.html"))
            project = json.loads(archive.read("shelf-manifest.json"))
            assert len(project["books"]) == 4
        first.context.close()
        checks.append(
            "first recipient edits and adds a book, recovers a draft, and exports a complete ZIP"
        )

        second = open_copy(html, 390)
        second.screenshot(path=out / "shelf-mobile.png", full_page=True)
        assert second.evaluate("document.documentElement.scrollWidth <= innerWidth")
        edit_first_page(
            second, sketch, "Hill drew the same contour with a cedar pencil.", "Hill"
        )
        edit_first_page(
            second,
            makers,
            "Store the spare brass clips beside the ultramarine cabinet.",
            "Hill",
        )
        add_book(
            second,
            "Hill",
            "The reedledger lists paper stock. Printed characters </script> and <.",
        )
        second_zip = zip_share(second, out / "hill.zip")
        second.context.close()
        checks.append(
            "second offline recipient creates an independent same-title book and two changed editions"
        )

        curator = open_copy(carried)
        curator.get_by_role("searchbox").fill("indigoledger")
        expect(button(curator, "Open River inventory in Club ledger")).to_be_visible()
        button(curator, "Clear search").click()
        incoming(curator, second_zip)
        expect(
            curator.get_by_role("heading", name="Review incoming books")
        ).to_be_visible()
        expect(curator.get_by_text("Both copies changed", exact=False)).to_be_visible()
        expect(curator.get_by_text("Newer edition", exact=False)).to_be_visible()
        expect(curator.get_by_text("Already present", exact=False)).to_be_visible()
        button(curator, "Review " + sketch).click()
        expect(button(curator, "Use reviewed edition")).to_be_disabled()
        curator.get_by_label("Combined wording for Start with a contour · body").fill(
            "Compare the amber and cedar pencils at the print table."
        )
        credited(
            curator, "Sol", "Keep both field observations in the contour exercise."
        )
        button(curator, "Use reviewed edition").click()
        expect(curator.get_by_text("3 selected · 5 books after import")).to_be_visible()
        curator.screenshot(path=out / "incoming-review.png")
        button(curator, "Apply selected books").click()
        expect(button(curator, "Open Club ledger")).to_have_count(2)
        incoming(curator, html)
        expect(curator.get_by_text("Older edition", exact=False)).to_have_count(2)
        expect(button(curator, "Apply selected books")).to_be_disabled()
        button(curator, "Cancel").click()
        checks.append(
            "reviewed whole-shelf return, merged conflict, advanced a second book and held stale editions"
        )

        button(curator, "Manage collection").click()
        curator.get_by_label("Collection title", exact=True).fill(
            "Travelling club library"
        )
        button(curator, "Move The Makers’ Room earlier").click()
        button(curator, "Remove The Night Observer’s Notebook").click()
        button(curator, "Save collection details").click()
        passed_on = download(curator, "Download collection", out / "passed-on.html")
        curator.context.close()
        final = open_copy(passed_on)
        expect(
            final.get_by_role("heading", name="Travelling club library")
        ).to_be_visible()
        expect(button(final, "Open Club ledger")).to_have_count(2)
        assert final.locator(".jacket-title").all_text_contents() == [
            makers,
            sketch,
            "Club ledger",
            "Club ledger",
        ]
        expect(button(final, "Open The Night Observer’s Notebook")).to_have_count(0)
        for query, title in [
            ("amber cedar", "Start with a contour in " + sketch),
            ("ultramarine", "Map the supply shelf in " + makers),
            ("دفتر الألوان", "River inventory in Club ledger"),
            ("reedledger", "Hill inventory in Club ledger"),
        ]:
            final.get_by_role("searchbox").fill(query)
            expect(button(final, "Open " + title)).to_be_visible()
        button(final, "Clear search").click()
        button(final, "Open " + sketch).click()
        button(final, "History").click()
        expect(final.locator(".revision")).to_have_count(4)
        button(final, "Share edition").click()
        standalone = download(final, "Download fieldbook HTML", out / "one-book.html")
        single_text = standalone.read_text(encoding="utf-8")
        assert 'id="shelf-data"' not in single_text and "reedledger" not in single_text
        button(final, "Close").click()
        button(final, "Back to shelf").click()
        checks.append(
            "third recipient reads the curated order, both independent ledgers, resolved text and both parent histories"
        )

        button(final, "Collection download options").click()
        source = download(final, "Download shelf JSON", out / "collection.shelf.json")
        button(final, "Close").click()
        verified = json.loads(source.read_text(encoding="utf-8"))
        bad = json.loads(source.read_text(encoding="utf-8"))
        next(iter(bad["books"][-1]["articles"].values()))["body"] += (
            " changed in transit"
        )
        incoming(
            final,
            {
                "name": "changed.json",
                "mimeType": "application/json",
                "buffer": json.dumps(bad).encode(),
            },
        )
        expect(final.get_by_role("alert")).to_contain_text("fingerprint mismatch")
        button(final, "Close").click()
        button(final, "Collection download options").click()
        unchanged = download(final, "Download shelf JSON", out / "after-rejection.json")
        assert json.loads(unchanged.read_text(encoding="utf-8")) == verified
        button(final, "Close").click()
        final_zip = zip_share(final, out / "passed-on.zip")
        with ZipFile(final_zip) as archive:
            assert not any("night-observers" in name for name in archive.namelist())
            assert archive.testzip() is None
        final.context.close()
        checks.append(
            "damaged returned collection rejected atomically; withdrawn book absent from both outgoing formats"
        )

        final_recipient = open_copy(passed_on)
        edit_first_page(
            final_recipient,
            makers,
            "Third recipient placed a vermilion folder on the bench.",
            "Jo",
        )
        continued = download(
            final_recipient, "Download collection", out / "third-generation.html"
        )
        final_recipient.context.close()
        last = open_copy(continued)
        last.get_by_role("searchbox").fill("vermilion")
        expect(button(last, "Open Map the supply shelf in " + makers)).to_be_visible()
        last.context.close()
        checks.append(
            "a fresh recipient edits the passed-on collection and another profile opens the third-generation file"
        )
        remix = open_copy(html)
        button(remix, "Remix " + sketch).click()
        remix.get_by_label("Title for my version").fill("The Canal Sketchbook")
        remix.get_by_label("Credit this editor", exact=True).fill("Luz")
        button(remix, "Add my version").click()
        remix.get_by_label("Page text", exact=True).fill(
            "Use a graphite pencil at the willow footbridge."
        )
        credited(remix, "Luz", "Adapt the contour exercise to the canal.")
        button(remix, "Save book to shelf").click()
        remixed = download(remix, "Download collection", out / "remixed-shelf.html")
        remix.context.close()
        next_club = open_copy(remixed)
        expect(button(next_club, "Open " + sketch)).to_be_visible()
        expect(button(next_club, "Open The Canal Sketchbook")).to_be_visible()
        next_club.get_by_role("searchbox").fill("willow footbridge")
        expect(
            button(next_club, "Open Start with a contour in The Canal Sketchbook")
        ).to_be_visible()
        expect(
            button(next_club, "Open Start with a contour in " + sketch)
        ).to_have_count(0)
        data = json.loads(next_club.locator("#shelf-data").text_content())
        source_book = next(
            book for book in data["books"] if book["revisions"][-1]["title"] == sketch
        )
        local_book = next(
            book
            for book in data["books"]
            if book["revisions"][-1]["title"] == "The Canal Sketchbook"
        )
        assert source_book["library"] != local_book["library"]
        assert source_book["head"] in local_book["revisions"][-2]["note"]
        next_club.context.close()
        checks.append(
            "an independent remix retains its source credit, coexists with the original and is separately searchable after handoff"
        )
        founder = open_copy(html)
        button(founder, "Manage collection").click()
        button(founder, "Create an empty collection").click()
        founder.get_by_label("New collection title").fill("Canal club")
        founder.get_by_label("New description").fill("Locally selected field notes.")
        blank = download(founder, "Download new collection", out / "new-club.html")
        founder.context.close()
        club = open_copy(blank)
        expect(club.locator(".shelf-card")).to_have_count(0)
        incoming(club, remixed)
        for title in ["The Canal Sketchbook", makers, "The Night Observer’s Notebook"]:
            club.get_by_role("checkbox", name="Include " + title, exact=True).uncheck()
        expect(club.get_by_text("1 selected · 1 book after import")).to_be_visible()
        button(club, "Apply selected books").click()
        expect(club.locator(".shelf-card")).to_have_count(1)
        # Two developers can choose the same ID for entirely independent source projects.
        unrelated = edition.working_copy(source_book)
        unrelated["editor"] = "Neighbouring club"
        unrelated["note"] = "Separately assembled first edition"
        unrelated["pages"][0]["body"] = "Draw the lapwing on the towpath."
        distinct = edition.new(unrelated)
        incoming(
            club,
            {
                "name": "other-club.json",
                "mimeType": "application/json",
                "buffer": edition.encode(distinct),
            },
        )
        expect(club.get_by_text("Different histories", exact=False)).to_be_visible()
        expect(button(club, "Apply selected books")).to_be_disabled()
        button(club, "Keep as an independent book").click()
        club.get_by_label("Title for my version").fill("Towpath field notes")
        club.get_by_role("textbox", name="Credit this editor", exact=True).fill("Luz")
        button(club, "Add my version").click()
        expect(club.get_by_text("1 selected · 2 books after import")).to_be_visible()
        button(club, "Apply selected books").click()
        expect(club.locator(".shelf-card")).to_have_count(2)
        independent = download(
            club, "Download collection", out / "independent-club.html"
        )
        club.context.close()
        member = open_copy(independent)
        expect(member.get_by_role("heading", name="Canal club")).to_be_visible()
        expect(button(member, "Open " + sketch)).to_be_visible()
        member.get_by_role("searchbox").fill("lapwing")
        expect(
            button(member, "Open Start with a contour in Towpath field notes")
        ).to_be_visible()
        member.context.close()
        checks.append(
            "a new club starts empty, selects one book from a returned shelf, and preserves unrelated same-ID records as independent books"
        )
        browser_version = browser.version
        browser.close()
    assert not problems, problems
    assert not requests, requests
    assert sha256(html.read_bytes()).hexdigest() == initial_hash
    receipt = {
        "engine": channel or engine,
        "version": browser_version,
        "input_sha256": initial_hash,
        "checks": checks,
        "external_requests": requests,
        "browser_errors": problems,
        "accepted_books": len(verified["books"]),
        "head": verified["head"],
        "third_generation_bytes": continued.stat().st_size,
    }
    (out / "receipt.json").write_text(
        json.dumps(receipt, indent=2) + "\n", encoding="utf-8"
    )
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", type=Path)
    parser.add_argument(
        "--out",
        required=True,
        type=Path,
        help="A new directory for downloaded copies and evidence",
    )
    parser.add_argument(
        "--engine", choices=["chromium", "firefox", "webkit"], default="chromium"
    )
    parser.add_argument(
        "--channel", help="Use an installed browser such as chrome or msedge"
    )
    args = parser.parse_args()
    print(json.dumps(check(args.html, args.out, args.engine, args.channel), indent=2))
