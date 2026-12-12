"""Check offline save, recovery and file comparison in independent browser profiles."""

import argparse
import json
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from check_fieldbook_shelf import (
    add_book,
    button,
    credited,
    download,
    edit_first_page,
    incoming,
    zip_share,
)
from tfp_core_v4.fieldbook import shelf


def check(source, out, engine, channel, workshop=None):
    out.mkdir(parents=True, exist_ok=False)
    initial = shelf.read(source)
    original_hash = sha256(source.read_bytes()).hexdigest()
    first_book = initial["books"][0]["revisions"][-1]["title"]
    attempts, network, errors, checks = [], [], [], []
    token = "bramblebicycle"

    def open_copy(path, storage=True, book=False):
        context = browser.new_context(
            offline=True, accept_downloads=True, viewport={"width": 390, "height": 844}
        )
        if not storage:
            context.add_init_script(
                "Object.defineProperty(window,'sessionStorage',"
                "{get(){throw new Error('Unavailable')}})"
            )
        page = context.new_page()
        page.set_default_timeout(8000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("dialog", lambda dialog: dialog.accept())
        page.on(
            "request",
            lambda req: (
                network.append(req.url)
                if req.url.startswith(("https:", "http:"))
                else None
            ),
        )
        page.goto(path.resolve().as_uri())
        expect(page.locator("#edit" if book else "#shelf-search")).to_be_visible()
        return page

    def drafts(page):
        return page.evaluate(
            "Object.keys(sessionStorage).filter(k=>k.startsWith('tfp-shelf-draft/')).length"
        )

    def warned(page):
        return page.evaluate(
            "() => !window.dispatchEvent(new Event('beforeunload', {cancelable:true}))"
        )

    def capture(page, name, width):
        page.set_viewport_size({"width": width, "height": 844})
        overflow = page.evaluate(
            """() => [document.documentElement,
                ...document.querySelectorAll('dialog[open],.copy-result,#shelf-save-state,#edition-save-state')]
                .filter(e=>e.scrollWidth > e.clientWidth+1)
                .map(e=>[e.tagName,e.className,e.scrollWidth,e.clientWidth])"""
        )
        assert not overflow, (name, overflow)
        page.screenshot(path=out / f"{name}-{width}.png")

    def compare(page, path, expected, via="Check a copy", detail=None, shot=None):
        button(page, via).click()
        page.get_by_label("Choose a saved collection").set_input_files(path)
        result = page.locator(".copy-result")
        expect(result.locator("h3")).to_have_text(expected)
        expect(result.locator(".copy-file")).to_have_text(path.name)
        assert "null" not in result.inner_text().splitlines()
        if detail:
            expect(result).to_contain_text(detail)
        attempts.append({"file": path.name, "result": result.inner_text()})
        if shot:
            capture(page, shot, 320)
            capture(page, shot, 1280)
            page.set_viewport_size({"width": 390, "height": 844})
        button(page, "Close").click()

    with sync_playwright() as driver:
        browser = getattr(driver, engine).launch(channel=channel)
        version = browser.version
        page = open_copy(source)
        bar = page.locator("#shelf-save-state")
        capture(page, "reading", 1280)
        capture(page, "reading", 390)
        if workshop:
            compare(page, workshop, "Shelf contents match")
            incoming(page, workshop)
            expect(page.locator(".import-row")).to_have_count(len(initial["books"]))
            expect(button(page, "Apply selected books")).to_be_disabled()
            button(page, "Close").click()
            checks.append("Workshop ZIP opens as a shelf for comparison and import.")
        edit_first_page(page, first_book, "My local copy contains " + token, "River")
        expect(bar).to_contain_text("Saved")
        assert drafts(page) == 1 and warned(page)
        # Cancel the actual download link click while still using the product UI.
        page.evaluate(
            """() => {
              window.blocked = 0;
              document.addEventListener('click', e=>{
                if (e.target.matches('a[download]')) {e.preventDefault(); window.blocked++}
              }, true);
            }"""
        )
        button(page, "Download collection").click()
        assert page.evaluate("window.blocked") == 1
        assert drafts(page) == 1 and warned(page)
        page.reload()
        expect(bar).to_contain_text("Recovered")
        page.locator("#shelf-search").fill(token)
        expect(page.locator(".search-hit")).to_have_count(1)
        button(page, "Clear search").click()
        twin = out / "same shelf different path.html"
        twin.write_bytes(source.read_bytes())
        page.goto(twin.resolve().as_uri())
        expect(page.locator("#shelf-search")).to_be_visible()
        expect(bar).to_be_hidden()
        page.goto(source.resolve().as_uri())
        expect(bar).to_contain_text("Recovered")
        checks.append(
            "Canceled download retained one draft and one search hit. A renamed duplicate opened clean."
        )
        add_book(page, "Nika", "A separate offlinerooster ledger.")
        saved = download(page, "Download collection", out / "renamed by recipient.html")
        assert drafts(page) == 1 and warned(page)
        capture(page, "requested", 390)
        compare(
            page,
            source,
            "Different collection versions",
            "Check saved file",
            "Newer in this tab",
            "older",
        )
        assert "Only in this tab" in attempts[-1]["result"]
        html = saved.read_text(encoding="utf-8")
        assert "Recovered this tab" not in html.split("<body>")[-1].split("<script")[0]
        start = html.index(shelf.TAG)
        cut = html.index("</script>", start) + len("</script>")
        incomplete = out / "no-reader.html"
        incomplete.write_bytes(html[:cut].encode("utf-8"))
        compare(page, incomplete, "Shelf contents match")
        changed = out / "mismatched.html"
        changed.write_bytes(html.replace(token, token + "x").encode("utf-8"))
        compare(page, changed, "Couldn’t check this file")
        different = out / "modified-reader.html"
        different.write_bytes(
            (html + "<script>window.unexpectedScript=1</script>").encode("utf-8")
        )
        compare(page, different, "Shelf contents match")
        assert not page.evaluate("!!window.unexpectedScript")
        assert drafts(page) == 1 and warned(page)
        checks.append(
            "Older, cut, damaged and altered files failed full verification and kept recovery."
        )
        button(page, "Collection download options").click()
        data = download(page, "Download shelf JSON", out / "source.shelf.json")
        button(page, "Close").click()
        compare(page, data, "Shelf contents match")
        assert drafts(page) == 1 and warned(page)
        compare(page, saved, "Exact copy", shot="confirmed")
        assert drafts(page) == 0 and not warned(page)
        assert len(shelf.read(saved)["books"]) == len(initial["books"]) + 1
        checks.append(
            "Source alone kept recovery. A byte-identical renamed file retired the warning."
        )
        page.reload()
        expect(bar).to_be_hidden()
        expect(button(page, "Open Club ledger")).to_have_count(0)
        compare(
            page, saved, "Different collection versions", detail="Newer in the file"
        )
        assert "Only in the file" in attempts[-1]["result"]
        button(page, "Check a copy").click()
        page.get_by_label("Choose a saved collection").set_input_files(saved)
        button(page, "Review returned books").click()
        expect(button(page, "Apply selected books")).to_be_enabled()
        button(page, "Cancel").click()
        assert not warned(page)
        expect(button(page, "Open Club ledger")).to_have_count(0)
        checks.append(
            "Reviewing and canceling the incoming editions left the shelf unchanged."
        )
        page.context.close()

        second = open_copy(saved)
        expect(second.locator("#shelf-save-state")).to_be_hidden()
        second.locator("#shelf-search").fill(token)
        expect(second.locator(".search-hit")).to_have_count(1)
        button(second, "Clear search").click()
        edit_first_page(second, "Club ledger", "Third handoff. Bluehawthorn.", "Kei")
        archive = zip_share(second, out / "changed.zip")
        with ZipFile(archive) as z:
            assert z.testzip() is None
            third_file = out / "new folder" / "copy.html"
            third_file.parent.mkdir()
            third_file.write_bytes(z.read("Open Shelf.html"))
            loose = out / "loose.html"
            loose.write_bytes(
                z.read(next(n for n in z.namelist() if n.startswith("books/")))
            )
            partial = out / "partial.zip"
            with ZipFile(partial, "w") as reduced:
                reduced.writestr("Open Shelf.html", third_file.read_bytes())
        compare(second, loose, "Couldn’t check this file", detail="whole collection")
        compare(second, partial, "Shelf contents match")
        assert drafts(second) == 1 and warned(second)
        compare(second, archive, "Exact copy", "Check saved file")
        assert drafts(second) == 0 and not warned(second)
        button(second, "Collection download options").click()
        project = download(second, "Download Markdown project", out / "project.zip")
        compare(second, project, "Exact copy", "Check saved file")
        second.context.close()
        third = open_copy(third_file)
        for term in ("bluehawthorn", token):
            third.locator("#shelf-search").fill(term)
            expect(third.locator(".search-hit")).to_have_count(1)
        third.context.close()
        checks.append(
            "Fresh profiles read both edits after HTML and ZIP handoffs. Markdown ZIP matched too."
        )

        single = open_copy(loose, book=True)
        button(single, "Edit edition").click()
        single.get_by_label("Page text", exact=True).fill("Recovered pondskater.")
        credited(single, "Amal", "Record the new observation.")
        single.evaluate(
            """() => document.addEventListener('click', e=>{
                if (e.target.matches('a[download]')) e.preventDefault()
            }, true)"""
        )
        button(single, "Save & download edition").click()
        expect(single.locator("#edition-save-state")).to_contain_text("Requested")
        assert warned(single)
        single.reload()
        expect(single.locator("#edition-save-state")).to_contain_text("Recovered")
        button(single, "Share edition").click()
        exported = download(
            single, "Download fieldbook HTML", out / "returned book.html"
        )
        button(single, "Close").click()
        button(single, "Check saved file").click()
        picker = single.get_by_label("Choose a saved book")
        picker.set_input_files(loose)
        expect(single.locator(".copy-result h3")).to_have_text("Different file")
        assert warned(single)
        picker.set_input_files(exported)
        expect(single.locator(".copy-result h3")).to_have_text("Exact copy")
        assert not warned(single)
        capture(single, "book", 320)
        button(single, "Close").click()
        single.context.close()
        owner = open_copy(third_file)
        incoming(owner, exported)
        button(owner, "Apply selected books").click()
        owner.locator("#shelf-search").fill("pondskater")
        expect(owner.locator(".search-hit")).to_have_count(1)
        owner.context.close()
        checks.append(
            "A loose book survived cancellation and reload, matched on retry and returned to a shelf."
        )

        denied = open_copy(source, storage=False)
        button(denied, "Edit " + first_book).click()
        denied.get_by_label("Page text", exact=True).fill("Unstored edits")
        expect(denied.locator("#draft-warning")).to_be_visible()
        button(denied, "Download collection").click()
        expect(denied.locator("#shelf-panel-title")).to_have_text(
            "Finish the open book"
        )
        button(denied, "Return to editor").click()
        credited(denied, "Terry", "Check the fallback when storage is disabled.")
        button(denied, "Save book to shelf").click()
        expect(denied.locator("#shelf-save-state")).to_contain_text(
            "Tab recovery unavailable"
        )
        portable = download(denied, "Download collection", out / "without-storage.html")
        assert warned(denied)
        capture(denied, "storage", 320)
        compare(denied, portable, "Exact copy", "Check saved file")
        assert not warned(denied)
        denied.context.close()

        full = open_copy(source)
        add_book(full, "Mac", "Try smaller storage")
        assert drafts(full) == 1
        full.evaluate(
            """() => {
                const save = Storage.prototype.setItem;
                Storage.prototype.setItem = function(key, value) {
                    if (key.startsWith("tfp-shelf-draft/")) throw new Error("Full");
                    return save.call(this, key, value);
                }
            }"""
        )
        edit_first_page(full, first_book, "No stale recovery", "Kim")
        expect(full.locator("#shelf-save-state")).to_contain_text(
            "Tab recovery unavailable"
        )
        assert drafts(full) == 0 and warned(full)
        full.context.close()
        checks.append(
            "Unavailable and full storage produced warnings and did not serve a stale draft."
        )
        browser.close()
    assert not network and not errors, (network, errors)
    assert sha256(source.read_bytes()).hexdigest() == original_hash
    result = {
        "engine": channel or engine,
        "version": version,
        "source_sha256": original_hash,
        "checks": checks,
        "files": attempts,
        "network": network,
        "errors": errors,
    }
    (out / "verification.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        f"{channel or engine} {version} passed {len(checks)} checks and {len(attempts)} file comparisons."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--engine", choices=("chromium", "firefox", "webkit"), default="chromium"
    )
    parser.add_argument("--channel")
    parser.add_argument("--workshop", type=Path)
    args = parser.parse_args()
    check(args.source, args.out, args.engine, args.channel, args.workshop)
