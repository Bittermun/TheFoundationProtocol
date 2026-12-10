"""Release and history invariants shared by the browser, developer kit and station."""

from copy import deepcopy
import argparse
from io import BytesIO
import json
from zipfile import ZipFile

import pytest

from tfp_core_v4.fieldbook import cli, edition


def seed():
    return json.loads(cli.STARTER.read_text(encoding="utf-8"))


def test_kit_rebuilds_and_keeps_arbitrary_text(tmp_path):
    source = seed()
    source["pages"][0]["body"] = "Literal </script>, < and &. دفتر السماء 🌛"
    book = edition.new(source)
    bundle = cli.bundle(book)
    assert bundle == cli.bundle(book)
    path = tmp_path / "book.html"
    with ZipFile(BytesIO(bundle)) as archive:
        path.write_bytes(archive.read("Open Fieldbook.html"))
        assert {"LICENSE", "NOTICE", "working-copy.json", "fieldbook/book.js"} <= set(archive.namelist())
        assert json.loads(archive.read("working-copy.json")) == source
    assert edition.read(path) == book


def test_developer_edit_preserves_page_ids_and_history(tmp_path):
    base = edition.new(seed())
    form = edition.working_copy(base)
    form["editor"] = "Rin"
    form["note"] = "Move a reading and add a local observation."
    form["pages"].reverse()
    form["pages"][0]["body"] += "\nA local observation."
    update = edition.revise(base, edition.new(form))
    assert update["revisions"][-1]["parents"] == [base["head"]]
    assert update["revisions"][0] == base["revisions"][0]
    assert len(update["articles"]) == len(base["articles"]) + 1
    assert edition.working_copy(update) == form
    path = tmp_path / "archived.json"
    path.write_bytes(edition.encode(update))
    with pytest.raises(ValueError, match="unpacked"):
        edition.read(path, working_copy_only=True)
    with pytest.raises(ValueError, match="Make a change"):
        edition.revise(update, update)


@pytest.mark.parametrize("defect", ["article", "parent", "head", "duplicate", "unreachable"])
def test_malformed_history_fails_without_output(tmp_path, defect, capsys):
    book = edition.new(seed())
    if defect == "article":
        next(iter(book["articles"].values()))["body"] += "changed"
    elif defect == "parent":
        book["revisions"][0]["parents"].append(book["head"])
    elif defect == "head":
        book["head"] = "0" * 64
    elif defect == "duplicate":
        book["revisions"][0]["pages"].append(book["revisions"][0]["pages"][0])
    else:
        article = deepcopy(next(iter(book["articles"].values())))
        article["body"] += "old"
        book["articles"][edition.article_id(article)] = article
    source = tmp_path / "broken.json"
    source.write_bytes(edition.encode(book))
    output = tmp_path / "absent.html"
    parser = argparse.ArgumentParser()
    cli.commands(parser)
    assert cli.run(parser.parse_args(["build", str(source), "--out", str(output)])) == 1
    assert "Fieldbook:" in capsys.readouterr().err
    assert not output.exists()


def test_exclusive_publication(tmp_path):
    path = tmp_path / "edition.html"
    cli._publish(path, b"accepted")
    with pytest.raises(FileExistsError):
        cli._publish(path, b"other")
    assert path.read_bytes() == b"accepted"


def test_catalog_metadata_and_reader(tmp_path):
    from library_update_support import tools
    import subprocess
    programs = tools()
    from libzim.reader import Archive
    from libzim.search import Query, Searcher

    source = seed()
    source["title"] = "A long club notebook title with additional words to test the catalog card"
    form = tmp_path / "notes.json"
    form.write_bytes(edition.encode(source))
    output = tmp_path / "book.zim"
    parser = argparse.ArgumentParser()
    cli.commands(parser)
    args = parser.parse_args(["zim", str(form), "--out", str(output), "--date", "2026-12-10"])
    assert cli.run(args) == 0
    subprocess.run([str(programs["zimcheck"]), str(output)], check=True, capture_output=True, timeout=20)
    archive = Archive(output)
    contents = bytes(archive.get_entry_by_path("index.html").get_item().content).decode()
    assert source["title"] in contents and source["summary"] in contents
    assert archive.get_metadata("Name").decode() == "fieldbook_" + source["library"]
    assert list(Searcher(archive).search(Query().set_query("indentations")).getResults(0, 10)) == ["document-002.html"]
