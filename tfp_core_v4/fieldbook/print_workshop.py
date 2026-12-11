"""Build the two related teaching editions and their host's notebook."""

import json
from pathlib import Path

from . import edition, shelf


def collection():
    path = Path(__file__).with_name("print-workshop.json")
    source = json.loads(path.read_text(encoding="utf-8"))
    quick_seed = source["quick"]
    quick = edition.new(quick_seed)
    lab_spec = source["lab"]
    # A remix has its own library ID. The first revision retains the original
    # contributor and the next one records the exact source edition.
    lab_seed = {**quick_seed, "library": lab_spec["library"]}
    parent = edition.new(lab_seed)
    fork = {
        **lab_seed,
        "title": lab_spec["title"],
        "editor": lab_spec["editor"],
        "note": f"Independent copy of {quick['library']} at {quick['head']}.",
    }
    credited = edition.revise(parent, edition.new(fork))
    replacements = lab_spec["page_bodies"]
    ids = {page["id"] for page in quick_seed["pages"]}
    edition.require(replacements.keys() <= ids, "Unknown workshop page to adapt")
    pages = [
        {**page, "body": replacements.get(page["id"], page["body"])}
        for page in quick_seed["pages"]
    ]
    lab = edition.revise(
        credited,
        edition.new(
            {
                **fork,
                "summary": lab_spec["summary"],
                "note": lab_spec["note"],
                "pages": pages,
            }
        ),
    )
    return shelf.create(
        source["collection"],
        source["title"],
        source["description"],
        [quick, lab, edition.new(source["host"])],
    )
