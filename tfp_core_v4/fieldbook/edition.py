"""Fieldbook v1 content addresses and bounded, self-contained edition graphs."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re

FORMAT = "tfp-fieldbook/1"
MAX_BYTES = 8 * 1024 * 1024
MAX_BODY = 256 * 1024
TOKEN = re.compile(r"[a-z0-9][a-z0-9-]{0,63}\Z")
ARTICLE_FIELDS = {"title", "section", "body"}
META = ("title", "summary", "language")
REVISION_FIELDS = {"id", "parents", "editor", "note", *META, "pages"}
DATA_TAG = '<script id="fieldbook-data" type="application/json">'


def encode(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


def address(parts) -> str:
    return hashlib.sha256(encode(parts)).hexdigest()


def article_id(article) -> str:
    return address(["article", article["title"], article["section"], article["body"]])


def revision_id(library, rev) -> str:
    return address(["revision", library, rev["parents"], rev["editor"], rev["note"],
                    *(rev[key] for key in META), rev["pages"]])


def require(condition, message):
    if not condition:
        raise ValueError(message)


def fields(obj, keys):
    require(isinstance(obj, dict) and set(obj) == keys, "Unexpected or missing Fieldbook fields")


def short_text(value, limit, label):
    require(isinstance(value, str) and value.strip() and len(value) <= limit
            and not any(ord(c) < 32 for c in value), f"Invalid {label} (limit {limit} characters)")


def token(value):
    require(isinstance(value, str) and TOKEN.fullmatch(value), "Invalid library or page ID")


def validate(book):
    fields(book, {"format", "library", "head", "articles", "revisions"})
    require(book["format"] == FORMAT, "Unsupported Fieldbook format")
    token(book["library"])
    articles, revisions = book["articles"], book["revisions"]
    require(isinstance(articles, dict) and 1 <= len(articles) <= 2048, "Invalid article count")
    require(isinstance(revisions, list) and 1 <= len(revisions) <= 256, "Invalid revision count")
    require(len(encode(book)) <= MAX_BYTES, "Edition exceeds 8 MiB")
    for digest, article in articles.items():
        fields(article, ARTICLE_FIELDS)
        short_text(article["title"], 120, "page title")
        short_text(article["section"], 60, "section")
        body = article["body"]
        require(isinstance(body, str) and body.strip() and "\0" not in body
                and len(body.encode()) <= MAX_BODY, "Each page needs text within 256 KiB")
        require(article_id(article) == digest, "Article fingerprint mismatch")
    prior, used = {}, set()
    for rev in revisions:
        fields(rev, REVISION_FIELDS)
        parents = rev["parents"]
        require(isinstance(parents, list) and (1 if prior else 0) <= len(parents) <= (2 if prior else 0)
                and all(isinstance(p, str) and p in prior for p in parents)
                and len(set(parents)) == len(parents), "Invalid edition ancestry")
        for key, limit in (("title", 120), ("summary", 120), ("editor", 120), ("note", 240)):
            short_text(rev[key], limit, key)
        require(isinstance(rev["language"], str) and re.fullmatch(r"[a-z]{3}", rev["language"]),
                "Use a three-letter lowercase language code")
        pages = rev["pages"]
        require(isinstance(pages, list) and 1 <= len(pages) <= 32, "An edition needs 1 to 32 pages")
        ids = set()
        for pair in pages:
            require(isinstance(pair, list) and len(pair) == 2, "Invalid page reference")
            pid, digest = pair
            token(pid)
            require(pid not in ids and isinstance(digest, str) and digest in articles,
                    "Duplicate page ID or missing article")
            ids.add(pid)
            used.add(digest)
        key = revision_id(book["library"], rev)
        require(key == rev["id"] and key not in prior, "Edition fingerprint mismatch or duplicate")
        prior[key] = parents
    head = book["head"]
    require(head == revisions[-1]["id"], "Current edition does not match the last revision")
    tips = prior.keys() - {p for parents in prior.values() for p in parents}
    require(tips == {head} and used == articles.keys(), "Edition contains unreachable history")
    return book


def new(seed):
    fields(seed, {"library", "editor", "note", *META, "pages"})
    rev = {k: seed[k] for k in ("editor", "note", *META)}
    rev.update(parents=[], pages=[])
    articles = {}
    require(isinstance(seed["pages"], list) and 1 <= len(seed["pages"]) <= 32,
            "An edition needs 1 to 32 pages")
    for page in seed["pages"]:
        fields(page, {"id", *ARTICLE_FIELDS})
        article = {k: page[k] for k in ("title", "section", "body")}
        digest = article_id(article)
        articles[digest] = article
        rev["pages"].append([page["id"], digest])
    rev["id"] = revision_id(seed["library"], rev)
    return validate({"format": FORMAT, "library": seed["library"], "head": rev["id"],
                     "articles": articles, "revisions": [rev]})


def read(path: Path, *, working_copy_only=False):
    with path.open("rb") as handle:
        raw = handle.read(52 * 1024 * 1024 + 1)
    require(len(raw) <= 52 * 1024 * 1024, "Input exceeds 52 MiB")
    data = raw.decode("utf-8-sig")
    if data.lstrip().startswith("<"):
        start = data.find(DATA_TAG)
        end = data.find("</script>", start + len(DATA_TAG))
        require(start >= 0 and end >= 0, "This file does not contain a Fieldbook edition")
        data = data[start + len(DATA_TAG):end]
    parsed = json.loads(data)
    if isinstance(parsed, dict) and "format" in parsed:
        require(not working_copy_only, "Use an unpacked working copy with --parent to preserve history")
        return validate(parsed)
    return new(parsed)


def working_copy(book):
    rev = book["revisions"][-1]
    return {"library": book["library"], **{k: rev[k] for k in (*META, "editor", "note")},
            "pages": [{"id": pid, **book["articles"][digest]} for pid, digest in rev["pages"]]}


def revise(parent, source):
    require(parent["library"] == source["library"], "The working copy must keep its library ID")
    previous = parent["revisions"][-1]
    update = source["revisions"][-1].copy()
    require(any(update[k] != previous[k] for k in (*META, "pages")), "Make a change before saving an edition")
    update["parents"] = [parent["head"]]
    update["id"] = revision_id(parent["library"], update)
    articles = {digest: source["articles"][digest] for _, digest in update["pages"]}
    return validate({**parent, "head": update["id"], "articles": {**parent["articles"], **articles},
                     "revisions": [*parent["revisions"], update]})
