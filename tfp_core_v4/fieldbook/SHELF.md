# Fieldbook Shelf

Open **Open Shelf.html** in your browser. This one file contains every book, its edit history, the search index builder and the editors. You can pass it to someone on a drive or as a file attachment. For a ZIP handoff, extract it first.

## Read, change and pass it on

1. Search for a term that appears inside a page. Select the result to open that page. **Fieldbook Shelf** takes you back to the collection.
2. Choose **Edit book** on a cover, or **Edit edition** inside a book. Change the page, give yourself a credit, describe the change and choose **Save book to shelf**.
3. To add your own book, choose **Create a book**. Enter the book details and first page, or import Markdown or text files from the editor. Save it to the shelf. **Import books** also accepts an existing Fieldbook HTML, its JSON source, or another complete shelf.
4. Choose **Download collection** and give the downloaded HTML to the next person. That file includes the updated shelf and editors. Each recipient can repeat the entire process.

The original on disk stays available. The browser attempts to keep unsaved shelf changes across a reload in the same tab. Browser storage limits vary. Download your collection to keep a durable copy. A book’s **Share edition** control exports that one book.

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
