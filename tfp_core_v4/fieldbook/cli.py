"""Build, inspect and redistribute a portable Fieldbook."""

import argparse
from html import escape
from importlib import metadata
from io import BytesIO
import json
import os
from pathlib import Path
import re
import tempfile
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from . import edition

ASSETS = Path(__file__).resolve().parent
STARTER = ASSETS / "starter.json"
KIT_FILES = ("__init__.py", "__main__.py", "edition.py", "cli.py", "starter.json",
             "shell.html", "style.css", "book.js", "app.js", "GUIDE.md")


def _licenses():
    result = {}
    for name in ("LICENSE", "NOTICE"):
        options = [root / name for root in (ASSETS.parent, ASSETS.parent.parent)]
        for candidate in options:
            if candidate.is_file() and (candidate.parent / "fieldbook").is_dir():
                break
            if candidate.is_file() and (candidate.parent / "tfp_core_v4" / "fieldbook").is_dir():
                break
        else:
            dist = metadata.distribution("tfp")
            match = next((f for f in dist.files or () if f.name == name and ".dist-info/" in f.as_posix()), None)
            if match is None:
                raise ValueError(f"Missing Fieldbook distribution notice: {name}")
            candidate = Path(dist.locate_file(match))
        result[name] = candidate.read_text(encoding="utf-8")
    return result


def render(book, licenses):
    values = {
        "TITLE": escape(book["revisions"][-1]["title"]),
        "DATA": edition.encode(book).decode().replace("<", "\\u003c"),
        "LICENSE": escape(licenses["NOTICE"] + "\n" + licenses["LICENSE"]),
        "STYLE": (ASSETS / "style.css").read_text(encoding="utf-8"),
        "MODEL": (ASSETS / "book.js").read_text(encoding="utf-8"),
        "APP": (ASSETS / "app.js").read_text(encoding="utf-8"),
    }
    return re.sub(r"@@([A-Z]+)@@", lambda m: values[m[1]], (ASSETS / "shell.html").read_text(encoding="utf-8"))


def bundle(book):
    licenses = _licenses()
    members = {
        "Open Fieldbook.html": render(book, licenses),
        "edition.fieldbook.json": edition.encode(book).decode() + "\n",
        "working-copy.json": json.dumps(edition.working_copy(book), ensure_ascii=False, indent=2) + "\n",
        "README.md": (ASSETS / "GUIDE.md").read_text(encoding="utf-8"), **licenses,
    }
    for filename in KIT_FILES:
        members["fieldbook/" + filename] = (ASSETS / filename).read_text(encoding="utf-8")
    out = BytesIO()
    with ZipFile(out, "w") as archive:
        for filename, value in sorted(members.items()):
            info = ZipInfo(filename, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, value.encode("utf-8"), compress_type=ZIP_DEFLATED, compresslevel=9)
    return out.getvalue()


def _publish(path, data):
    # Publish a complete file exclusively. Windows rename also works on FAT USB drives.
    if path.exists():
        raise FileExistsError(f"Choose a new output filename: {path}")
    fd, staged = tempfile.mkstemp(prefix=".fieldbook-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        if os.name == "nt":
            os.rename(staged, path)
        else:
            os.link(staged, path)
    finally:
        Path(staged).unlink(missing_ok=True)


def commands(parser):
    sub = parser.add_subparsers(dest="fieldbook_action", required=True)
    ingest = sub.add_parser("import", help="Turn an existing TFP source kit into an editable HTML book")
    ingest.add_argument("source", type=Path)
    ingest.add_argument("--kit", choices=["canvas", "directory", "field-guide", "runbook"], required=True)
    ingest.add_argument("--title", required=True)
    ingest.add_argument("--editor", required=True)
    ingest.add_argument("--summary", required=True)
    ingest.add_argument("--section", default="Collection")
    ingest.add_argument("--language", default="eng")
    ingest.add_argument("--library", help="Stable library ID (default: a new ID)")
    ingest.add_argument("--out", type=Path, required=True)
    for action, help_text in (
        ("build", "Build a self-contained HTML edition"),
        ("bundle", "Build a redistributable editor and developer ZIP"),
        ("unpack", "Export the current edition as editable source"),
        ("check", "Verify article and edition history fingerprints"),
        ("zim", "Build the current reading edition for Kiwix"),
    ):
        cmd = sub.add_parser(action, help=help_text)
        cmd.add_argument("source", type=Path, nargs="?", default=STARTER,
                         help="Fieldbook HTML, source JSON, or a working copy (default: included notebook)")
        if action != "check":
            cmd.add_argument("--out", type=Path, required=True)
        if action in ("build", "bundle"):
            cmd.add_argument("--parent", type=Path, help="Base edition for an edited working copy")
        if action == "zim":
            cmd.add_argument("--date", required=True, help="Publication date, YYYY-MM-DD")
            cmd.add_argument("--publisher", help="Defaults to the current editor")


def run(args):
    try:
        action = args.fieldbook_action
        if action == "import":
            from tfp_core_v4.library_updates.source_kits import read_source_pages
            pages = read_source_pages(args.source, kit=args.kit, source_module=None)
            book = edition.new({"library": args.library or str(uuid4()), "title": args.title,
                                "editor": args.editor, "summary": args.summary, "language": args.language,
                                "note": f"Imported a {args.kit} collection.",
                                "pages": [{"id": f"page-{i}", "title": title, "section": args.section, "body": body}
                                          for i, (title, body) in enumerate(pages, 1)]})
        else:
            book = edition.read(args.source, working_copy_only=getattr(args, "parent", None) is not None)
        parent = getattr(args, "parent", None)
        if parent is not None:
            book = edition.revise(edition.read(parent), book)
        rev = book["revisions"][-1]
        result = {"head": book["head"], "library": book["library"], "title": rev["title"],
                  "pages": len(rev["pages"]), "revisions": len(book["revisions"])}
        if action != "check":
            expected = {"build": ".html", "import": ".html", "bundle": ".zip", "unpack": ".json", "zim": ".zim"}[action]
            edition.require(args.out.suffix.lower() == expected, f"Choose a new {expected} output")
            result["output"] = str(args.out)
        if action in ("build", "import"):
            _publish(args.out, render(book, _licenses()).encode())
        elif action == "bundle":
            _publish(args.out, bundle(book))
        elif action == "unpack":
            _publish(args.out, (json.dumps(edition.working_copy(book), ensure_ascii=False, indent=2) + "\n").encode())
        elif action == "zim":
            from tfp_core_v4.library_updates.converter import validate_library_metadata, write_library
            info = validate_library_metadata({"title": rev["title"], "description": rev["summary"],
                                              "creator": rev["editor"], "publisher": args.publisher or rev["editor"],
                                              "language": rev["language"], "date": args.date})
            pages = [book["articles"][digest] for _, digest in rev["pages"]]
            info["name"] = "fieldbook_" + book["library"]
            write_library(args.out, info, [(a["title"], a["section"] + "\n\n" + a["body"]) for a in pages])
        print(json.dumps(result, sort_keys=True))
        return 0
    except (OSError, ValueError, TypeError, KeyError, RuntimeError, ImportError, metadata.PackageNotFoundError) as exc:
        import sys
        print(f"Fieldbook: {exc}", file=sys.stderr)
        return 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands(parser)
    return run(parser.parse_args())
