# The Foundation Protocol

The Foundation Protocol includes tools for storing and fetching content by hash,
searching local collections, and transferring content over offline links. The v4
CLI also supports signed library updates.

**[Download the offline Fieldbook starter ZIP](https://github.com/Bittermun/TheFoundationProtocol/raw/refs/heads/main/examples/fieldbook/Field-Club.zip)** · 3 books · 16 pages · editor and source included

Extract the ZIP and open **Open Shelf.html** in a browser. No setup or account is
needed to use the shelf. [Try a handoff](#try-a-handoff) or [modify the editor](tfp_core_v4/fieldbook/SHELF.md).

## Install the command-line tools

Requires Python 3.11 or later, as specified in pyproject.toml.

```sh
python -m pip install -e .
python -m tfp_core_v4.cli --help
python -m tfp_core_v4.cli visualize --port 8080
```

Open http://127.0.0.1:8080/ for the visualizer.

## Fieldbook

**Fieldbook Shelf** packs an entire searchable collection and its editors into
one HTML file. Open the file offline, search the text of every book, edit or
remix one, add another, then download the updated collection or a sharing ZIP.
The included shelf has 16 pages across three books. The
[shelf guide](tfp_core_v4/fieldbook/SHELF.md) covers returning contributors’
editions, folder builds and developer mods.

```sh
tfp fieldbook shelf build --out Fieldbook-Shelf.html
tfp fieldbook shelf bundle --out Fieldbook-Shelf-Developer-Kit.zip
tfp fieldbook shelf bundle --starter print-workshop --out Two-Clue-Print-Shop.zip
```

Build a portable library that a reader can open, edit, and pass on from their
browser. Two people can work offline from the same copy, compare their changes,
and save a combined edition with both authors in its history.

```sh
tfp fieldbook bundle --out Fieldbook.zip
```

Extract the ZIP and open **Open Fieldbook.html**. The ZIP includes the complete
editor source, the original observing notebook, and a standard-library Python
builder. Read the [Fieldbook guide](tfp_core_v4/fieldbook/GUIDE.md) for the
mod workflow and Kiwix export.
The [release and adoption plan](docs/fieldbook-release-plan.md) covers the
portable shelf, returning stations and the first outside club trial.

### Try a handoff

- [ ] Go offline and search the starter for **contour**. Open a result inside a book.
- [ ] Choose **Remix** on a cover and give the copy a name. Edit a page and save it to the shelf.
- [ ] Choose **Create a book** and put a distinctive phrase on its first page. Save that book too.
- [ ] Choose **Download collection**. Keep the tab open, choose **Check saved file** and select the downloaded HTML. Look for **Exact copy**.
- [ ] Open the downloaded file in another browser. Find the phrase and confirm the three originals, remix and new book are all there.
- [ ] Have the next reader make a change and send their download back. Review the returned books before combining edits.

The original file stays unchanged. Only pass along material you intend to share,
including earlier versions and editor credits. For a clean rebuild of the
[starter ZIP](examples/fieldbook/Field-Club.zip) use the shelf bundle command above.

## More guides

[Acoustic receiver setup](docs/device_to_phone_deployment.md) ·
[Library conversion and updates](docs/library-converter.md) ·
[Creator examples](docs/creator-preview.md) ·
[Signed builder example](docs/school-creator-chain.md)

Checks:

```sh
python -m pip install -e ".[test]"
python -m pytest
```
