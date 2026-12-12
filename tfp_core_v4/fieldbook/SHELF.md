# Fieldbook Shelf

Open **Open Shelf.html** in your browser. This one file contains every book, its edit history, the search index builder and the editors. You can pass it to someone on a drive or as a file attachment. For a ZIP handoff, extract it first.

## Read, change and pass it on

1. Search for a term that appears inside a page. Select the result to open that page. **Fieldbook Shelf** takes you back to the collection.
2. Choose **Edit book** on a cover, or **Edit edition** inside a book. Change the page, give yourself a credit, describe the change and choose **Save book to shelf**.
3. To add your own book, choose **Create a book**. Enter the book details and first page, or import Markdown or text files from the editor. Save it to the shelf. **Import books** also accepts an existing Fieldbook HTML, its JSON source, or another complete shelf.
4. Choose **Download collection**. Keep your editing tab open. Choose **Check saved file** and select the downloaded HTML, even if the browser renamed it. **Exact copy** confirms the entire file matches the download this tab generates.
5. Pass that HTML to the next person. It includes the updated shelf and editors. Reopen that file to continue editing it. Each recipient can repeat the entire process.

The original file on disk stays unchanged. The browser tries to keep unverified shelf edits across a reload in the same tab, even after a canceled download. Closing the tab can lose edits. Storage limits and browser settings can prevent recovery. The shelf warns you if it cannot store a change. A book’s **Share edition** control exports that one book.

## Check a copy

Choose **Check a copy** by the book count to compare a file with your open collection. This reads data locally and leaves your books untouched. It also works on returned files. You can check a downloaded sharing ZIP or Markdown project directly.

- **Exact copy** requires matching bytes throughout the HTML or ZIP, including its viewer and any extra files. This clears the tab recovery copy. It does not establish who made the original or test another device.
- **Shelf contents match** means that the embedded shelf has the same book editions, order, title and description. The reader or other files may differ. For example, a source JSON file, another browser’s ZIP, a Markdown folder with loose edits or a Garage workshop may have the same shelf. For an exact copy, download the HTML and check it. Use **Import books** to review loose Markdown changes.
- **Different collection versions** lists changed books and credits using stable book identities, even when titles repeat. Keep both files. Choose **Review returned books** to review incoming editions. The shelf changes only after **Apply selected books**. Shelf names and ordering are managed separately in **Manage collection**.

## Bring a Markdown collection

Choose **Import books**, then **Markdown folder or ZIP**. Select the folder containing your book folders, or a ZIP with the same layout. Enter your editor credit and review the incoming books. Each top-level folder becomes a book, each UTF-8 Markdown or text file becomes a page, and deeper folders supply section names. Files directly in the selected root form their own book. Longer books become ordered volumes of up to 32 pages. A folded metadata block retains source details for pages that start with front matter.

Use ordinary file links such as `[Soil reading](../Garden/soil.md)`. When the target file is present, the shelf connects the pages, including destinations in another book or volume. External URLs, images and unsupported targets stay as text. The review reports the source-file count, connected references and unresolved file links. The original files stay on disk.

## Work in your own text editor

1. Choose the arrow beside **Download collection**, then **Download Markdown project**. Extract it. **Open Markdown Project.html** opens the saved shelf. The `books/` folders contain Markdown you can edit with a text editor.
2. Change the first `#` heading to retitle a page. Keep the `__ID` at the end of existing folder and file names. Add a plain `.md` file for a new page or a sibling folder under `books/` for a new book. Omitted original pages stay in their book. Use the book editor for deliberate deletion or reordering.
3. Keep `fieldbook-base.shelf.json` with the project. Choose the whole extracted project in **Import books**, or zip its contents and choose that ZIP. A changed book becomes a child of the exported edition. Unchanged pages retain their identities. If another editor has changed the same book, use **Review both versions** to combine the changes.
4. Apply the reviewed books, then **Download collection** for the next reader. Export a new Markdown project when you want another editable folder based on the combined edition.

The developer kit also includes an optional local converter for Node 22 or later. It uses the same Markdown importer as the browser. From the extracted kit, these commands create a shelf from a folder, render the reader with Python, and export the files for another editor.

```sh
node fieldbook/markdown_cli.js import "Club notes" --editor "Ari" --out club.shelf.json
python -m fieldbook shelf build --from club.shelf.json --out Club.html
node fieldbook/markdown_cli.js export Club.html --out Club-Markdown.zip
```

**Compare books** opens the current editions side by side. Select two books to see changes in page text, section, title and reading order, plus pages that only one book contains. Pages are paired by their stable IDs, including after a remix. Expand a changed page to read the wording in both books. **Include unchanged pages** shows their shared material.

## Host the print workshop

The optional **Two-Clue Print Shop** starter includes two teaching editions and a host’s notebook. Choose **Quick proof** to call an adjustment after two edge readings. Choose **Full proof** to collect the middle reading first. The **Host’s notebook** contains the actual strip measurements, a screen-only version of the activity, the answer key and a blank first-handoff record. Each clue is linked to the next choice. The print control prints the open page.

```sh
python -m fieldbook shelf bundle --starter print-workshop --out Print-Shop-Kit.zip
```

Open **Compare books** and expand **Concert ticket — two edge readings** to find the difference. To teach it another way, remix one book, edit the stopping rule and link your own clue pages. Save it to the shelf and download the collection for the next leader.

Choose **Remix** on a book to keep the original and your own version side by side. Name your version, enter your editor credit and begin editing. The new book retains the full earlier history, records the source book ID and exact source edition, and receives a separate ID for future updates.

For a ZIP handoff, choose the arrow beside **Download collection**, then **Download sharing ZIP**. The ZIP contains the whole shelf, a movable project manifest and independently openable books. A recipient can extract it and open **Open Shelf.html**, or select the ZIP in another shelf’s import dialog to review its books. ZIP readers on older browsers may ask you to extract the HTML first.

## Review returned books

Import a returned shelf to bring several books across together. Review the list before applying it. A newer edition can advance a book already on the shelf. If two contributors edited from a common edition, choose **Review both versions**, inspect the incoming fields and resolve disagreements. Credit the combined edition and apply the selected books. An earlier edition cannot silently replace a later one. Books are matched by their stable library IDs, so two different books can share a title.

Books present only on your current shelf stay there during an import. To remove one from the next handoff, open **Manage collection**, remove it and save the details. Manage also changes the title, description and reading order. **Create an empty collection** downloads a separate shelf with a fresh identity.

## Rebuild the collection

The developer ZIP contains a complete shelf, independently openable books in `books/`, editable working copies in `working/`, an ordered project manifest, a license and the builder source. Python 3.11 or later can rebuild these files with the standard library. Run from the extracted kit.

```sh
python -m fieldbook shelf check "Open Shelf.html"
python -m fieldbook shelf build --from shelf-manifest.json --out Club.html
python -m fieldbook shelf bundle --from Club.html --out Club-kit.zip
```

For a content mod, edit a file in `working/`. Change its editor credit, change note and at least one page or book field. Build it against its parent, then replace the entry in the manifest with the new filename.

```sh
python -m fieldbook build working/book-night-observers-notebook.json --parent books/book-night-observers-notebook.html --out books/club-night.html
```

The manifest lists book paths in reading order. A moved project can be rebuilt from those files. A missing file, malformed edition or duplicate library ID stops the build before it publishes a shelf. To combine other books in a new collection, supply them explicitly.

```sh
python -m fieldbook shelf build first.html second.html --title "Club library" --description "Our local fieldbooks" --out Collection.html
```

For an editor mod, change `fieldbook/shelf.css` or `fieldbook/shelf_app.js` and rebuild. The recipient’s next collection download carries the modified shelf editor. Imported books contribute edition data to the receiving shelf. Its own installed editor runs that data. Keep an original standalone HTML if you also want that source’s customized editor.

## File format and limits

A shelf JSON uses `tfp-fieldbook-shelf/1`. It contains a collection ID, title, description, ordered list of full Fieldbook v1 graphs and a SHA-256 fingerprint of the collection metadata and ordered book identities and heads. Each book’s content and ancestry are independently verified. Titles and editor credits are supplied by their authors. A collection holds up to 64 books and 32 MiB of compact source, subject to the individual book limits in `fieldbook/GUIDE.md`. Edition history includes earlier text. Remove a whole book to leave all its history out of the next shelf.
