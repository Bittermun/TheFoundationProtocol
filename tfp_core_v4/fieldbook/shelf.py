"""Portable shelves use one ordered, fingerprinted manifest of complete editions."""

import json
from pathlib import Path

from . import edition

FORMAT = "tfp-fieldbook-shelf/1"
TAG = '<script id="shelf-data" type="application/json">'
MAX_BOOKS = 64
MAX_BYTES = 32 * 1024 * 1024
# Encoding '<' as a JSON escape can expand the embedded data sixfold.
MAX_FILE_BYTES = 6 * MAX_BYTES + 2 * 1024 * 1024


def fingerprint(shelf):
    return edition.address(
        [
            "shelf",
            shelf["collection"],
            shelf["title"],
            shelf["description"],
            [[book["library"], book["head"]] for book in shelf["books"]],
        ]
    )


def validate(shelf):
    edition.fields(
        shelf, {"format", "collection", "title", "description", "books", "head"}
    )
    edition.require(shelf["format"] == FORMAT, "Unsupported shelf format")
    edition.token(shelf["collection"])
    edition.short_text(shelf["title"], 120, "collection title")
    edition.short_text(shelf["description"], 240, "collection description")
    books = shelf["books"]
    edition.require(
        isinstance(books, list) and len(books) <= MAX_BOOKS,
        "A shelf holds up to 64 books",
    )
    edition.require(
        len(edition.encode(shelf)) <= MAX_BYTES,
        "A shelf holds up to 32 MiB of source data",
    )
    seen = set()
    for book in books:
        edition.validate(book)
        edition.require(book["library"] not in seen, "Duplicate book ID on the shelf")
        seen.add(book["library"])
    edition.require(shelf["head"] == fingerprint(shelf), "Shelf fingerprint mismatch")
    return shelf


def create(collection, title, description, books):
    shelf = dict(
        format=FORMAT,
        collection=collection,
        title=title,
        description=description,
        books=books,
    )
    shelf["head"] = fingerprint(shelf)
    return validate(shelf)


def read(path: Path):
    with path.open("rb") as stream:
        raw = stream.read(MAX_FILE_BYTES + 1)
    edition.require(len(raw) <= MAX_FILE_BYTES, "Shelf file is too large")
    text = raw.decode("utf-8-sig")
    if text.lstrip().startswith("<"):
        start = text.find(TAG)
        end = text.find("</script>", start + len(TAG))
        edition.require(
            start >= 0 and end >= 0, "This HTML does not contain an offline shelf"
        )
        text = text[start + len(TAG) : end]
    return validate(json.loads(text))
