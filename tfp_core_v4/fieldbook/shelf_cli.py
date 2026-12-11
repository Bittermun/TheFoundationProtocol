"""CLI and redistributable folder layout for a Fieldbook shelf."""

import json
from pathlib import Path
import re
from uuid import uuid4

from . import edition, shelf
from .cli import ASSETS, STARTER, _licenses, _publish, render, zip_kit

PROJECT = "tfp-fieldbook-shelf-project/1"
TITLE = "The Field Club Library"
DESCRIPTION = "Field notes for nights outdoors, sketch walks and the makers’ room. Take a book along or make this collection your own."


def from_project(path, project):
    edition.fields(project, {"format", "collection", "title", "description", "books"})
    files = project["books"]
    edition.require(
        isinstance(files, list) and len(files) <= shelf.MAX_BOOKS,
        "Invalid project book list",
    )
    books, used = [], 0
    for name in files:
        edition.require(
            isinstance(name, str)
            and re.fullmatch(
                r"books/[a-zA-Z0-9][a-zA-Z0-9._-]{0,160}\.(?:json|html)", name
            ),
            "Use a book filename under the project's books/ directory",
        )
        source = (path.parent / name).resolve()
        edition.require(
            source.is_relative_to(path.resolve().parent), "Book path leaves the project"
        )
        book = edition.read(source)
        books.append(book)
        used += len(edition.encode(book))
        edition.require(used <= shelf.MAX_BYTES, "Project exceeds 32 MiB")
    return shelf.create(
        project["collection"], project["title"], project["description"], books
    )


def load(path):
    if path.suffix.lower() == ".json" and path.stat().st_size <= 65536:
        value = json.loads(path.read_text(encoding="utf-8-sig"))
        if isinstance(value, dict) and value.get("format") == PROJECT:
            return from_project(path, value)
    return shelf.read(path)


def bundle(collection):
    licenses = _licenses()
    manifest = {k: collection[k] for k in ("collection", "title", "description")}
    manifest.update(format=PROJECT, books=[])
    members = {
        "Open Shelf.html": render(None, licenses, collection=collection),
        "README.md": (ASSETS / "SHELF.md").read_text(encoding="utf-8"),
        **licenses,
    }
    for book in collection["books"]:
        stem = "book-" + book["library"]
        filename = f"books/{stem}.html"
        manifest["books"].append(filename)
        members[filename] = render(book, licenses)
        members[f"working/{stem}.json"] = (
            json.dumps(edition.working_copy(book), ensure_ascii=False, indent=2) + "\n"
        )
    members["shelf-manifest.json"] = (
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    )
    return zip_kit(members)


def commands(parser):
    sub = parser.add_subparsers(dest="shelf_action", required=True)
    for action, help_text in (
        ("build", "Build one HTML containing the shelf, books and editor"),
        ("bundle", "Build a movable shelf with loose books and mod kit"),
    ):
        cmd = sub.add_parser(action, help=help_text)
        cmd.add_argument(
            "books",
            type=Path,
            nargs="*",
            help="Fieldbook HTML, source JSON or working copies",
        )
        cmd.add_argument(
            "--from",
            dest="source",
            type=Path,
            help="Existing shelf HTML, shelf JSON or project manifest",
        )
        cmd.add_argument("--title")
        cmd.add_argument(
            "--starter",
            choices=["field-club", "print-workshop"],
            help="Choose the included collection to build",
        )
        cmd.add_argument("--description")
        cmd.add_argument(
            "--id", dest="collection", help="Collection ID for a new shelf"
        )
        cmd.add_argument("--out", type=Path, required=True)
    check = sub.add_parser(
        "check", help="Verify the shelf manifest and every complete edition"
    )
    check.add_argument("source", type=Path)


def run(args):
    source = getattr(args, "source", None)
    if source:
        if getattr(args, "books", []) or any(
            getattr(args, k, None) is not None
            for k in ("collection", "title", "description", "starter")
        ):
            raise ValueError("Use either --from or new collection inputs")
        collection = load(source)
    elif getattr(args, "starter", None) == "print-workshop":
        from .print_workshop import collection as workshop_collection

        edition.require(
            not args.books, "Choose either a starter or explicit book files"
        )
        workshop = workshop_collection()
        collection = shelf.create(
            args.collection or workshop["collection"],
            args.title or workshop["title"],
            args.description or workshop["description"],
            workshop["books"],
        )
    else:
        edition.require(
            not (args.starter and args.books),
            "Choose either a starter or explicit book files",
        )
        edition.require(
            len(args.books) <= shelf.MAX_BOOKS, "A shelf holds up to 64 books"
        )
        if args.books:
            books = []
            used = 0
            for path in args.books:
                book = edition.read(path)
                used += len(edition.encode(book))
                edition.require(used <= shelf.MAX_BYTES, "Collection exceeds 32 MiB")
                books.append(book)
        else:
            books = [edition.read(STARTER)] + [
                edition.new(seed)
                for seed in json.loads(
                    (ASSETS / "shelf-starters.json").read_text(encoding="utf-8")
                )
            ]
        collection = shelf.create(
            args.collection or (str(uuid4()) if args.books else "field-club-library"),
            args.title or ("My field library" if args.books else TITLE),
            args.description
            or ("A collection of editable fieldbooks." if args.books else DESCRIPTION),
            books,
        )
    action = args.shelf_action
    if action != "check":
        suffix = ".zip" if action == "bundle" else ".html"
        edition.require(
            args.out.suffix.lower() == suffix, f"Choose a new {suffix} output"
        )
        data = (
            bundle(collection)
            if action == "bundle"
            else render(None, _licenses(), collection=collection).encode()
        )
        _publish(args.out, data)
    print(
        json.dumps(
            {
                "collection": collection["collection"],
                "head": collection["head"],
                "title": collection["title"],
                "books": len(collection["books"]),
                "pages": sum(
                    len(b["revisions"][-1]["pages"]) for b in collection["books"]
                ),
            }
        )
    )
    return 0
