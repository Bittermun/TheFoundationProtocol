# Fieldbook release and adoption plan

A club librarian should be able to hand someone one file at a meeting, get a useful change back the next week, and pass a combined edition to the whole club. A developer should be able to change that experience and hand out their own working editor. Fieldbook delivers both paths today. The larger opportunity is a network of locally maintained libraries whose editors can exchange editions whenever a connection or a physical handoff becomes available.

## What to hand someone

| Recipient | Give them | Successful first use |
| --- | --- | --- |
| Hobbyist | The standalone Fieldbook HTML | Find a relevant page, add a real note, credit themselves and hand back the downloaded edition. |
| Developer | The developer ZIP | Change the editor or starter content, rebuild locally, and give someone a copy that runs on another device. |
| Club editor | A common first edition and two returned files | Read the incoming changes, settle conflicting wording, preserve both contributors’ histories and distribute the combined file. |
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
| **2. Portable shelf for a club or school** | Build one offline index and a movable directory of complete books. Let a curator preview a candidate from another contributor, choose the version for their shelf, search across titles and page text, open a book, and export a working copy. Handle two unrelated books with the same title, a missing file, an incoming older edition, and two contributors who return different heads. Verify the entire shelf after copying it to another directory with networking disabled. |
| **3. Returning station** | A station sends its installed library IDs and accepted fingerprints. A publisher shows what the station will receive, prepares an update against the actual base, and offers a full or differential transfer through TFP. Exercise a missed edition, wrong publisher key, an interruption and a failed reader check. Record the bytes sent and time to the first requested article. |
| **4. Independent collections and distribution** | Two independently run groups maintain and exchange their own catalogs. Give the receiving editor a preview of proposed changes, original credits, and a way to withdraw a book from future editions. Measure whether a recipient begins a second collection and another person installs it. Provide ordinary ZIP and folder exports so these collections can travel on a drive, through a local server, or through a hosting provider the group chooses. |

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
