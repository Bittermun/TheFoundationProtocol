"""The movable shelf, imported editions and developer project share one contract."""

import argparse
from copy import deepcopy
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZipFile

import pytest

from tfp_core_v4.fieldbook import cli, edition, shelf, shelf_cli


def run(*argv):
    parser = argparse.ArgumentParser()
    cli.commands(parser)
    return cli.run(parser.parse_args(["shelf", *map(str, argv)]))


def test_downloadable_starter_matches_source(tmp_path):
    """Compare members so different zlib versions can build the same kit."""
    starter = Path(__file__).resolve().parents[1] / "examples/fieldbook/Field-Club.zip"
    rebuilt = tmp_path / "rebuilt.zip"
    assert run("bundle", "--out", rebuilt) == 0
    with ZipFile(starter) as shipped, ZipFile(rebuilt) as expected:
        assert shipped.namelist() == expected.namelist()
        for name in expected.namelist():
            assert shipped.read(name) == expected.read(name), name


def test_print_workshop_and_movable_kit(tmp_path):
    path = tmp_path / "workshop.zip"
    assert run("bundle", "--starter", "print-workshop", "--out", path) == 0
    with ZipFile(path) as archive:
        archive.extractall(tmp_path)
    collection = shelf_cli.load(tmp_path / "shelf-manifest.json")
    quick, full, host = collection["books"]
    assert [len(edition.working_copy(b)["pages"]) for b in [quick, full, host]] == [
        17,
        17,
        6,
    ]
    assert quick["head"] in full["revisions"][1]["note"]
    before, after = [dict(b["revisions"][-1]["pages"]) for b in [quick, full]]
    assert set(before) == set(after)
    assert {k for k in before if before[k] != after[k]} == {
        "bench",
        "stop-rule",
        "poster-edges",
        "labels-edges",
        "ticket-edges",
    }
    assert shelf_cli.bundle(collection) == path.read_bytes()
    refused = tmp_path / "mixed.html"
    assert (
        run(
            "build",
            "--starter",
            "print-workshop",
            tmp_path / "books/book-quick-proof.html",
            "--out",
            refused,
        )
        == 1
    )
    assert not refused.exists()


def test_default_shelf_rebuilds_from_moved_manifest_and_single_file(tmp_path):
    packed = tmp_path / "kit.zip"
    assert run("bundle", "--out", packed) == 0
    moved = tmp_path / "renamed by receiver"
    with ZipFile(packed) as archive:
        assert archive.testzip() is None
        assert {"README.md", "LICENSE", "NOTICE", "fieldbook/shelf_app.js"} <= set(
            archive.namelist()
        )
        archive.extractall(moved)
    root = moved / "Open Shelf.html"
    project = moved / "shelf-manifest.json"
    collection = shelf.read(root)
    assert len(collection["books"]) == 3
    assert (
        sum(len(book["revisions"][-1]["pages"]) for book in collection["books"]) == 16
    )
    assert shelf_cli.load(project) == collection
    assert run("check", root) == 0
    for i, source in enumerate([root, project]):
        rebuilt = tmp_path / f"rebuilt-{i}.zip"
        assert run("bundle", "--from", source, "--out", rebuilt) == 0
        assert rebuilt.read_bytes() == packed.read_bytes()


@pytest.mark.parametrize("fault", ["missing", "duplicate", "outside", "tampered"])
def test_invalid_project_cannot_publish_a_partial_collection(tmp_path, fault):
    packed = tmp_path / "original.zip"
    assert run("bundle", "--out", packed) == 0
    with ZipFile(packed) as archive:
        archive.extractall(tmp_path)
    path = tmp_path / "shelf-manifest.json"
    project = json.loads(path.read_text(encoding="utf-8"))
    book_name = project["books"][0]
    if fault == "missing":
        (tmp_path / book_name).unlink()
    elif fault == "duplicate":
        project["books"].append(book_name)
    elif fault == "outside":
        project["books"][0] = "../outside.html"
    else:
        book = edition.read(tmp_path / book_name)
        next(iter(book["articles"].values()))["body"] += "unreviewed"
        project["books"][0] = "books/changed.json"
        (tmp_path / "books/changed.json").write_bytes(edition.encode(book))
    path.write_text(json.dumps(project), encoding="utf-8")
    target = tmp_path / "collection.html"
    assert run("build", "--from", path, "--out", target) == 1
    assert not target.exists()
    assert len(shelf.read(tmp_path / "Open Shelf.html")["books"]) == 3


def test_empty_and_literal_text_survive_html_and_full_kit(tmp_path):
    empty = shelf.create("club", "دفتر المكتبة", "Rebuild me", [])
    assert shelf.validate(empty) == empty
    book = edition.read(cli.STARTER)
    form = edition.working_copy(book)
    form["pages"][0]["body"] = "Literally </script> and <, café and دفتر."
    amended = edition.revise(book, edition.new(form))
    full = shelf.create("club", "A <club> shelf", "Local reading", [amended])
    with ZipFile(BytesIO(shelf_cli.bundle(full))) as archive:
        path = tmp_path / "portable.html"
        path.write_bytes(archive.read("Open Shelf.html"))
        assert shelf.read(path) == full
    changed = deepcopy(full)
    changed["title"] += "!"
    with pytest.raises(ValueError, match="fingerprint"):
        shelf.validate(changed)
    with pytest.raises(ValueError, match="64"):
        shelf.create("club", "Full", "Too many", [book] * 65)
