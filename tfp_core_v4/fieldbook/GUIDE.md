# Fieldbook

Open **Open Fieldbook.html** in a desktop browser. Read the notebook, search its
pages, or choose **Edit edition**. Change a page, enter the name you want credited
and a change note, then choose **Save & download edition**. Keep this tab open,
choose **Check saved file** and select the downloaded HTML. **Exact copy**
confirms the file matches this tab’s download byte for byte. Send that file to
the next reader. They can edit it too. To include the book in a collection,
open the shelf and use **Import books**.

Choose **Start a blank book** on the contents page to build an independent
collection. Give it a title, summary, content language and first page. Group
pages into sections, arrange the reading order, and preview text before sharing.
**Import page files** in the editor brings in several UTF-8 Markdown or plain
text files at once. Each file becomes a page. A first-line `#` heading supplies
the page title when present.
On the first edit of an existing book, keep its library ID and history to make
future contributions easy to bring together.

Use **Link to a page** in the editor to connect a clue to a reading, an answer
to a debrief, or a chapter to a reference. Select a destination and write the
words your reader will see. **Preview page** lets you try the link inside the
current draft. The link follows its page ID through a rename, reorder or remix.
In a working copy, the equivalent Markdown is `[Read the result](#page/result)`.
The HTML reader displays a missing destination beside the link text. Use
**Print page** to print the current reading or an observation sheet.

## Work together offline

1. Give two people the same HTML. Each edits their own copy and saves an edition.
2. Open one returned file. Choose **Bring in changes** and select the other HTML
   or its exported source JSON.
3. Review the incoming changes. Independent edits combine automatically.
   When both people change the same field, the editor shows both versions and
   their shared original. Select a version or write combined wording for each
   disputed text field. Expand an independent change to see its contents.
4. Credit the person combining the books and save. The download contains both
   contributors’ histories. Give this copy to everyone for the next round.

**History** lets you download any earlier edition, including either side of a
merge. A downloaded edition is a durable file. The editor also attempts to
recover an unfinished draft or unchecked edition after reloading the same file
in the same tab. Browser settings and storage limits affect recovery. If a
download is canceled, use **Share edition** to download the HTML again.
After checking a copy, open that file to keep editing the new edition.

## Modify the product

The ZIP includes the complete HTML shell, styles, JavaScript, starter content,
and Python builder. Python 3.11 or newer can build and check HTML and ZIPs using
the standard library. Run these commands from the extracted ZIP directory.

```sh
python -m fieldbook check "Open Fieldbook.html"
python -m fieldbook build working-copy.json --parent edition.fieldbook.json --out my-edition.html
python -m fieldbook bundle my-edition.html --out my-fieldbook-kit.zip
```

Edit **working-copy.json** before the second command. Change the editor, note,
and at least one page or book field. Keep existing page IDs when changing text or
moving pages. Use distinct lowercase IDs such as `observing-site` for new pages.
To edit a later edition with developer tools, export it first.

```sh
python -m fieldbook unpack my-edition.html --out later-working-copy.json
```

Change the visual design in `fieldbook/style.css`, the controls in
`fieldbook/app.js`, and the edition and merge rules in `fieldbook/book.js`.
Rebuild from an existing HTML or source JSON to keep its history while updating
the editor. `fieldbook/starter.json` supplies the default for a build without
a source argument. Use a distinct library ID for an independent starter.
The bundled software and original example use the included Apache 2.0 license.
Include the license and notices with redistributions. Credit and permission for
additional content come from its contributors.

Every shared edition includes its preceding text and editor credits. Use a new
blank book with selected material when you need a fresh publication history.
Page and revision fingerprints detect mismatches in the contents. Credited names
are supplied by editors. For publisher authentication use TFP’s signed ZIM
delivery workflow.

## Publish to Kiwix

On a machine with this version of TFP and a compatible libzim installation,
export the current text and ordered pages to a searchable ZIM. The signed TFP
update tools can deliver this reading edition to an existing station.

```sh
python -m pip install ".[library]" libzim==3.13.0
tfp fieldbook zim my-edition.html --date 2026-12-10 --out observing.zim
```

The installation command runs from the TFP repository. Open the ZIM with Kiwix.
Keep the HTML or JSON alongside it for contributors who will edit or merge.
The Kiwix catalog uses a short title and description. The contents page keeps
their full wording, and the stable catalog name follows the Fieldbook library ID.
The repository’s [library guide](https://github.com/Bittermun/TheFoundationProtocol/blob/main/docs/library-converter.md)
covers publisher keys, signed updates, interrupted transfers and reader activation.

## Bring an existing collection

With TFP installed you can turn an existing field guide, directory CSV, runbook
JSON or Canvas Common Cartridge into an editable starting edition. The command
uses the same source adapters as TFP’s ZIM importer. This example uses the
runbook in the TFP repository.

```sh
tfp fieldbook import examples/library_source_kits/runbook.json --kit runbook --title "Club runbook" --summary "How we open and close the club room" --editor "Club librarian" --out club.html
```

Pass the imported HTML to contributors. The generated library ID and page IDs
travel with every descendant. Use the same first edition when inviting people
to work together.

## Format

A `tfp-fieldbook/1` source JSON contains a library ID, current revision fingerprint,
article dictionary and an ordered revision history. Each revision carries its
editor, change note, book metadata, zero to two parent fingerprints and an ordered
list of page IDs with article fingerprints. SHA-256 addresses the UTF-8 bytes of
compact JSON arrays. See `edition.py` and `book.js` for the two implementations.
The reader checks every reference and fingerprint and requires one connected
history with the advertised head. Identical articles share one stored copy.

An edition supports 1–32 pages, 256 KiB of UTF-8 per page body, 256 revisions,
2,048 distinct article versions and an 8 MiB compact source. The reader accepts
HTML and JSON files up to 52 MiB to allow escaped HTML content. A new book can
start a fresh history when a collection outgrows the edition envelope.
