# Fieldbook release and adoption plan

A club librarian should be able to hand someone one file at a meeting, get a useful change back the next week, and pass a combined edition to the whole club. A developer should be able to change that experience and hand out their own working editor. Fieldbook delivers both paths today. The larger opportunity is a network of locally maintained libraries whose editors can exchange editions whenever a connection or a physical handoff becomes available.

## What to hand someone

| Recipient | Give them | Successful first use |
| --- | --- | --- |
| Hobbyist | The sharing ZIP or the single shelf HTML | Open the collection, find a page across all the books, add a note or remix a book, then give the downloaded collection to another member. |
| Developer | The shelf developer ZIP | Change the editor or starter content, rebuild from the manifest, and give someone the complete modified shelf. |
| Club editor | A common shelf and two returned copies | Review the incoming books, settle conflicting wording, preserve both contributors’ histories and distribute the curated collection. |
| Library operator | The ZIM, or a signed update for an existing station | Open the requested article at the local Kiwix reader, then repeat after the upstream link goes away. |

Keep three product surfaces connected. The HTML is the reading and editing experience. The versioned JSON is the interchange format. The ZIM is the reading edition for a station. A stable page ID survives a rename or reorder. Each saved edition has a fingerprint and up to two parents. A publisher chooses separately when to sign a station release.

## Decisions borrowed from working products

| Practice | Fieldbook decision |
| --- | --- |
| TiddlyWiki gives users a downloadable starting copy and documents saving across browsers. [TiddlyWiki getting started](https://tiddlywiki.com/static/GettingStarted.html) | Ship the editor inside each HTML. Make saving produce a named file that a recipient can open with the network disabled. |
| Scratch encourages people to make a meaningful change and credit the creator when sharing a remix. [Scratch Foundation remix guide](https://resources.scratch.mit.edu/www/guides/en/ScratchLearningResource_CreateanAssetPack.pdf) | Give every edition an editor and a change note. Preserve both parent histories when people combine their work. |
| Hugging Face Spaces lets a visitor duplicate a working Space and run a copy under a new owner. [Hugging Face Spaces overview](https://huggingface.co/docs/hub/spaces-overview) | Ship the complete runnable artifact and its editable source. A developer can change the product, rebuild it and redistribute the editor without permission from a central service. |
| Steam Workshop supports curated submissions and leaves acceptance with the product’s curator. [Steam Workshop](https://partner.steamgames.com/doc/features/workshop) | Put a reviewable change in front of the club editor. Show the actual old and new wording and preserve the current edition until the curator saves. |
| Kiwix offers a catalog and readers for offline collections. [Kiwix catalog](https://get.kiwix.org/en/solutions/catalog/) | Use a searchable ZIM for established reading rooms. Build on the existing TFP publisher key, station catalog, transfer repair and reader probe. |

## Product milestones

| Milestone | Deliverable and acceptance |
| --- | --- |
| **1. Portable edition and mod kit** | Implemented. The recipient can search, edit, import Markdown, make a new book, merge independent editions, recover an earlier edition and rebuild the editor from a ZIP. Existing TFP source kits can seed a book. The acceptance run covers a fresh recipient, genuine file downloads, Unicode, conflicting text, a damaged file and a duplicate update. |
| **2. Portable shelf for a club or school** | Implemented. A single HTML carries the full collection and its editors. A recipient can search page text, edit, create an independent remix, add books and pass the collection on as HTML or a browser-made ZIP. The curator can combine returned books, review divergent versions, reorder the shelf or withdraw a book. A movable developer kit rebuilds from its ordered files and refuses a missing input. The offline rehearsal follows edits through three generations. |
| **3. Returning station** | A station sends its installed library IDs and accepted fingerprints. A publisher shows what the station will receive, prepares an update against the actual base, and offers a full or differential transfer through TFP. Exercise a missed edition, wrong publisher key, an interruption and a failed reader check. Record the bytes sent and time to the first requested article. |
| **4. Independent collections and distribution** | The shelf now ships the ZIP handoff, curator review, original credits, independent remixes and book withdrawal. The field milestone is for one club to pass its collection to a second club that edits it and distributes its own edition. Record which file each recipient actually opened, time and assistance to the first useful edit, and whether another person received the next edition. |

## First outside use

Recruit one club organizer with an existing packet of notes and one person who will use them at the next meeting. Ask the organizer to pick a real task, such as replacing an outdated observing-site description. Record how they do it with their current documents. Give the same material to the Fieldbook participant. Have a second participant edit from the same starting copy and ask the organizer to return a combined edition. Count who received a file, who opened it, who found the right page, whose change made it into the combined copy, and whether a subsequent reader could find it.

Record minutes and assistance separately for the first handoff, the repeat and the editor’s review. Keep every invitation and failed attempt in the denominator. Ask before collecting or redistributing any participant’s notes. If mail filtering blocks HTML, try the ZIP or a drive and record the extra steps. If mobile file previews interfere, record the device and application that actually opened the file.

Start distribution with an organizer who already sends a reading packet. Proposed paid work would cover converting existing collections or maintaining station catalogs. Before pricing it, measure staff time saved on a second update and ask who already owns that budget. A download count alone cannot establish paid demand.

## Verification and remaining evidence

From a checkout or installed wheel, build the ZIP with `tfp fieldbook bundle --out Fieldbook.zip`. Extract it and run the browser rehearsal against its HTML. The script writes the actual returned files, screenshots, and a receipt to a new directory.

```sh
python scripts/check_fieldbook_browser.py "unpacked/Open Fieldbook.html" --out handoff
tfp fieldbook zim "unpacked/Open Fieldbook.html" --date 2026-12-10 --out first.zim
tfp fieldbook zim handoff/club-edition.html --date 2026-12-10 --out combined.zim
python scripts/check_fieldbook_station.py first.zim combined.zim --query lantern
```

The station check uses the installed TFP wheel, libzim, kiwix-manage, kiwix-serve and zimcheck. It creates temporary keys and a temporary catalog. The browser rehearsal uses separate local profiles for each role. Physical device transfers, independent human adoption and willingness to pay still need an outside trial. A 390-pixel desktop browser run supplies layout evidence only.

For the collection handoff, run `python scripts/check_fieldbook_shelf.py Fieldbook-Shelf.html --out shelf-handoff`.
It exercises the standalone shelf and returned ZIPs through separate offline browser profiles,
including same-title books, conflicting edits, a damaged return, a withdrawn book and a further recipient’s edit.

For a canceled download and returned-file rehearsal, run the following from the repository root with the package and Playwright installed. Use a starter shelf or the five-book Garage shelf. When testing the Garage kit, add `--workshop Garage-Rule-Workshop.zip` to check that the complete workshop also imports as books.

```sh
python scripts/check_fieldbook_handoff.py Fieldbook-Shelf.html --channel msedge --out recovery-edge
python scripts/check_fieldbook_handoff.py Fieldbook-Shelf.html --engine firefox --out recovery-firefox
python scripts/check_fieldbook_capacity.py --channel msedge --out large-shelf
```

The checks use separate offline browser profiles and retain screenshots, downloaded fixtures and a JSON report. A successful comparison verifies a specific download. Recipient testing still requires another person to find a page, change it, and pass the result on unaided.

The capacity test uses both the selected Chromium browser and Firefox. It generates a 64-book, 2,048-page shelf with over eight million bytes of text. After editing one book, the tab must recover the change on reload, find the final page, and pass all books on via both HTML and ZIP. The size limit remains 32 MiB of shelf source. Recovery uses references for unchanged books and stores complete changed books. Very large edits can still exceed browser storage.
