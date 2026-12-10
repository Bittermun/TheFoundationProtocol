"""Check a signed update from two Fieldbook ZIMs at a real local Kiwix reader."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
from urllib.request import urlopen

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from libzim.reader import Archive
from libzim.search import Query, Searcher

from tfp_core_v4.library_updates.kiwix import parse_xml, probe_reader


def cli(*args, success=True):
    command = [sys.executable, "-I", "-m", "tfp_core_v4.cli", *map(str, args)]
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", timeout=60)
    if success:
        result.check_returncode()
        return json.loads(result.stdout.splitlines()[-1])
    if result.returncode == 0:
        raise ValueError("Station accepted an update from an unpinned key")
    return result.stderr.strip()


def find_tool(name, directory):
    if directory:
        candidates = [p for p in directory.rglob("*") if p.is_file() and p.name in (name, name + ".exe")]
        if len(candidates) == 1:
            return str(candidates[0].resolve())
    found = shutil.which(name)
    if not found:
        raise ValueError(f"Install {name} or supply its tool directory")
    return found


def check(base, target, query, tools_dir):
    manage, serve, zimcheck = (find_tool(name, tools_dir) for name in ("kiwix-manage", "kiwix-serve", "zimcheck"))
    for zim in (base, target):
        subprocess.run([zimcheck, str(zim)], check=True, capture_output=True, timeout=60)
    archive = Archive(target)
    matches = list(Searcher(archive).search(Query().set_query(query)).getResults(0, 10))
    if len(matches) != 1:
        raise ValueError(f"Choose a query that identifies exactly one changed or new target article. Matches: {matches}")
    article = matches[0]
    truth = bytes(archive.get_entry_by_path(article).get_item().content)
    old = Archive(base)
    old_index = bytes(old.get_entry_by_path("index.html").get_item().content)
    if old.has_entry_by_path(article) and bytes(old.get_entry_by_path(article).get_item().content) == truth:
        raise ValueError("The selected article is identical in both editions")
    with tempfile.TemporaryDirectory(prefix="fieldbook-station-") as tmp:
        root = Path(tmp)
        previous = root / "previous.zim"
        shutil.copyfile(base, previous)
        key = Ed25519PrivateKey.generate()
        private = root / "publisher.key"
        private.write_bytes(key.private_bytes_raw())
        (root / "pinned.pub").write_bytes(key.public_key().public_bytes_raw())
        (root / "other.pub").write_bytes(Ed25519PrivateKey.generate().public_key().public_bytes_raw())
        release = root / "signed-update"
        cli("library-prepare", previous, target, "--library-id", "fieldbook", "--revision", 1,
            "--signing-key", private, "--out", release)
        catalog = root / "library.xml"
        subprocess.run([manage, str(catalog), "add", str(previous)], check=True, capture_output=True, timeout=15)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        url = f"http://127.0.0.1:{port}"
        config = {"library_id": "fieldbook", "archive_dir": "archives", "state_dir": "state",
                  "library_xml": catalog.name, "base_archive": previous.name, "trusted_public_key": "pinned.pub",
                  "kiwix_manage": manage, "zimcheck": zimcheck, "serve_base_url": url, "probe_article_path": article,
                  "command_timeout_seconds": 15, "current_edition_only": True}
        station = root / "station.json"
        station.write_text(json.dumps(config), encoding="utf-8")
        wrong = root / "other.json"
        wrong.write_text(json.dumps({**config, "trusted_public_key": "other.pub"}), encoding="utf-8")
        server = subprocess.Popen([serve, "--library", "--monitorLibrary", "--address=127.0.0.1",
                                   f"--port={port}", str(catalog)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            original = catalog.read_bytes()
            book_id = next(parse_xml(original).iter("book")).attrib["id"]
            probe_reader(url, previous, book_id, "index.html", 15, True)
            cli("library-activate", release, "--config", wrong, success=False)
            assert catalog.read_bytes() == original
            with urlopen(url + "/raw/previous/content/index.html", timeout=4) as response:
                assert response.read() == old_index
            accepted = cli("library-activate", release, "--config", station)
            assert accepted["status"] == "committed"
            archive_name = Path(accepted["target_path"]).stem
            with urlopen(f"{url}/raw/{archive_name}/content/{article}", timeout=4) as response:
                served = response.read()
            assert served == truth
            duplicate = cli("library-activate", release, "--config", station)
            assert duplicate["status"] == "duplicate"
            state = cli("library-status", "--config", station, "--json")
            assert state["revision"] == 1
        finally:
            server.terminate()
            try:
                server.wait(timeout=8)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait(timeout=8)
    return {"catalog_validation": "passed for both ZIMs", "wrong_key": "rejected, previous contents readable",
            "activation": accepted["status"], "duplicate": duplicate["status"], "query": query,
            "served_article": article, "article_sha256": sha256(served).hexdigest(), "served_bytes": len(served)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path)
    parser.add_argument("target", type=Path)
    parser.add_argument("--query", required=True)
    parser.add_argument("--tools-dir", type=Path)
    args = parser.parse_args()
    print(json.dumps(check(args.base.resolve(), args.target.resolve(), args.query, args.tools_dir), indent=2))
