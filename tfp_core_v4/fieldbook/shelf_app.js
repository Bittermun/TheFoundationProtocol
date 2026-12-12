/* SPDX-License-Identifier: Apache-2.0 */
"use strict";

async function openFieldbookShelf() {
  const F = Fieldbook,
    S = FieldbookShelf;
  const { el, btn, p, field } = FieldbookUI;
  const by = (id) => document.getElementById(id);
  const counted = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");
  const main = by("shelf-main"),
    dialog = by("shelf-panel"),
    body = by("shelf-panel-body");
  const original = await S.validate(JSON.parse(by("shelf-data").textContent));
  const recovery = FieldbookFiles.recovery("shelf", original.head);
  let shelf = original,
    verifiedHead = original.head,
    recoveryFailed = false,
    invalidRecovery = false,
    recovering = false;
  let route = "",
    active = "",
    query = "",
    filter = "",
    shown = 30;
  try {
    const draft = recovery.read();
    if (draft) {
      shelf = await S.restoreDraft(original, draft);
      recovering = true;
    }
  } catch {
    invalidRecovery = true;
  }
  let catalog = S.index(shelf.books);
  const editor = createFieldbookEditor({
    get collection() {
      return shelf.collection;
    },
    hasPage(library, id) {
      const target = shelf.books.find((b) => b.library === library);
      return !!target && F.head(target).pages.some(([page]) => page === id);
    },
    newBook: startBook,
    home: () => go("shelf"),
    navigate: (key) => go(active === "new" ? "new" : active + "/" + key),
    async acceptBook(next) {
      await changeShelf({ books: S.put(shelf.books, next) });
      query = "";
      filter = "";
      updateSaveState(
        "Saved “" + F.head(next).title + "” in this tab. Download the collection to keep your edits.",
      );
    },
  });
  function modal(title, ...nodes) {
    body.replaceChildren(
      el(
        "div",
        { class: "dialoghead" },
        el("h2", { id: "shelf-panel-title" }, title),
        btn("Close", () => dialog.close()),
      ),
      ...nodes,
    );
    if (!dialog.open) dialog.showModal();
  }
  function report(err) {
    const target = dialog.open ? body : main;
    target.querySelector(".shelf-error")?.remove();
    const note = el(
      "p",
      { class: "shelf-error error", role: "alert", tabindex: "-1" },
      err.message || String(err),
    );
    target.prepend(note);
    note.focus();
  }
  function updateSaveState(message = "", check = false) {
    const bar = by("shelf-save-state");
    const pending = shelf.head !== verifiedHead;
    bar.hidden = !pending && !message;
    bar.replaceChildren(
      el("span", {}, message || "This tab has changes. Download the collection to keep them."),
    );
    if (pending && recoveryFailed)
      bar.prepend(el("strong", {}, "Tab recovery unavailable. Keep this tab open until you check a file."));
    if (check) bar.append(btn("Check saved file", checkCopy));
  }
  function preserveChanges() {
    recoveryFailed = !recovery.keep(shelf.head === verifiedHead ? null : S.recoveryDraft(original, shelf));
  }
  async function changeShelf(changes, expected = shelf.head) {
    if (shelf.head !== expected)
      throw new Error("The collection changed while you were reviewing it. Open the review again.");
    const next = await S.revise(shelf, changes);
    if (shelf.head !== expected) throw new Error("The collection changed. Review your choice again.");
    shelf = next;
    catalog = S.index(shelf.books);
    if (filter && !shelf.books.some((b) => b.library === filter)) filter = "";
    preserveChanges();
    updateSaveState();
  }
  function readyToShare() {
    if (editor.hasDraft()) {
      modal(
        "Finish the open book",
        p("Save the book to the shelf to include your current edits."),
        el(
          "div",
          { class: "actions" },
          btn("Return to editor", () => {
            dialog.close();
            go(active === "new" ? "new" : active + "/edit");
          }),
        ),
      );
      return false;
    }
    return true;
  }
  function share() {
    if (!readyToShare()) return;
    requestCopy(FieldbookFiles.htmlBlob(shelf, true), ".html");
  }
  function requestCopy(blob, suffix) {
    const name = FieldbookFiles.filename(shelf, true) + suffix;
    FieldbookFiles.saveBlob(blob, name);
    // A browser can cancel or rename the download. Only checking an actual
    // file can retire the tab's recovery copy and navigation warning.
    updateSaveState("Requested “" + name + "”. Check the saved file before closing this tab.", true);
  }
  function makeArchive(copy, markdown, progress) {
    return markdown
      ? FieldbookZip.write(FieldbookMarkdown.entries(copy, FieldbookFiles.html(copy, true)), progress)
      : FieldbookZip.make(copy, progress);
  }
  function differences(comparison) {
    const labels = {
      tabOnly: "Only in this tab",
      fileOnly: "Only in the file",
      included: "Newer in this tab",
      advance: "Newer in the file",
      merge: "Both copies changed",
      incompatible: "Different histories",
    };
    const names = { collection: "Collection ID", title: "Shelf title", description: "Description" };
    const list = el("ul", { class: "copy-differences" });
    for (const key of comparison.metadata) list.append(el("li", {}, names[key] + " differs."));
    if (comparison.orderChanged) list.append(el("li", {}, "The shared books are in a different order."));
    for (const { kind, here, there } of comparison.books) {
      const item = el("li", {}, el("strong", {}, labels[kind]));
      for (const book of [here, there]) {
        if (!book) continue;
        const r = F.head(book);
        const label = here && there ? (book === here ? "Tab · " : "File · ") : "";
        item.append(
          p(label + r.title + " · " + book.head.slice(0, 10)),
          p(r.editor + " · " + r.note, "muted"),
        );
      }
      list.append(item);
    }
    return list;
  }
  function checkCopy() {
    if (!readyToShare()) return;
    const copy = shelf;
    const picker = FieldbookUI.copyPicker(
      "Choose a saved collection", ".html,.zip,.json",
      async (file, current, show) => {
        const zipped = /\.zip$/i.test(file.name);
        if (!zipped && file.size > S.maxFileBytes) throw new Error("This file exceeds the shelf input limit.");
        const entry = zipped && FieldbookZip.rootEdition(await FieldbookZip.open(file), true);
        if (zipped && !entry) throw new Error("Choose a shelf ZIP or its extracted collection HTML.");
        const raw = S.parseInput(entry ? await entry.read(S.maxFileBytes) : await file.text());
        if (raw?.format !== S.format) throw new Error("Choose the whole collection, including all its books.");
        const saved = await S.validate(raw);
        if (!current() || shelf !== copy) return;
        const comparison = S.compareShelves(copy, saved);
        const markdown = entry?.path === "Open Markdown Project.html";
        if (!comparison.same) {
          const summary = p("File edition " + saved.head.slice(0, 10) + ". Both copies are unchanged.");
          const review = btn("Review returned books", () => {
            if (shelf !== copy) return report(new Error("The shelf changed. Check the file again."));
            reviewBatch(saved.books, saved.title);
          });
          const actions = el("div", { class: "actions" });
          if (comparison.books.some((b) => b.there && b.kind !== "included")) actions.append(review);
          if (markdown) actions.append(btn("Review Markdown files", () => markdownImport(file)));
          show("different", "Different collection versions", summary, actions, differences(comparison));
          return;
        }
        let expected;
        if (entry?.path === "Open Shelf.html" || markdown) expected = await makeArchive(copy, markdown);
        else if (!zipped && /\.html$/i.test(file.name)) expected = FieldbookFiles.htmlBlob(copy, true);
        if (!expected || !(await FieldbookFiles.sameBytes(file, expected))) {
          let why = "The full file differs from a fresh download. Use Download collection and check the new HTML.";
          if (entry?.path === "Garage-Library.html")
            why = "The workshop contains this shelf. This check covers the books only. Open the rule review separately.";
          else if (/\.json$/i.test(file.name))
            why = "This source file contains the books. Use Download collection for a copy with the reader and editor.";
          else if (markdown)
            why = "The saved shelf matches. The ZIP differs. Review the loose Markdown files for new edits.";
          show("partial", "Shelf contents match", p(why),
            markdown ? btn("Review Markdown files", () => markdownImport(file)) : null);
          return;
        }
        if (!current() || shelf !== copy) return;
        verifiedHead = copy.head;
        preserveChanges();
        updateSaveState("Checked “" + file.name + "”. Open that copy to continue with this edition.");
        show("exact", "Exact copy",
          p("The entire file matches this tab’s download byte for byte."),
          p(entry ? "Extract the ZIP and open " + entry.path + " to continue." :
            "Open this HTML to continue, or pass it on as the whole collection."));
      },
    );
    modal(
      "Check a copy",
      p(copy.title + " · " + counted(copy.books.length, "book") + " · " + copy.head.slice(0, 10), "copy-edition"),
      p("Compare an HTML, ZIP or JSON file with this tab. The file stays on this device."),
      picker,
    );
  }
  function shareOptions() {
    if (!readyToShare()) return;
    const status = p("The ZIP includes the entire shelf and separate copies of each book.", "muted");
    status.setAttribute("role", "status");
    function archiveButton(label, markdown) {
      const action = btn(
        label,
        async () => {
          action.disabled = true;
          const copy = shelf;
          try {
            const progress = (path) => {
              if (!dialog.open || !action.isConnected) throw new Error("Download canceled.");
              status.textContent = "Packing " + path;
            };
            const blob = await makeArchive(copy, markdown, progress);
            if (!dialog.open || !action.isConnected || copy !== shelf) return;
            requestCopy(blob, markdown ? "-markdown.zip" : ".zip");
            dialog.close();
          } catch (e) {
            if (dialog.open && action.isConnected) report(e);
          } finally {
            action.disabled = false;
          }
        },
        { class: markdown ? "" : "primary" },
      );
      return action;
    }
    modal(
      "Share the collection",
      p(shelf.title, "chapter-title"),
      status,
      el(
        "div",
        { class: "actions" },
        archiveButton("Download sharing ZIP", false),
        archiveButton("Download Markdown project", true),
        btn("Download HTML", () => {
          dialog.close();
          share();
        }),
        btn("Download shelf JSON", () => FieldbookFiles.download(shelf, { shelf: true, source: true })),
      ),
    );
  }
  function focusMain() {
    const target = active ? by("main") : main;
    target.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function renderRoute(key) {
    const parts = key.split("/");
    const book = parts[0] === "book" ? shelf.books.find((b) => b.library === parts[1]) : null;
    const next = key === "new" ? "new" : book ? "book/" + book.library : "";
    if (next !== active && active && !editor.leave()) return false;
    active = next;
    route = key;
    main.hidden = !!active;
    by("shelf-footer").hidden = !!active;
    by("book-workspace").hidden = !active;
    by("shelf-skip").textContent = active ? "Skip to book" : "Skip to collection";
    by("shelf-manage").hidden = !!active;
    if (active) {
      editor.display(book, active === "new" ? "edit" : parts.slice(2).join("/") || "contents");
      document.title = (book ? F.head(book).title : "New book") + " · " + shelf.title;
    } else {
      document.title = shelf.title + " · Fieldbook Shelf";
      showShelf();
      if (parts[0] === "book") report(new Error("This book is absent from this collection."));
    }
    return true;
  }
  function go(key) {
    if (!renderRoute(key)) return;
    if (location.hash !== "#" + key) history.pushState(null, "", "#" + key);
    focusMain();
  }
  function roomForBook() {
    if (shelf.books.length < S.maxBooks) return true;
    modal("This shelf is full",
      p("All 64 spaces are in use. You can still edit existing books or import updates."),
      p("Download and check the whole collection first. Then use Manage collection to make room or start an empty shelf."),
      el("div", { class: "actions" }, btn("Manage collection", manage)));
    return false;
  }
  function startBook() {
    if (roomForBook()) go("new");
  }
  const bookRoute = (book, key = "contents") => "book/" + book.library + "/" + key;
  function cover(book, i) {
    const rev = F.head(book);
    const language = rev.language === "und" ? "" : " · " + rev.language.toUpperCase();
    return el(
      "article",
      { class: "shelf-card", "data-library": book.library },
      btn("", () => go(bookRoute(book)), {
        class: "jacket palette-" + (i % 5),
        "aria-label": "Open " + rev.title,
      }),
      p(rev.summary, "cover-summary"),
      el(
        "div",
        { class: "card-tools" },
        p(counted(rev.pages.length, "page") + language, "mini"),
        el(
          "div",
          { class: "actions" },
          btn("Edit book", () => go(bookRoute(book, "edit")), {
            class: "link",
            "aria-label": "Edit " + rev.title,
          }),
          btn(
            "Remix",
            () =>
              roomForBook() && copyDialog(book, async (copy) => {
                await changeShelf({ books: S.put(shelf.books, copy) });
                query = "";
                filter = "";
                dialog.close();
                go(bookRoute(copy, "edit"));
              }),
            { class: "link", "aria-label": "Remix " + rev.title },
          ),
        ),
      ),
    );
  }
  function copyDialog(book, accept, cancel = () => dialog.close()) {
    const old = F.head(book);
    let title = [...old.title].slice(0, 103).join("") + " · my edition",
      editorName = "";
    const add = btn(
      "Add my version",
      async () => {
        add.disabled = true;
        try {
          await accept(await F.independentCopy(book, title.trim(), editorName.trim()));
        } catch (e) {
          report(e);
        } finally {
          add.disabled = false;
        }
      },
      { class: "primary" },
    );
    modal(
      "Remix as a new book",
      p(
        "Your version keeps the source’s authors and history. It gets its own book ID, so both versions can sit on the shelf.",
      ),
      field(
        "Title for my version",
        title,
        (v) => {
          title = v;
        },
        { maxlength: 120 },
      ),
      field(
        "Credit this editor",
        editorName,
        (v) => {
          editorName = v;
        },
        { maxlength: 120 },
      ),
      el("div", { class: "actions" }, add, btn("Cancel", cancel)),
    );
  }
  function openHit(hit) {
    go(bookRoute(hit.book, hit.page ? "page/" + hit.page.id : "contents"));
    if (!hit.page || !query.trim()) return;
    const article = by("main").querySelector("article");
    if (!article) return;
    const source = article.querySelector(".prose");
    const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = S.locate(node.data, query);
      if (!range) continue;
      const matched = node.splitText(range[0]);
      matched.splitText(range[1] - range[0]);
      const mark = el("mark", { class: "shelf-found" }, matched.data);
      matched.replaceWith(mark);
      for (let parent = mark.parentElement; parent; parent = parent.parentElement) {
        if (parent.tagName === "DETAILS") parent.open = true;
      }
      mark.scrollIntoView({ block: "center" });
      break;
    }
  }
  function showShelf() {
    const cards = el("div", { class: "bookcase" });
    const counts = new Map();
    for (const b of shelf.books) counts.set(F.head(b).title, (counts.get(F.head(b).title) || 0) + 1);
    shelf.books.forEach((b, i) => {
      const card = cover(b, i),
        rev = F.head(b),
        jacket = card.querySelector("button");
      jacket.append(
        el("span", { class: "jacket-pattern", "aria-hidden": "true" }),
        el("span", { class: "jacket-by", dir: "auto" }, rev.editor),
        el("span", { class: "jacket-title", dir: "auto" }, rev.title),
      );
      if (counts.get(rev.title) > 1) card.append(p(b.library, "id book-identifier"));
      cards.append(card);
    });
    const search = el("input", {
      type: "search",
      id: "shelf-search",
      "aria-label": "Search the collection",
      placeholder: "Search books and pages",
      value: query,
    });
    const scope = el(
      "select",
      { "aria-label": "Limit search to a book" },
      el("option", { value: "" }, "All books"),
      shelf.books.map((b) =>
        el(
          "option",
          { value: b.library },
          F.head(b).title + (counts.get(F.head(b).title) > 1 ? " · " + b.library : ""),
        ),
      ),
    );
    scope.value = filter;
    const matches = el("section", { class: "shelf-matches" }),
      summary = el("p", { class: "mini", role: "status" }),
      results = el("div");
    const list = el(
      "section",
      { class: "shelf-list" },
      el(
        "div",
        { class: "section-heading" },
        el("h2", {}, "On the shelf"),
        el(
          "div",
          { class: "actions" },
          shelf.books.length > 1 ? btn("Compare books", compareBooks) : null,
          btn("Create a book", startBook),
          btn("Import books", startImport, { class: "primary" }),
        ),
      ),
      shelf.books.length === S.maxBooks
        ? p("All 64 book spaces are in use. You can edit existing books or import updates.", "info")
        : null,
      cards,
    );
    if (!shelf.books.length)
      list.append(p("Your shelf is empty. Create a book or import one to start the collection.", "empty"));
    function update() {
      const searching = !!query.trim() || !!filter;
      main.classList.toggle("has-results", searching);
      matches.hidden = !searching;
      list.hidden = searching;
      if (!searching) return;
      const hits = query.trim()
        ? S.search(catalog, query, filter)
        : shelf.books.filter((b) => b.library === filter).map((book) => ({ book }));
      summary.textContent = hits.length + " " + (hits.length === 1 ? "result" : "results");
      results.replaceChildren(
        ...hits.slice(0, shown).map((hit) => {
          const rev = F.head(hit.book);
          const label = hit.page ? hit.page.article.title : rev.title;
          const b = btn("", () => openHit(hit), {
            class: "search-hit",
            "aria-label": "Open " + label + (hit.page ? " in " + rev.title : ""),
          });
          const detail = hit.page ? rev.title + " · " + hit.page.article.section : "Book · " + rev.editor;
          const snippet = hit.snippet || rev.summary;
          const preview = el("span", { class: "hit-snippet", dir: "auto" });
          const match = S.locate(snippet, query);
          if (match) {
            const [start, end] = match;
            preview.append(snippet.slice(0, start), el("mark", { class: "shelf-found" }, snippet.slice(start, end)), snippet.slice(end));
          } else preview.textContent = snippet;
          b.append(
            el("span", { class: "mini", dir: "auto" }, detail),
            el("strong", { dir: "auto" }, label),
            preview,
          );
          return b;
        }),
      );
      if (hits.length > shown)
        results.append(
          btn("Show more results", () => {
            shown += 30;
            update();
          }),
        );
      if (!hits.length) results.append(p("No books or pages matched.", "empty"));
    }
    search.oninput = () => {
      query = search.value;
      shown = 30;
      update();
    };
    scope.onchange = () => {
      filter = scope.value;
      shown = 30;
      update();
    };
    const clear = btn(
      "Clear search",
      () => {
        query = "";
        filter = "";
        search.value = "";
        scope.value = "";
        update();
        search.focus();
      },
      { class: "link" },
    );
    matches.append(el("div", { class: "section-heading" }, summary, clear), results);
    const pages = shelf.books.reduce((n, b) => n + F.head(b).pages.length, 0);
    main.replaceChildren(
      el(
        "section",
        { class: "shelf-intro" },
        el(
          "div",
          {},
          el("div", { class: "shelf-facts" },
            p(counted(shelf.books.length, "book") + " · " + counted(pages, "page"), "caps"),
            btn("Check a copy", checkCopy, { class: "link" }),
          ),
          el("h1", { dir: "auto" }, shelf.title),
          p(shelf.description, "shelf-description"),
        ),
        el(
          "div",
          { class: "catalog-finder" },
          el("label", { for: "shelf-search" }, "Find a page"),
          search,
          scope,
        ),
      ),
      matches,
      list,
    );
    update();
  }
  function compareBooks() {
    let first = shelf.books[0],
      second = shelf.books[1];
    const options = () =>
      shelf.books.map((book) => {
        const title = F.head(book).title;
        const repeated = shelf.books.some((other) => other !== book && F.head(other).title === title);
        return el("option", { value: book.library }, repeated ? title + " · " + book.library : title);
      });
    const left = el("select", {}, options()),
      right = el("select", {}, options());
    const same = el("input", { type: "checkbox" }),
      results = el("div");
    const fieldNames = {
      title: "Title",
      section: "Section",
      body: "Page text",
      summary: "Summary",
      language: "Language",
    };
    const classify = {
      changed: "Changed",
      first: "First book only",
      second: "Second book only",
      same: "Same",
    };
    function draw() {
      left.value = first.library;
      right.value = second.library;
      const comparison = S.comparePages(first, second);
      const different = comparison.pages.filter((row) => row.kind !== "same").length;
      const output = [
        p(
          counted(different, "page") +
            " with differences · " +
            (comparison.pages.length - different) +
            " unchanged",
          "info",
        ),
      ];
      if (comparison.metadata.length) {
        output.push(
          el(
            "details",
            {},
            el("summary", {}, "Book details"),
            el(
              "div",
              { class: "compare-columns" },
              [first, second].map((book) =>
                el(
                  "section",
                  {},
                  el("h3", {}, F.head(book).title),
                  comparison.metadata
                    .filter((k) => k !== "title")
                    .map((k) => p(fieldNames[k] + " · " + F.head(book)[k])),
                ),
              ),
            ),
          ),
        );
      }
      if (comparison.orderChanged) {
        output.push(
          el(
            "details",
            {},
            el("summary", {}, "Reading order differs"),
            el(
              "div",
              { class: "compare-columns" },
              [first, second].map((book) =>
                el(
                  "section",
                  {},
                  el("h3", {}, F.head(book).title),
                  el(
                    "ol",
                    {},
                    F.head(book).pages.map(([, key]) => el("li", {}, book.articles[key].title)),
                  ),
                ),
              ),
            ),
          ),
        );
      }
      for (const row of comparison.pages) {
        if (row.kind === "same" && !same.checked) continue;
        const title = (row.left || row.right).title;
        const details = el(
          "details",
          { class: "compare-page" },
          el("summary", {}, el("span", {}, title), el("span", { class: "mini" }, classify[row.kind])),
        );
        details.addEventListener("toggle", () => {
          if (!details.open || details.children.length > 1) return;
          const columns = [first, second].map((book, i) => {
            const page = i === 0 ? row.left : row.right;
            const column = el("section", {}, el("h3", {}, F.head(book).title));
            if (!page) {
              column.append(p("Page absent.", "muted"));
              return column;
            }
            for (const field of row.kind === "changed" ? row.fields : ["section", "body"]) {
              column.append(
                p(fieldNames[field], "mini"),
                el("p", { class: "compare-value", dir: "auto" }, page[field]),
              );
            }
            column.append(
              btn(
                "Read page",
                () => {
                  dialog.close();
                  go(bookRoute(book, "page/" + row.id));
                },
                { "aria-label": "Read " + page.title + " in " + F.head(book).title },
              ),
            );
            return column;
          });
          details.append(el("div", { class: "compare-columns" }, columns));
        });
        output.push(details);
      }
      results.replaceChildren(...output);
    }
    left.onchange = () => {
      const chosen = shelf.books.find((book) => book.library === left.value);
      if (chosen === second) second = first;
      first = chosen;
      draw();
    };
    right.onchange = () => {
      const chosen = shelf.books.find((book) => book.library === right.value);
      if (chosen === first) first = second;
      second = chosen;
      draw();
    };
    same.onchange = draw;
    modal(
      "Compare books",
      el(
        "div",
        { class: "compare-columns" },
        el("label", { class: "field" }, "First book", left),
        el("label", { class: "field" }, "Second book", right),
      ),
      p("Pages with the same page ID are shown together.", "muted"),
      el("label", { class: "import-check" }, same, "Include unchanged pages"),
      results,
    );
    draw();
  }
  function manage() {
    const expected = shelf.head;
    let title = shelf.title,
      description = shelf.description;
    const ordered = [...shelf.books],
      rows = el("div", { class: "manage-list" });
    function draw() {
      rows.replaceChildren(
        ...ordered.map((book, i) => {
          const name = F.head(book).title;
          function move(delta) {
            ordered.splice(i, 1);
            ordered.splice(i + delta, 0, book);
            draw();
          }
          return el(
            "div",
            { class: "manage-row" },
            el("div", {}, el("strong", { dir: "auto" }, name), p(book.library, "id")),
            el(
              "div",
              { class: "actions" },
              btn("Earlier", () => move(-1), {
                disabled: i === 0,
                "aria-label": "Move " + name + " earlier",
              }),
              btn("Later", () => move(1), {
                disabled: i === ordered.length - 1,
                "aria-label": "Move " + name + " later",
              }),
              btn(
                "Remove",
                () => {
                  ordered.splice(i, 1);
                  draw();
                },
                { class: "danger", "aria-label": "Remove " + name },
              ),
            ),
          );
        }),
      );
      if (!ordered.length) rows.append(p("This collection will contain no books.", "empty"));
    }
    const apply = btn(
      "Save collection details",
      async () => {
        apply.disabled = true;
        try {
          await changeShelf(
            { title: title.trim(), description: description.trim(), books: ordered },
            expected,
          );
          dialog.close();
          go("shelf");
        } catch (e) {
          report(e);
        } finally {
          apply.disabled = false;
        }
      },
      { class: "primary" },
    );
    modal(
      "Manage collection",
      field(
        "Collection title",
        title,
        (v) => {
          title = v;
        },
        { maxlength: 120 },
      ),
      field(
        "Description",
        description,
        (v) => {
          description = v;
        },
        { maxlength: 240 },
      ),
      el("h3", {}, "Books in reading order"),
      rows,
      el(
        "div",
        { class: "actions" },
        apply,
        btn("Cancel", () => dialog.close()),
      ),
      el("hr"),
      el(
        "div",
        { class: "actions" },
        btn("Download shelf JSON", () => FieldbookFiles.download(shelf, { shelf: true, source: true })),
        btn("Create an empty collection", newCollection),
      ),
    );
    draw();
  }
  function newCollection() {
    let title = "",
      description = "";
    const create = btn(
      "Download new collection",
      async () => {
        create.disabled = true;
        try {
          const fresh = await S.revise(
            { format: S.format, collection: crypto.randomUUID(), head: "", books: [] },
            { title: title.trim(), description: description.trim() },
          );
          FieldbookFiles.download(fresh, { shelf: true });
          dialog.close();
          updateSaveState("Open the new collection file to begin adding books.");
        } catch (e) {
          report(e);
        } finally {
          create.disabled = false;
        }
      },
      { class: "primary" },
    );
    modal(
      "Create an empty collection",
      field(
        "New collection title",
        title,
        (v) => {
          title = v;
        },
        { maxlength: 120 },
      ),
      field(
        "New description",
        description,
        (v) => {
          description = v;
        },
        { maxlength: 240 },
      ),
      create,
    );
  }
  function startImport() {
    const input = el("input", {
      type: "file",
      accept: ".html,.json,.zip,text/html,application/json,application/zip",
      "aria-label": "Book or shelf file",
    });
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      input.disabled = true;
      try {
        const zipped = /\.zip$/i.test(file.name);
        if (!zipped && file.size > S.maxFileBytes)
          throw new Error("This file exceeds the shelf input limit.");
        const index = zipped && await FieldbookZip.open(file);
        if (!dialog.open || !input.isConnected) return;
        if (index && !FieldbookZip.rootEdition(index) &&
            index.some((e) => /\.(md|markdown|txt)$/i.test(e.path))) {
          markdownImport(file);
          return;
        }
        const raw = S.parseInput(zipped ? await FieldbookZip.read(file, S.maxFileBytes, index) : await file.text());
        const whole = raw?.format === S.format;
        const incoming = whole ? (await S.validate(raw)).books : [await F.validate(raw)];
        if (dialog.open && input.isConnected) reviewBatch(incoming, whole ? raw.title : file.name);
      } catch (e) {
        if (dialog.open && input.isConnected) {
          report(e);
          input.value = "";
        }
      } finally {
        input.disabled = false;
      }
    };
    modal(
      "Import books",
      p(
        "Choose a Fieldbook or an entire shelf as HTML, JSON or a Fieldbook ZIP. Review the changes before adding them.",
      ),
      el("label", { class: "field" }, "Book or shelf file", input),
      btn("Markdown folder or ZIP", () => markdownImport()),
    );
  }
  function markdownImport(initialZip = null) {
    let selection = initialZip ? { file: initialZip } : null;
    const status = p(initialZip ? initialZip.name : "Choose a folder or a ZIP of notes.", "mini");
    status.setAttribute("role", "status");
    const directory = el("input", { type: "file", webkitdirectory: true, multiple: true, "aria-label": "Markdown folder" });
    const zip = el("input", { type: "file", accept: ".zip", "aria-label": "Markdown ZIP" });
    directory.onchange = () => {
      if (!directory.files.length) return;
      selection = { files: Array.from(directory.files) };
      zip.value = ""; status.textContent = directory.files.length + " files selected.";
    };
    zip.onchange = () => {
      if (!zip.files.length) return;
      selection = { file: zip.files[0] };
      directory.value = ""; status.textContent = zip.files[0].name;
    };
    let editor = "", note = "Import the Markdown collection.";
    const review = btn("Review Markdown books", async () => {
      if (!selection) return report(new Error("Choose a Markdown folder or ZIP."));
      try {
        F.short(editor.trim(), 120, "editor credit");
        F.short(note.trim(), 240, "change note");
        review.disabled = directory.disabled = zip.disabled = true;
        let entries, rootName;
        if (selection.file) {
          rootName = selection.file.name.replace(/\.zip$/i, "");
          entries = await FieldbookZip.open(selection.file);
        } else {
          rootName = selection.files[0].webkitRelativePath.split("/")[0];
          entries = selection.files.map((f) => ({
            path: f.webkitRelativePath.slice(rootName.length + 1), size: f.size,
            read: async () => new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer()),
          }));
        }
        const result = await FieldbookMarkdown.importNotes(entries, {
          editor, note, rootName, zipped: !!selection.file,
          progress: (path) => {
            if (!review.isConnected || !dialog.open) throw new Error("Import canceled.");
            status.textContent = "Reading " + path;
          },
        });
        if (!dialog.open || !review.isConnected) return;
        const c = result.counts;
        const summary = [counted(c.files, "source file"), counted(c.added, "new book"),
          counted(c.revised, "revised book"), counted(c.connected, "linked reference")];
        if (c.kept) summary.push(counted(c.kept, "absent page") + " retained from the base");
        if (c.unresolved) summary.push(counted(c.unresolved, "unresolved file link") + " kept as text");
        if (c.ignored) summary.push(counted(c.ignored, "other file") + " skipped");
        reviewBatch(result.books, result.base?.title || result.rootName, summary.join(" · "));
      } catch (err) {
        if (dialog.open && review.isConnected) report(err);
      } finally { review.disabled = directory.disabled = zip.disabled = false; }
    }, { class: "primary" });
    modal("Import Markdown notes",
      p("Each top-level folder becomes a book. Put one Markdown or text page in each file. Longer books split into volumes of 32 pages."),
      el("label", { class: "field" }, "Markdown folder", directory),
      el("label", { class: "field" }, "Markdown ZIP", zip),
      field("Credit this editor", editor, (v) => editor = v, { maxlength: 120 }),
      field("What changed?", note, (v) => note = v, { maxlength: 240 }),
      status, review);
  }
  function reviewBatch(incoming, sourceName, importSummary = "") {
    const expected = shelf.head;
    const rows = incoming.map((book) => {
      const plan = S.classify(shelf.books, book);
      return { book, plan, selected: plan.kind === "add" || plan.kind === "advance", resolved: null };
    });
    const labels = {
      add: "New book",
      advance: "Newer edition",
      same: "Already present",
      included: "Older edition",
      merge: "Both copies changed",
      incompatible: "Different histories",
    };
    const localOnly = shelf.books.filter((local) => !incoming.some((b) => b.library === local.library));
    function display() {
      const count = el("p", { class: "info", role: "status" });
      const apply = btn(
        "Apply selected books",
        async () => {
          apply.disabled = true;
          try {
            let books = shelf.books;
            for (const row of rows) if (row.selected) books = S.put(books, row.resolved || row.book);
            await changeShelf({ books }, expected);
            query = "";
            filter = "";
            dialog.close();
            go("shelf");
          } catch (e) {
            report(e);
          } finally {
            refresh();
          }
        },
        { class: "primary" },
      );
      function refresh() {
        const selected = rows.filter((r) => r.selected);
        const ids = new Set(shelf.books.map((b) => b.library));
        for (const row of selected) ids.add((row.resolved || row.book).library);
        const total = ids.size;
        count.textContent = selected.length + " selected · " + counted(total, "book") + " after import";
        if (total > S.maxBooks) count.textContent += " · choose up to " + S.maxBooks;
        apply.disabled = !selected.length || total > S.maxBooks;
      }
      const cards = rows.map((row) => {
        const { book, plan } = row,
          rev = F.head(book);
        const canSelect = ["add", "advance"].includes(plan.kind) || row.resolved;
        const checkbox = el("input", {
          type: "checkbox",
          checked: row.selected,
          disabled: !canSelect,
          "aria-label": "Include " + rev.title,
          onchange: (e) => {
            row.selected = e.target.checked;
            refresh();
          },
        });
        const contents = el("details", {}, el("summary", {}, "Preview incoming pages"));
        contents.addEventListener("toggle", () => {
          if (!contents.open || contents.childElementCount > 1) return;
          for (const [, id] of rev.pages) {
            const a = book.articles[id];
            contents.append(
              el(
                "details",
                { class: "page-preview" },
                el("summary", { dir: "auto" }, a.title),
                p(a.section, "mini"),
                el("pre", { class: "snippet", dir: "auto" }, a.body),
              ),
            );
          }
        });
        const card = el(
          "div",
          { class: "import-row" },
          el("label", { class: "import-check" }, checkbox, el("strong", { dir: "auto" }, rev.title)),
          p(
            (row.resolved ? "Reviewed edition" : labels[plan.kind]) +
              " · " +
              counted(rev.pages.length, "page"),
            "mini",
          ),
          p(rev.editor + " · " + rev.note),
          p(book.library + " / " + book.head.slice(0, 10), "id"),
          contents,
        );
        if (plan.reason) card.append(p(plan.reason, "muted"));
        if (plan.kind === "incompatible")
          card.append(
            btn("Keep as an independent book", () =>
              copyDialog(
                book,
                (copy) => {
                  row.resolved = copy;
                  row.selected = true;
                  display();
                },
                display,
              ),
            ),
          );
        if (["merge", "advance"].includes(plan.kind)) {
          card.append(
            btn(
              plan.kind === "merge" ? "Review both versions" : "Inspect update",
              () => {
                const local = shelf.books.find((b) => b.library === book.library);
                dialog.close();
                editor.reviewReturned(
                  local,
                  book,
                  (merged) => {
                    row.resolved = merged;
                    row.selected = true;
                  },
                  display,
                );
              },
              { "aria-label": "Review " + rev.title },
            ),
          );
        }
        return card;
      });
      modal(
        "Review incoming books",
        p(sourceName, "chapter-title"),
        ...(importSummary ? [p(importSummary, "mini")] : []),
        count,
        ...cards,
        ...(localOnly.length
          ? [
              el(
                "details",
                {},
                el(
                  "summary",
                  {},
                  localOnly.length === 1
                    ? "1 other book stays on this shelf"
                    : localOnly.length + " other books stay on this shelf",
                ),
                el(
                  "ul",
                  {},
                  localOnly.map((b) => el("li", {}, F.head(b).title)),
                ),
              ),
            ]
          : []),
        el(
          "div",
          { class: "actions" },
          apply,
          btn("Cancel", () => dialog.close()),
        ),
      );
      refresh();
    }
    display();
  }
  by("shelf-home").onclick = () => go("shelf");
  by("shelf-skip").onclick = (e) => {
    e.preventDefault();
    focusMain();
  };
  by("shelf-manage").onclick = manage;
  by("shelf-download").onclick = share;
  by("shelf-options").onclick = shareOptions;
  by("shelf-credits").onclick = () =>
    modal(
      "Collection credits",
      el(
        "ul",
        {},
        shelf.books.map((b) =>
          el("li", {}, F.head(b).title + " · " + [...new Set(b.revisions.map((r) => r.editor))].join(", ")),
        ),
      ),
      el(
        "details",
        {},
        el("summary", {}, "Software license and notices"),
        by("license").content.cloneNode(true),
      ),
    );
  window.addEventListener("hashchange", () => {
    if (!renderRoute(location.hash.slice(1) || "shelf")) history.pushState(null, "", "#" + route);
  });
  window.addEventListener("beforeunload", (e) => {
    if (shelf.head !== verifiedHead) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  renderRoute(location.hash.slice(1) || "shelf");
  if (recovering)
    updateSaveState("Recovered this tab’s changes. Download or check your saved copy.", true);
  if (invalidRecovery)
    updateSaveState("The tab recovery copy could not be read. Showing the original collection.");
}
