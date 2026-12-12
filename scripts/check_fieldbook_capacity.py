"""Generate 64 books with 2,048 pages, exercise actual storage limits, verify saved files independently."""

from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
from zipfile import ZipFile
import argparse
import json
from playwright.sync_api import sync_playwright, expect
from tfp_core_v4.fieldbook import cli, edition, shelf
from check_fieldbook_shelf import button, download, edit_first_page, zip_share


def make(i):
    pages = []
    for j in range(32):
        text = (
            "The recorder inspected numbered entries, pencilled a copy and shared a note with the club. "
            * 43
        )
        pages.append(
            dict(
                id="case-" + str(j),
                title=f"Record {j + 1}",
                section="Notes",
                body=text
                + (
                    f" Universal club record {i}:{j}."
                    if (i, j) != (63, 31)
                    else " ravenbramble دفتر المساء"
                ),
            )
        )
    return edition.new(
        dict(
            library="club-" + str(i),
            editor="Rin",
            title="Recorder " + str(i + 1),
            language="eng",
            summary="The club ledger.",
            note="Archive",
            pages=pages,
        )
    )


def check(out, channel):
    out.mkdir(exist_ok=False, parents=True)
    with TemporaryDirectory(prefix="large-shelf-") as tmp, sync_playwright() as driver:
        root = Path(tmp)
        source = root / "big.html"
        initial = shelf.create(
            "capacity", "Club archives", "All 64 volumes.", [make(i) for i in range(64)]
        )
        source.write_bytes(
            cli.render(None, cli._licenses(), collection=initial).encode()
        )
        report = dict(
            books=64,
            pages=2048,
            sourceBytes=source.stat().st_size,
            sourceShelf=initial["head"],
            profiles=[],
        )
        for engine in (channel, "firefox"):
            browser = (
                driver.firefox.launch()
                if engine == "firefox"
                else driver.chromium.launch(
                    channel=None if engine == "chromium" else engine
                )
            )
            data = dict(
                browser=engine,
                version=browser.version,
                errors=[],
                network=[],
                seconds={},
            )

            def openfile(src):
                c = browser.new_context(
                    offline=True, viewport={"width": 1280, "height": 820}
                )
                p = c.new_page()
                p.set_default_timeout(45000)
                p.on("pageerror", lambda err: data["errors"].append(str(err)))
                p.on(
                    "request",
                    lambda req: (
                        data["network"].append(req.url)
                        if req.url.startswith(("https:", "http:"))
                        else None
                    ),
                )
                p.on("dialog", lambda d: d.accept())
                p.goto(src.as_uri())
                p.locator("#shelf-search").wait_for()
                return p

            def mark(start, key):
                data["seconds"][key] = round(perf_counter() - start, 2)

            start = perf_counter()
            p = openfile(source)
            mark(start, "open")
            expect(p.locator(".jacket")).to_have_count(64)
            expect(p.locator(".shelf-facts")).to_contain_text("2048 pages")
            for name in ("Create a book", "Remix Recorder 1"):
                button(p, name).click()
                expect(p.locator("#shelf-panel-title")).to_have_text(
                    "This shelf is full"
                )
                button(p, "Close").click()
            start = perf_counter()
            p.locator("#shelf-search").fill("ravenbramble")
            expect(p.locator(".search-hit")).to_have_count(1)
            p.locator(".search-hit").click()
            expect(p.locator("article mark")).to_contain_text("ravenbramble")
            mark(start, "findLastPage")
            button(p, "Back to shelf").click()
            button(p, "Clear search").click()
            start = perf_counter()
            edit_first_page(p, "Recorder 1", "A local revision. sableoyster.", "River")
            mark(start, "edit")
            data["storageWarning"] = (
                "Tab recovery unavailable"
                in p.locator("#shelf-save-state").inner_text()
            )
            data["drafts"] = p.evaluate(
                "Object.keys(sessionStorage).filter(k=>k.startsWith('tfp-shelf-draft/')).length"
            )
            data["storedCharacters"] = p.evaluate(
                "Object.keys(sessionStorage).filter(k=>k.startsWith('tfp-shelf-draft/')).map(k=>sessionStorage.getItem(k).length)[0]"
            )
            assert not data["storageWarning"] and data["drafts"] == 1
            p.reload()
            p.locator("#shelf-search").wait_for()
            expect(p.locator("#shelf-save-state")).to_contain_text("Recovered")
            p.locator("#shelf-search").fill("sableoyster")
            expect(p.locator(".search-hit")).to_have_count(1)
            button(p, "Clear search").click()
            data["recoveredOnReload"] = True
            p.screenshot(path=out / (engine + "-capacity.png"))
            for kind in ["html", "zip"]:
                start = perf_counter()
                f = root / (engine + "." + kind)
                if kind == "html":
                    download(p, "Download collection", f)
                else:
                    zip_share(p, f)
                button(p, "Check saved file").click()
                p.get_by_label("Choose a saved collection").set_input_files(f)
                p.locator(".copy-result h3").wait_for()
                assert p.locator(".copy-result h3").inner_text() == "Exact copy", (
                    p.locator(".copy-result").inner_text()
                )
                button(p, "Close").click()
                mark(start, kind + "DownloadAndCheck")
                data[kind + "Bytes"] = f.stat().st_size
                if kind == "zip":
                    with ZipFile(f) as z:
                        assert z.testzip() is None
                        assert sum(n.startswith("books/") for n in z.namelist()) == 64
                        carried = root / (engine + "-carried.html")
                        carried.write_bytes(z.read("Open Shelf.html"))
                        assert (
                            carried.read_bytes()
                            == (root / (engine + ".html")).read_bytes()
                        )
            p.context.close()
            actual = shelf.read(carried)
            assert actual["books"][1:] == initial["books"][1:]
            assert actual["books"][0]["revisions"][-1]["parents"] == [
                initial["books"][0]["head"]
            ]
            data["carriedShelf"] = actual["head"]
            p = openfile(carried)
            for q in ("ravenbramble", "دفتر المساء", "sableoyster"):
                p.locator("#shelf-search").fill(q)
                expect(p.locator(".search-hit")).to_have_count(1)
            p.context.close()
            browser.close()
            assert not data["errors"] and not data["network"]
            print(data, flush=True)
            report["profiles"].append(data)
        assert len(set(p["carriedShelf"] for p in report["profiles"])) == 1
        (out / "capacity.json").write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument(
        "--channel", choices=("msedge", "chrome", "chromium"), default="msedge"
    )
    args = parser.parse_args()
    check(args.out, args.channel)
