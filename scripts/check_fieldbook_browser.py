"""Rehearse a two-contributor Fieldbook handoff in isolated offline browser profiles."""

import argparse
from collections import Counter
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def click(page, name):
    page.get_by_role("button", name=name, exact=True).click()


def download(page, label, target):
    with page.expect_download() as pending:
        click(page, label)
    pending.value.save_as(target)


def credit(page, author, note):
    page.get_by_label("Credit this editor", exact=True).fill(author)
    page.get_by_label("What changed?", exact=True).fill(note)


def check(source, output, engine, channel):
    output.mkdir(parents=True, exist_ok=False)
    problems, network, checkpoints = [], [], []
    with sync_playwright() as driver:
        browser = getattr(driver, engine).launch(channel=channel)

        def open_file(path, width=1152):
            context = browser.new_context(offline=True, viewport={"width": width, "height": 820})
            page = context.new_page()
            page.on("pageerror", lambda exc: problems.append(str(exc)))
            page.on("request", lambda request: network.append(request.url) if request.url.startswith(("http:", "https:")) else None)
            page.on("dialog", lambda dialog: dialog.accept())
            page.goto(path.resolve().as_uri())
            expect(page.get_by_role("button", name="Read first page")).to_be_visible()
            return page

        original = open_file(source)
        original.screenshot(path=output / "contents-desktop.png")
        search = original.get_by_role("searchbox")
        search.fill("indentations")
        expect(original.get_by_role("button", name="Pack a pocket kit")).to_be_visible()
        expect(original.get_by_role("button", name="Sketch three bright points")).to_have_count(0)
        search.fill("no-such-observation")
        expect(original.get_by_text("No pages match your search.")).to_be_visible()
        search.fill("")
        click(original, "Read first page")
        expect(original.get_by_role("article")).to_contain_text("horizon strip")
        checkpoints.append("read and search without a network")

        click(original, "Edit edition")
        original.get_by_label("Page text").fill("First observer measured from the library steps.")
        click(original, "Import page files")
        original.get_by_label("Page files", exact=True).set_input_files([
            {"name": "club-sketch.md", "mimeType": "text/markdown", "buffer": b"# Club sketch\nA pencil sketch of the courtyard."},
            {"name": "arabic.md", "mimeType": "text/markdown", "buffer": "# دفتر السماء\nملاحظات عن القمر.".encode()},
        ])
        expect(original.get_by_role("dialog")).to_have_count(0)
        credit(original, "Rin", "Add the club sketch and Arabic observation.")
        rin = output / "rin.html"
        download(original, "Save & download edition", rin)
        original.context.close()
        checkpoints.append("bulk Markdown import and first independent edition")

        other = open_file(source, width=390)
        other.screenshot(path=output / "contents-mobile.png")
        assert other.evaluate("document.documentElement.scrollWidth <= innerWidth")
        click(other, "Edit edition")
        other.get_by_label("Page text").fill("Second observer used the clock tower.")
        click(other, "Pack a pocket kit")
        other.get_by_label("Page text").fill("The shared pencil box contains a chart, paper and spare clips.")
        other.reload()
        expect(other.get_by_label("Page text")).to_have_value("The shared pencil box contains a chart, paper and spare clips.")
        click(other, "Add page")
        other.get_by_label("Page title", exact=True).fill("Harbor log")
        other.get_by_label("Section", exact=True).fill("Local sessions")
        other.get_by_label("Page text").fill("The harbor lantern was visible. Printed markup in our notes: </script> & <.")
        credit(other, "Omar", "Record the harbor session and update the kit.")
        omar = output / "omar.html"
        download(other, "Save & download edition", omar)
        other.context.close()
        checkpoints.append("independent narrow-screen edit, recovery and export")

        curator = open_file(rin)
        click(curator, "Bring in changes")
        curator.get_by_label("Incoming fieldbook").set_input_files(omar)
        expect(curator.get_by_role("heading", name="Review both editions")).to_be_visible()
        expect(curator.get_by_role("button", name="Combine & download")).to_be_disabled()
        curator.get_by_label("Combined wording for Draw the skyline · body").fill("We recorded the clock tower from the library steps.")
        credit(curator, "Sol", "Combine observations from both sites.")
        curator.screenshot(path=output / "merge-review.png")
        merged = output / "club-edition.html"
        download(curator, "Combine & download", merged)
        curator.context.close()
        checkpoints.append("conflict held until the editor resolves it")

        recipient = open_file(merged)
        search = recipient.get_by_role("searchbox")
        for query, title in [("clock tower", "Draw the skyline"), ("shared pencil box", "Pack a pocket kit"),
                             ("courtyard", "Club sketch"), ("القمر", "دفتر السماء"), ("harbor lantern", "Harbor log")]:
            search.fill(query)
            expect(recipient.get_by_role("button", name=title)).to_be_visible()
        recipient.get_by_role("button", name="Harbor log").click()
        expect(recipient.get_by_role("article")).to_contain_text("</script> & <.")
        click(recipient, "History")
        expect(recipient.locator(".revision")).to_have_count(4)
        with recipient.expect_download() as old_download:
            recipient.locator(".revision").last.get_by_role("button").click()
        ancestor = output / "earliest.html"
        old_download.value.save_as(ancestor)
        click(recipient, "Share edition")
        data = output / "club-edition.fieldbook.json"
        download(recipient, "Download source JSON", data)
        click(recipient, "Close")
        graph = json.loads(data.read_text(encoding="utf-8"))
        assert len(graph["revisions"][-1]["parents"]) == 2
        assert Counter(r["editor"] for r in graph["revisions"]) == Counter(["The Foundation Protocol", "Rin", "Omar", "Sol"])
        checkpoints.append("fresh recipient reads both branches, conflict resolution, literal text and Arabic")

        click(recipient, "Contents")
        click(recipient, "Bring in changes")
        recipient.get_by_label("Incoming fieldbook").set_input_files(omar)
        expect(recipient.get_by_role("heading", name="Already included")).to_be_visible()
        click(recipient, "Close")
        tampered = json.loads(data.read_text(encoding="utf-8"))
        next(iter(tampered["articles"].values()))["body"] += " changed in transit"
        click(recipient, "Bring in changes")
        recipient.get_by_label("Incoming fieldbook").set_input_files(
            {"name": "changed.json", "mimeType": "application/json", "buffer": json.dumps(tampered).encode()})
        expect(recipient.get_by_role("alert")).to_contain_text("fingerprint mismatch")
        click(recipient, "Close")
        recipient.context.close()
        checkpoints.append("duplicate and damaged file preserve the accepted edition")

        recovery = open_file(ancestor)
        click(recovery, "Bring in changes")
        recovery.get_by_label("Incoming fieldbook").set_input_files(data)
        expect(recovery.get_by_role("heading", name="Review newer edition")).to_be_visible()
        download(recovery, "Accept & download edition", output / "accepted.html")
        click(recovery, "Start a blank book")
        recovery.get_by_label("Book title", exact=True).fill("Workshop notes")
        recovery.get_by_label("Summary", exact=True).fill("A new book for the club tools.")
        recovery.get_by_label("Page title", exact=True).fill("Shelf list")
        recovery.get_by_label("Page text", exact=True).fill("The first shelf contains sketch pads.")
        credit(recovery, "Kim", "Open a separate workshop book.")
        download(recovery, "Save & download edition", output / "independent.html")
        click(recovery, "Bring in changes")
        recovery.get_by_label("Incoming fieldbook").set_input_files(data)
        expect(recovery.get_by_role("alert")).to_contain_text("different library IDs")
        recovery.context.close()
        checkpoints.append("historical restoration, forward update and independent new library")
        version = browser.version
        browser.close()
    assert not problems, problems
    assert not network, network
    result = {"browser": channel or engine, "version": version, "checkpoints": checkpoints,
              "external_requests": network, "browser_errors": problems, "final_head": graph["head"],
              "final_pages": len(graph["revisions"][-1]["pages"]), "revisions": len(graph["revisions"])}
    (output / "receipt.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", type=Path)
    parser.add_argument("--out", type=Path, required=True, help="New directory for returned editions and evidence")
    parser.add_argument("--engine", choices=["chromium", "firefox", "webkit"], default="chromium")
    parser.add_argument("--channel", help="For example, msedge for an installed Edge browser")
    args = parser.parse_args()
    print(json.dumps(check(args.html, args.out, args.engine, args.channel), indent=2))
