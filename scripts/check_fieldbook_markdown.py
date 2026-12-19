"""Exercise a folder import, an external Markdown edit, a concurrent book revision and a third reader."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

from playwright.sync_api import expect, sync_playwright
from check_fieldbook_shelf import button, credited, download, zip_share
from tfp_core_v4.fieldbook import shelf, edition


def edited_project(src, out):
    with ZipFile(src) as first, ZipFile(out, "w", compression=ZIP_DEFLATED) as changed:
        assert first.testzip() is None
        for name in first.namelist():
            data = first.read(name)
            if name.startswith("books/") and name.endswith(".md"):
                text = data.decode()
                if text.startswith("# Check a proof\n"):
                    data = text.replace("# Check a proof\n","# Return the copperleaf proof\n",1).encode() + b"\nAdd a second ink reading."
                if text.startswith("# Supply count\n"):
                    continue  # A partial return cannot delete an existing page.
            changed.writestr("Moved workbench/" + name, data)
        changed.writestr("Moved workbench/books/Canal crew/credits.md", "# Canal handoff\n\nReturn the kingfisher card.")


def markdown_zip(page, dst):
    button(page,"Collection download options").click()
    return download(page,"Download Markdown project",dst)


def notes(page, folder=None, archive=None, who="River club"):
    button(page,"Import books").click()
    if folder:
        button(page,"Markdown folder or ZIP").click()
        page.get_by_label("Markdown folder",exact=True).set_input_files(folder)
    else:
        page.get_by_label("Book or shelf file",exact=True).set_input_files(archive)
    expect(page.get_by_role("heading",name="Import Markdown notes")).to_be_visible()
    credited(page,who,"Review the club's Markdown files.")
    button(page,"Review Markdown books").click()
    expect(page.get_by_role("heading",name="Review incoming books")).to_be_visible()


def check(source, out, engine, channel):
    out.mkdir(parents=True,exist_ok=False)
    initial = shelf.read(source)
    owners = {b["library"]: b for b in initial["books"]}
    initial_hash = sha256(source.read_bytes()).hexdigest()
    folder = out/"Club Binder"
    notes_data = {
        "Garden table/soil.md":"# Read the soil\n\nDark loam and flecks of mica.",
        "Print desk/blot.md":"---\narchive: skylark-card\n---\n\n# Check a proof\n\nCompare [the garden reading](../Garden%20table/soil.md) and [stock](notes/count.md).\n\n| Mark | Millimetres |\n|---|---:|\n| Rim | 3 |\n\n```text\nA literal [proposal](notes/count.md)\n\nThe code spans a blank line.\n```",
        "Print desk/notes/count.md":"# Supply count\n\nKeep two linen sheets.",
        "Print desk/card.png":"Non-page fixture.",
    }
    for name, text in notes_data.items():
        path=folder/name
        path.parent.mkdir(parents=True,exist_ok=True)
        path.write_bytes(text.encode())
    problems, network = [], []
    with sync_playwright() as pw:
        browser=getattr(pw,engine).launch(channel=channel)
        def opened(path, width=1150):
            ctx=browser.new_context(offline=True,viewport={"width":width,"height":835})
            p=ctx.new_page()
            p.on("pageerror",lambda err:problems.append(str(err)))
            p.on("request",lambda req:network.append(req.url) if req.url.startswith(("http:","https:")) else None)
            p.on("dialog",lambda d:d.accept())
            p.goto(path.resolve().as_uri())
            expect(button(p,"Download collection")).to_be_visible()
            return p

        source_page=opened(source)
        pristine=zip_share(source_page,out/"sharing.zip")
        with ZipFile(pristine) as z:
            assert z.testzip() is None
            z.extractall(out/"first handoff")
        moved=out/"first handoff"/"Open Shelf.html"
        assert shelf.read(moved)==initial
        pages_opened=link_count=cross_links=0
        for book in owners.values():
            for chart in edition.working_copy(book)["pages"]:
                source_page.goto(source.resolve().as_uri()+"#book/"+book["library"]+"/page/"+chart["id"])
                expect(source_page.locator("article h1")).to_have_text(chart["title"])
                expect(source_page.locator(".missing-link")).to_have_count(0)
                hrefs=source_page.locator("article .page-link").evaluate_all("links => links.map(a=>a.getAttribute('href'))")
                for href in hrefs:
                    _,lib,kind,pid=href.split("/")
                    assert kind=="page" and lib in owners and pid in dict(owners[lib]["revisions"][-1]["pages"]),href
                    link_count+=1
                    if lib != book["library"]:
                        cross_links += 1
                pages_opened+=1
        source_page.context.close()

        first=opened(moved)
        notes(first,folder=folder)
        expect(first.get_by_text("3 source files",exact=False)).to_be_visible()
        expect(first.get_by_text("2 linked references",exact=False)).to_be_visible()
        button(first,"Apply selected books").click()
        first.get_by_role("searchbox").fill("skylark-card")
        button(first,"Open Check a proof in Print desk").click()
        expect(first.locator("article details[open] mark")).to_have_text("skylark-card")
        expect(first.locator("article table th").first).to_have_text("Mark")
        expect(first.locator("article pre.reader-code")).to_contain_text("The code spans a blank line.")
        expect(first.locator("article pre.reader-code a")).to_have_count(0)
        first.get_by_role("link",name="the garden reading",exact=True).click()
        expect(first.locator("article h1")).to_have_text("Read the soil")
        first.go_back()
        expect(first.locator("article h1")).to_have_text("Check a proof")
        button(first,"Back to shelf").click()
        captured=download(first,"Download collection",out/"first-edition.html")
        current=shelf.read(captured)
        project=markdown_zip(first,out/"editable-project.zip")
        first.context.close()
        edited=out/"returned-project.zip"
        edited_project(project,edited)

        local=opened(captured)
        button(local,"Edit Print desk").click()
        local.get_by_text("Book details",exact=True).click()
        local.get_by_label("Summary",exact=True).fill("Use this summary at the local print table.")
        credited(local,"Ada","Keep our local teaching note.")
        button(local,"Save book to shelf").click()
        local_html=download(local,"Download collection",out/"local-edit.html")
        local.context.close()

        reviewer=opened(local_html)
        notes(reviewer,archive=edited,who="External notes editor")
        expect(reviewer.get_by_text("1 absent page retained from the base",exact=False)).to_be_visible()
        expect(reviewer.get_by_text("Both copies changed",exact=False)).to_be_visible()
        button(reviewer,"Review Print desk").click()
        credited(reviewer,"June","Combine the local summary with the returned Markdown proof.")
        button(reviewer,"Use reviewed edition").click()
        button(reviewer,"Apply selected books").click()
        onward=zip_share(reviewer,out/"onward.zip")
        reviewer.context.close()
        with ZipFile(onward) as z:
            assert z.testzip() is None
            z.extractall(out/"second handoff")
        received=out/"second handoff"/"Open Shelf.html"
        combined=shelf.read(received)
        assert len(combined["books"])==len(owners)+3
        assert all(b in combined["books"] for b in owners.values())
        print_book=next(b for b in combined["books"] if b["revisions"][-1]["title"]=="Print desk")
        last=print_book["revisions"][-1]
        assert last["summary"]=="Use this summary at the local print table." and len(last["parents"])==2
        assert {r["editor"] for r in print_book["revisions"] if r["id"] in last["parents"]}=={"Ada","External notes editor"}
        club=opened(received,450)
        search=club.get_by_role("searchbox")
        search.fill("kingfisher")
        expect(button(club,"Open Canal handoff in Canal crew")).to_be_visible()
        search.fill("linen sheets")
        expect(button(club,"Open Supply count in Print desk")).to_be_visible()
        search.fill("copperleaf")
        button(club,"Open Return the copperleaf proof in Print desk").click()
        club.get_by_role("link",name="the garden reading",exact=True).click()
        expect(club.locator("article h1")).to_have_text("Read the soil")
        club.context.close()
        assert not network and not problems,(network,problems)
        version=browser.version
        browser.close()
    assert sha256(source.read_bytes()).hexdigest()==initial_hash
    receipt={"browser":channel or engine,"version":version,"source_head":initial["head"],"base_pages_opened":pages_opened,
             "base_links_verified":link_count,"base_cross_book_links":cross_links,"books_before":len(owners),
             "books_after_folder_import":len(current["books"]),"books_after_return":len(combined["books"]),
             "merge_parents":last["parents"],"source_sha256":initial_hash,"external_requests":network,"page_errors":problems,
             "checks":["A directory creates two books and resolves same-book and cross-book file links.",
                       "Searching folded source metadata opens and highlights the match. Tables and code render.",
                       "A moved Markdown ZIP adds a book, updates an existing page and preserves an omitted page.",
                       "The recipient combines a concurrent local edit and a returned text edit with both parent editions.",
                       "A fresh offline reader on a narrow viewport finds the added book, retained page and live cross-book link."]}
    (out/"verification.json").write_text(json.dumps(receipt,indent=2),encoding="utf-8")
    print(json.dumps(receipt))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--engine",choices=("chromium","firefox","webkit"),default="chromium")
    parser.add_argument("--channel")
    args=parser.parse_args()
    check(args.source,args.out,args.engine,args.channel)
