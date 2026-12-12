/* SPDX-License-Identifier: Apache-2.0 */
"use strict";
function createFieldbookEditor(host = null, original = null) {
  const F = Fieldbook;
  const { el, btn, p, field } = FieldbookUI;
  const by = (id) => document.getElementById(id);
  const main = by("main"),
    panel = by("panel"),
    panelBody = by("panel-body");
  let book,
    form,
    activePage,
    editorName = "",
    changeNote = "",
    creating = false;
  let changed = false,
    view = "",
    search = "",
    toastTimer,
    draftTimer;
  const recovery = original && FieldbookFiles.recovery("edition", original.head);
  let pendingEdition = false;
  let draftWarning = false;

  function notify(message) {
    by("notice").textContent = message;
    by("notice").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      by("notice").hidden = true;
    }, 5800);
  }
  function error(message) {
    const host = panel.open ? panelBody : main;
    host.querySelector(".error:not(#draft-warning)")?.remove();
    const item = el("p", { class: "error", role: "alert", tabindex: "-1" }, message);
    host.prepend(item);
    item.focus();
  }
  function modal(title, ...nodes) {
    panelBody.replaceChildren(
      el(
        "div",
        { class: "dialoghead" },
        el("h2", { id: "panel-title" }, title),
        btn("Close", () => panel.close()),
      ),
      ...nodes,
    );
    if (!panel.open) panel.showModal();
  }
  const heading = (eyebrow, title) =>
    el("div", { class: "workspace-head" }, p(eyebrow, "caps"), el("h1", {}, title));
  const entry = (id, label, current = false) =>
    btn(label, () => route("page/" + id), {
      class: "side-item",
      dir: "auto",
      "aria-current": current ? "page" : null,
    });
  function download(b, source = false) {
    FieldbookFiles.download(b, { source });
  }
  function groups(pages) {
    const sets = new Map();
    for (const page of pages) {
      if (!sets.has(page.section)) sets.set(page.section, []);
      sets.get(page.section).push(page);
    }
    return sets;
  }
  function showContents() {
    const d = F.draft(book),
      index = el("div", { class: "index" });
    const results = el("span", { class: "mini", role: "status" });
    const searchable = d.pages.map((page) =>
      [page.title, page.section, F.readingText(page.body)].map((t) => t.toLocaleLowerCase()),
    );
    function filter() {
      const query = search.trim().toLocaleLowerCase();
      const matches = d.pages.filter((_, i) => searchable[i].some((t) => t.includes(query)));
      results.textContent = matches.length + (matches.length === 1 ? " page" : " pages");
      index.replaceChildren(
        ...[...groups(matches)].map(([section, pages]) =>
          el(
            "section",
            { class: "chapter" },
            el("h3", { class: "chapter-title", dir: "auto" }, section),
            pages.map((a) =>
              btn(a.title, () => route("page/" + a.id), { class: "index-item", dir: "auto" }),
            ),
          ),
        ),
      );
      if (!matches.length) index.append(p("No pages match your search.", "empty"));
    }
    const finder = el("input", {
      class: "search",
      type: "search",
      "aria-label": "Search pages",
      placeholder: "Search pages and notes",
      value: search,
      oninput: (e) => {
        search = e.target.value;
        filter();
      },
    });
    const hero = el(
      "section",
      { class: "hero" },
      el(
        "div",
        {},
        p("Offline library", "caps"),
        el("h1", { dir: "auto" }, d.title),
        p(d.summary, "intro"),
        el(
          "div",
          { class: "actions" },
          btn("Read first page", () => route("page/" + d.pages[0].id), { class: "primary" }),
        ),
      ),
      el(
        "div",
        { class: "cover", "aria-hidden": "true" },
        el("span", { class: "bookplate" }, "Fieldbook"),
        el("span", { class: "contour" }),
        el("span", { class: "edition-label" }, "Edition " + book.head.slice(0, 7)),
      ),
    );
    main.replaceChildren(
      hero,
      el("div", { class: "section-heading" }, el("div", {}, results, el("h2", {}, "Contents")), finder),
      index,
      el(
        "div",
        { class: "actions" },
        btn("Bring in changes", beginImport),
        btn("Start a blank book", host ? host.newBook : newBook),
      ),
    );
    filter();
  }
  function prose(body, pages, preview = null) {
    const article = el("div", { class: "prose", dir: "auto" });
    const destinations = new Map(pages.map((page) => [page.id, page]));
    function inline(text) {
      const nodes = [];
      let cursor = 0;
      const tokens = F.pageLinks(text);
      for (const span of text.matchAll(/\x60([^\x60\n]+)\x60/g)) {
        tokens.push({ start: span.index, end: span.index + span[0].length, code: span[1] });
      }
      for (const link of tokens.sort((a, b) => a.start - b.start)) {
        if (link.start < cursor) continue;
        nodes.push(text.slice(cursor, link.start));
        if (link.code !== undefined) {
          nodes.push(el("code", {}, link.code));
          cursor = link.end;
          continue;
        }
        if (link.library && link.library !== book?.library) {
          const key = "book/" + link.library + "/page/" + link.id;
          if (preview || !host)
            nodes.push(el("span", {}, link.label + " (open in the collection)"));
          else if (!host.hasPage(link.library, link.id))
            nodes.push(el("span", { class: "missing-link" }, link.label + " (page missing)"));
          else
            nodes.push(el("a", { class: "page-link", href: "#" + key }, link.label));
          cursor = link.end;
          continue;
        }
        const destination = destinations.get(link.id);
        if (!destination) {
          nodes.push(el("span", { class: "missing-link" }, link.label + " (page missing)"));
        } else if (preview) {
          nodes.push(btn(link.label, () => preview(destination), { class: "page-link" }));
        } else {
          const key = "page/" + link.id;
          const href = host ? "#book/" + book.library + "/" + key : "#" + key;
          nodes.push(
            el(
              "a",
              {
                class: "page-link",
                href,
                onclick: (event) => {
                  if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
                    return;
                  event.preventDefault();
                  route(key);
                },
              },
              link.label,
            ),
          );
        }
        cursor = link.end;
      }
      nodes.push(text.slice(cursor));
      return nodes;
    }
    let paragraph = [], list = null;
    function flush() {
      if (paragraph.length) article.append(el("p", {}, inline(paragraph.join("\n"))));
      paragraph = []; list = null;
    }
    const lines = body.replace(/\r\n?/g, "\n").split("\n");
    const cells = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((s) => s.trim().replace(/\\\|/g, "|"));
    let i = 0;
    if (lines[0] === "---") {
      const end = lines.indexOf("---", 1);
      if (end > 1) {
        article.append(el("details", { class: "source-details" }, el("summary", {}, "Source metadata"),
          el("pre", {}, lines.slice(1, end).join("\n"))));
        i = end + 1;
      }
    }
    // An imported details block is displayed as literal text inside our own disclosure.
    // Pair the delimiters once; an unfinished block is ordinary text.
    const detailEnds = new Map(), openings = [];
    for (let j = i; j < lines.length; j++) {
      if (lines[j].trim() === "<details>") openings.push(j);
      else if (lines[j].trim() === "</details>" && openings.length) detailEnds.set(openings.pop(), j);
    }
    while (i < lines.length) {
      const start = i, line = lines[i++];
      const fence = /^ {0,3}(\x60{3,}|~{3,})/.exec(line);
      const summary = detailEnds.has(start) && /^<summary>([^<>]+)<\/summary>$/.exec((lines[i] || "").trim());
      const heading = /^(#{1,6})\s+(.+)/.exec(line);
      const bullet = /^\s*([-*]|\d+\.)\s+(.+)/.exec(line);
      if (!line.trim()) { flush(); continue; }
      if (fence) {
        flush();
        const stop = new RegExp("^ {0,3}" + fence[1][0] + "{" + fence[1].length + ",}\\s*$");
        const content = [];
        while (i < lines.length && !stop.test(lines[i])) content.push(lines[i++]);
        if (i < lines.length) i++;
        article.append(el("pre", { class: "reader-code" }, el("code", {}, content.join("\n"))));
      } else if (summary) {
        flush();
        const end = detailEnds.get(start);
        article.append(el("details", { class: "source-details" }, el("summary", {}, summary[1]),
          el("pre", {}, lines.slice(i + 1, end).join("\n").trim())));
        i = end + 1;
      } else if (line.includes("|") && lines[i]?.includes("|") &&
          cells(lines[i]).every((v) => /^:?-{3,}:?$/.test(v)) && cells(line).length === cells(lines[i]).length) {
        flush();
        const headers = cells(line), rows = el("tbody");
        const table = el("table", {}, el("thead", {}, el("tr", {}, headers.map((v) => el("th", { scope: "col" }, inline(v))))), rows);
        i++;
        while (i < lines.length && lines[i].includes("|") && cells(lines[i]).length === headers.length)
          rows.append(el("tr", {}, cells(lines[i++]).map((v) => el("td", {}, inline(v)))));
        article.append(el("div", { class: "reader-table", tabindex: "0" }, table));
      } else if (heading) {
        flush();
        article.append(el(heading[1].length <= 2 ? "h2" : "h3", {}, inline(heading[2])));
      } else if (bullet) {
        const tag = /^\d/.test(bullet[1]) ? "ol" : "ul";
        if (!list || list.localName !== tag) { flush(); list = el(tag); article.append(list); }
        list.append(el("li", {}, inline(bullet[2])));
      } else {
        list = null; paragraph.push(line);
      }
    }
    flush();
    return article;
  }
  function showPage(id) {
    const d = F.draft(book),
      i = d.pages.findIndex((a) => a.id === id);
    if (i < 0) {
      showContents();
      notify("That page is absent from this edition.");
      return;
    }
    const a = d.pages[i];
    const side = el(
      "aside",
      { class: "sidebar", "aria-label": "Page navigation" },
      el("h2", {}, "Contents"),
    );
    for (const [section, pages] of groups(d.pages)) {
      side.append(p(section, "mini"), ...pages.map((q) => entry(q.id, q.title, q.id === id)));
    }
    const nav = el("div", { class: "pagination" });
    nav.append(i ? btn("Previous", () => route("page/" + d.pages[i - 1].id)) : el("span"));
    nav.append(p(i + 1 + " of " + d.pages.length, "mini"));
    nav.append(
      i + 1 < d.pages.length
        ? btn("Next", () => route("page/" + d.pages[i + 1].id))
        : btn("Contents", () => route("contents")),
    );
    main.replaceChildren(
      el(
        "div",
        { class: "trail" },
        btn(d.title, () => route("contents"), { class: "link" }),
        " / ",
        a.section,
      ),
      el(
        "div",
        { class: "reading" },
        side,
        el(
          "article",
          { class: "reader" },
          p(a.section, "caps"),
          el("h1", { dir: "auto" }, a.title),
          prose(a.body, d.pages),
          nav,
          btn("Print page", () => window.print(), { class: "link print-page" }),
        ),
      ),
    );
  }
  function draftKey() {
    return "tfp-fieldbook-draft/" + (book?.head || "new") + (host ? "/" + host.collection : "") +
      "/" + location.pathname;
  }
  function dirty() {
    changed = true;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(storeDraft, 230);
  }
  function storeDraft() {
    if (!changed || !form) return;
    const warning = by("draft-warning");
    try {
      sessionStorage.setItem(
        draftKey(),
        JSON.stringify({ form, activePage, editorName, changeNote, creating }),
      );
      draftWarning = false;
    } catch {
      draftWarning = true;
      try {
        sessionStorage.removeItem(draftKey());
      } catch {
        /* Storage can be disabled. */
      }
    }
    if (warning) warning.hidden = !draftWarning;
  }
  function clearDraft() {
    clearTimeout(draftTimer);
    draftWarning = false;
    try {
      sessionStorage.removeItem(draftKey());
    } catch {
      /* file storage can be disabled */
    }
    form = null;
    changed = false;
    creating = false;
    editorName = "";
    changeNote = "";
  }
  function prepareForm() {
    if (form) return;
    try {
      const data = JSON.parse(sessionStorage.getItem(draftKey()));
      if (
        data?.form?.pages?.length &&
        Array.isArray(data.form.pages) &&
        data.form.pages.length <= 32 &&
        data.form.pages.every(
          (q) => q && ["id", "title", "section", "body"].every((k) => typeof q[k] === "string"),
        ) &&
        ["title", "summary", "language"].every((k) => typeof data.form[k] === "string")
      ) {
        form = data.form;
        activePage = data.activePage;
        editorName = data.editorName || "";
        changeNote = data.changeNote || "";
        creating = data.creating === true;
        changed = true;
        notify("Recovered your draft in this tab.");
        return;
      }
    } catch {
      /* fall back to the embedded edition */
    }
    if (!book) {
      form = { title: "", summary: "", language: "eng", pages: [blankPage()] };
      creating = true;
    } else form = F.draft(book);
    activePage = form.pages[0].id;
  }
  function blankPage(section = "Notes") {
    return { id: "p-" + crypto.randomUUID(), title: "", section, body: "" };
  }
  function newBook() {
    if (pendingEdition && !confirm("Have you kept the current book? Saving a new book replaces this tab’s recovery copy.")) return;
    prepareForm();
    if (changed && !confirm("Discard the current draft and start a blank book?")) return;
    clearDraft();
    const page = blankPage();
    form = { title: "", summary: "", language: "eng", pages: [page] };
    activePage = page.id;
    creating = true;
    dirty();
    route("edit");
  }
  function discard() {
    if (changed && !confirm("Discard the changes in this draft?")) return;
    clearDraft();
    if (host && !book) host.home();
    else route("contents");
  }
  function importPages() {
    const selector = el("input", {
      type: "file",
      multiple: true,
      accept: ".md,.markdown,.txt,text/plain,text/markdown",
      "aria-label": "Page files",
      onchange: async () => {
        selector.disabled = true;
        try {
          const files = [...selector.files];
          if (!files.length) return;
          const unused =
            form.pages.length === 1 && !form.pages[0].title.trim() && !form.pages[0].body.trim();
          const start = unused ? [] : form.pages;
          if (start.length + files.length > 32)
            throw new Error("A fieldbook holds up to 32 pages. Select fewer files.");
          const pages = [];
          const section = form.pages.find((q) => q.id === activePage)?.section || "Notes";
          for (const file of files) {
            if (file.size > 256 * 1024) throw new Error(file.name + " exceeds 256 KiB.");
            const text = new TextDecoder("utf-8", { fatal: true })
              .decode(await file.arrayBuffer())
              .replace(/\r\n?/g, "\n");
            const heading = text.match(/^#\s+([^\n]+)\n/);
            const title = (heading ? heading[1] : file.name.replace(/\.[^.]+$/, "")).trim();
            const body = (heading ? text.slice(heading[0].length) : text).trim();
            if (!title || [...title].length > 120 || !body || body.includes("\u0000"))
              throw new Error("Check the title and text in " + file.name + ".");
            pages.push({ ...blankPage(section), title, body });
          }
          if (!panel.open || !selector.isConnected) return;
          form.pages = [...start, ...pages];
          activePage = pages[0].id;
          dirty();
          panel.close();
          showEdit();
          notify(pages.length + " pages added to the draft.");
        } catch (e) {
          error(e.message);
          selector.value = "";
        } finally {
          selector.disabled = false;
        }
      },
    });
    modal(
      "Import page files",
      p(
        "Choose UTF-8 Markdown or text files. Each file becomes a page in the selected section. A first-line # heading sets its title.",
      ),
      el("label", { class: "field" }, "Page files", selector),
    );
  }
  function showEdit() {
    prepareForm();
    const selected = form.pages.find((q) => q.id === activePage) || form.pages[0];
    activePage = selected.id;
    const i = form.pages.indexOf(selected);
    function change(key, value) {
      selected[key] = value;
      dirty();
      if (key === "title") currentButton.textContent = value || "Untitled page";
    }
    function move(delta) {
      form.pages.splice(i, 1);
      form.pages.splice(i + delta, 0, selected);
      dirty();
      showEdit();
    }
    const side = el("aside", { class: "sidebar", "aria-label": "Pages to edit" }, el("h2", {}, "Pages"));
    let currentButton;
    for (const q of form.pages) {
      const b = btn(
        q.title || "Untitled page",
        () => {
          activePage = q.id;
          showEdit();
        },
        { class: "side-item", "aria-current": q === selected ? "page" : null },
      );
      if (q === selected) currentButton = b;
      side.append(b);
    }
    side.append(
      btn(
        "Add page",
        () => {
          const page = blankPage(selected.section || "Notes");
          form.pages.splice(i + 1, 0, page);
          activePage = page.id;
          dirty();
          showEdit();
          by("page-title").focus();
        },
        { disabled: form.pages.length >= 32 },
      ),
      btn("Import page files", importPages, { disabled: form.pages.length >= 32 }),
    );
    const details = el(
      "details",
      { class: "formbox", open: creating || null },
      el("summary", {}, "Book details"),
      field(
        "Book title",
        form.title,
        (v) => {
          form.title = v;
          dirty();
        },
        { maxlength: 120 },
      ),
      field(
        "Summary",
        form.summary,
        (v) => {
          form.summary = v;
          dirty();
        },
        { maxlength: 120 },
      ),
      field(
        "Content language (three-letter code)",
        form.language,
        (v) => {
          form.language = v;
          dirty();
        },
        { maxlength: 3 },
      ),
    );
    const pageEditor = el(
      "section",
      { class: "formbox" },
      el("h2", {}, "Edit page"),
      el(
        "div",
        { class: "two" },
        field("Page title", selected.title, (v) => change("title", v), {
          id: "page-title",
          maxlength: 120,
        }),
        field("Section", selected.section, (v) => change("section", v), { maxlength: 60 }),
      ),
      field("Page text", selected.body, (v) => change("body", v), {
        multi: true,
        rows: 12,
        id: "page-text",
      }),
      p("Use “## ” for a heading and “- ” for a list item.", "muted"),
      el(
        "div",
        { class: "actions" },
        btn("Preview page", () => previewPage(selected)),
        btn("Link to a page", () => insertPageLink(selected), { disabled: form.pages.length < 2 }),
        btn("Move earlier", () => move(-1), { disabled: i === 0 }),
        btn("Move later", () => move(1), { disabled: i === form.pages.length - 1 }),
        btn(
          "Remove page",
          () => {
            const sources = form.pages.filter(
              (page) => page !== selected && F.pageLinks(page.body).some((link) => (!link.library || link.library === book?.library) && link.id === selected.id),
            );
            const warning = sources.length
              ? "\nLinks to this page will need updating in " +
                sources.map((page) => page.title || page.id).join(", ") +
                "."
              : "";
            if (!confirm("Remove this page from the draft? Earlier editions retain their copy." + warning))
              return;
            form.pages.splice(i, 1);
            activePage = form.pages[Math.min(i, form.pages.length - 1)].id;
            dirty();
            showEdit();
          },
          { class: "danger", disabled: form.pages.length <= 1 },
        ),
      ),
    );
    const save = btn(
      host ? "Save book to shelf" : "Save & download edition",
      async () => {
        save.disabled = true;
        try {
          const next = await F.commit(creating ? null : book, form, editorName, changeNote);
          await saveEdition(next);
        } catch (e) {
          error(e.message);
        } finally {
          save.disabled = false;
        }
      },
      { class: "primary" },
    );
    const finish = el(
      "section",
      { class: "formbox" },
      el("h2", {}, "Save edition"),
      el("p", { id: "draft-warning", role: "status", class: "error", hidden: !draftWarning },
        "Draft recovery unavailable. Save your work and check the downloaded file before closing this tab."),
      field(
        "Credit this editor",
        editorName,
        (v) => {
          editorName = v;
          dirty();
        },
        { maxlength: 120 },
      ),
      field(
        "What changed?",
        changeNote,
        (v) => {
          changeNote = v;
          dirty();
        },
        { maxlength: 240 },
      ),
      el("div", { class: "actions" }, save, btn("Discard draft", discard)),
    );
    main.replaceChildren(
      heading(
        creating ? "New library" : F.head(book).title,
        creating ? "Start a fieldbook" : "Edit edition",
      ),
      el("div", { class: "editing" }, side, el("div", {}, details, pageEditor, finish)),
    );
  }

  function previewPage(page) {
    modal(page.title || "Untitled page", prose(page.body, form.pages, previewPage));
  }
  function insertPageLink(selected) {
    const box = by("page-text");
    const start = box.selectionStart,
      end = box.selectionEnd;
    const others = form.pages.filter((page) => page !== selected);
    const pick = el(
      "select",
      {},
      others.map((page) => el("option", { value: page.id }, page.title || page.id)),
    );
    const initialText = box.value.slice(start, end).trim();
    const label = el("input", { dir: "auto", maxlength: 160 });
    const defaultLabel = () => others.find((page) => page.id === pick.value).title || pick.value;
    label.value =
      initialText && !/[\r\n]/.test(initialText) && [...initialText].length <= 160
        ? initialText
        : defaultLabel();
    let previous = defaultLabel();
    pick.onchange = () => {
      if (label.value === previous) label.value = defaultLabel();
      previous = defaultLabel();
    };
    modal(
      "Link to a page",
      el("label", { class: "field" }, "Destination page", pick),
      el("label", { class: "field" }, "Link text", label),
      btn(
        "Insert page link",
        () => {
          try {
            box.setRangeText(F.pageLink(label.value.trim(), pick.value), start, end, "end");
            selected.body = box.value;
            dirty();
            panel.close();
            box.focus();
          } catch (e) {
            error(e.message);
          }
        },
        { class: "primary" },
      ),
    );
  }

  function showHistory() {
    const timeline = el("ol", { class: "timeline" });
    for (const r of [...book.revisions].reverse()) {
      const parentText = r.parents.length
        ? r.parents.map((id) => id.slice(0, 10)).join(" + ")
        : "First edition";
      timeline.append(
        el(
          "li",
          { class: "revision" },
          p(r.id === book.head ? "Current edition" : "Earlier edition", "mini"),
          el("h2", { dir: "auto" }, r.note),
          p(r.editor + " · " + r.pages.length + " pages", "muted"),
          p(r.id.slice(0, 10) + "  ·  " + parentText, "id"),
          el(
            "div",
            { class: "actions" },
            btn("Download this edition", () => download(F.at(book, r.id))),
          ),
        ),
      );
    }
    main.replaceChildren(heading(F.head(book).title, "Edition history"), timeline);
  }
  function showShare() {
    modal(
      "Share this edition",
      p(F.head(book).title, "chapter-title"),
      p(
        "Send the HTML to someone who wants to read or edit. Every downloaded edition carries its editor and history.",
      ),
      changed ? p("Your open draft will be included after you save it.", "info") : el("span"),
      el(
        "div",
        { class: "share-option" },
        btn("Download fieldbook HTML", () => download(book), { class: "primary" }),
      ),
      el(
        "div",
        { class: "share-option" },
        btn("Download source JSON", () => download(book, true)),
        p("Use the source with the developer kit or bring it into another copy.", "muted"),
      ),
      !host && !changed ? btn("Check a copy", checkEdition) : null,
      btn("Bring in changes", beginImport),
    );
  }
  function activate(next) {
    clearDraft();
    book = next;
    activePage = null;
    search = "";
    document.title = F.head(book).title + " · Fieldbook";
    if (panel.open) panel.close();
    route("contents");
  }
  function editionStatus(message, stored = true) {
    const bar = by("edition-save-state");
    bar.hidden = false;
    bar.replaceChildren(el("span", {}, message));
    if (!stored)
      bar.prepend(el("strong", {}, "Tab recovery unavailable. Keep this tab open until you check a file."));
    if (pendingEdition) bar.append(btn("Check saved file", checkEdition));
  }
  function checkEdition() {
    if (changed) {
      modal("Finish your draft first", p("Save your edits before checking a copy of this book."),
        btn("Return to editor", () => {
          panel.close();
          route("edit");
        }));
      return;
    }
    const copy = book;
    modal(
      "Check a copy",
      p(F.head(copy).title + " · " + copy.head.slice(0, 10), "copy-edition"),
      p("Choose the downloaded book HTML. Its contents stay on this device."),
      FieldbookUI.copyPicker("Choose a saved book", ".html", async (file, current, show) => {
        const expected = FieldbookFiles.htmlBlob(copy);
        const same = await FieldbookFiles.sameBytes(file, expected);
        if (!current() || book !== copy || changed) return;
        if (!same || !/\.html$/i.test(file.name)) {
          show("different", "Different file",
            p("Keep both files. To get this edition, open Share edition and download the fieldbook HTML."));
          return;
        }
        pendingEdition = false;
        recovery.keep(null);
        editionStatus("Checked “" + file.name + "”. Open that file to continue with this edition.");
        show("exact", "Exact copy", p("The entire book matches this tab’s download byte for byte."),
          p("Open this HTML to continue, or send it back for the shelf owner to import."));
      }),
    );
  }
  async function saveEdition(next) {
    if (host) {
      await host.acceptBook(next);
      clearDraft();
      book = next;
      if (panel.open) panel.close();
      host.home();
    } else {
      download(next);
      activate(next);
      pendingEdition = true;
      editionStatus("Requested “" + FieldbookFiles.filename(next, false) +
        ".html”. Check the saved file before closing this tab.", recovery.keep(next));
    }
  }
  function readable(value) {
    if (value === null) return "Page removed";
    if (Array.isArray(value)) return value.join(" → ");
    if (typeof value === "object") return [value.title, value.section, value.body].join("\n\n");
    return value;
  }
  function beginImport() {
    if (changed) {
      modal(
        "Finish your draft first",
        p("Save your edition before comparing it with another contributor’s copy."),
        el(
          "div",
          { class: "actions" },
          btn(
            "Return to editor",
            () => {
              panel.close();
              route("edit");
            },
            { class: "primary" },
          ),
        ),
      );
      return;
    }
    const file = el("input", {
      type: "file",
      accept: ".html,.json,text/html,application/json",
      "aria-label": "Incoming fieldbook",
      onchange: async () => {
        const f = file.files[0];
        if (!f) return;
        file.disabled = true;
        try {
          if (f.size > 52 * 1024 * 1024) throw new Error("Choose an edition smaller than 52 MiB.");
          const other = await F.validate(F.parseInput(await f.text()));
          if (!panel.open || !file.isConnected) return;
          review(other);
        } catch (e) {
          error(e.message);
          file.value = "";
        } finally {
          file.disabled = false;
        }
      },
    });
    modal(
      "Bring in changes",
      p("Choose another contributor’s HTML or source JSON. You’ll see the changes before saving them."),
      el("label", { class: "field" }, "Incoming edition", file),
    );
  }
  function review(other, staged = null) {
    const plan = F.compare(book, other),
      r = F.head(other);
    if (plan.kind === "same" || plan.kind === "included") {
      modal(
        "Already included",
        p(
          plan.kind === "same"
            ? "Both files hold the same edition."
            : "This copy already includes the incoming edition.",
        ),
      );
      return;
    }
    const choices = Object.create(null),
      merge = F.reconcile(book, other, plan.base, choices);
    function diff(value, missing = "Page removed") {
      return el("pre", { class: "snippet", dir: "auto" }, value === null ? missing : readable(value));
    }
    const changes = el(
      "div",
      { class: "review-item" },
      el("h3", {}, "Incoming changes"),
      merge.changes.length
        ? merge.changes.map((c) =>
            el(
              "details",
              { class: "change-detail" },
              el("summary", {}, c.label),
              p("This copy", "mini"),
              diff(c.original, "Page absent"),
              p("Incoming", "mini"),
              diff(c.other),
            ),
          )
        : p("No independent field changes."),
    );
    const advance = plan.kind === "advance";
    const available = new Map(
      [...F.draft(other).pages, ...F.draft(book).pages].map((page) => [page.id, page]),
    );
    const include = new Map(),
      pagePicker = el("details", { class: "review-item" });
    const pickerTitle = el("summary"),
      pickerRows = el("div");
    pagePicker.append(pickerTitle, pickerRows);
    function selection() {
      const form = F.reconcile(book, other, plan.base, choices).result;
      const retained = new Map(form.pages.filter((q) => include.get(q.id) !== false).map((q) => [q.id, q]));
      for (const [id, selected] of include)
        if (selected && !retained.has(id)) retained.set(id, available.get(id));
      return { ...form, pages: [...retained.values()] };
    }
    function refreshChoices() {
      const selected = new Set(selection().pages.map((q) => q.id));
      const count = selected.size,
        invalid = count < 1 || count > 32;
      pickerTitle.textContent = "Combined contents · " + count + " pages";
      if (invalid) pagePicker.open = true;
      pickerRows.replaceChildren(
        p("Include 1–32 pages. Both source editions stay in the history.", "muted"),
        ...[...available.values()].map((q) =>
          el(
            "label",
            { class: "choice" },
            el("input", {
              type: "checkbox",
              checked: selected.has(q.id),
              onchange: (e) => {
                include.set(q.id, e.target.checked);
                refreshChoices();
              },
            }),
            q.title,
          ),
        ),
      );
      confirmButton.disabled = invalid || merge.conflicts.some((q) => !choices[q.key]);
    }
    let author = "",
      note = "";
    const confirmButton = btn(
      staged
        ? "Use reviewed edition"
        : host
          ? "Save reviewed edition to shelf"
          : advance
            ? "Accept & download edition"
            : "Combine & download",
      async () => {
        confirmButton.disabled = true;
        try {
          const result = advance ? other : await F.commit(book, selection(), author, note, other);
          if (staged) {
            staged(result);
            panel.close();
          } else await saveEdition(result);
        } catch (e) {
          error(e.message);
        } finally {
          confirmButton.disabled = false;
        }
      },
      { class: "primary", disabled: merge.conflicts.length > 0 },
    );
    const conflicts = merge.conflicts.map((c, i) => {
      const box = el(
        "fieldset",
        {},
        el("legend", {}, c.label),
        el(
          "details",
          {},
          el("summary", {}, "Shared version"),
          el("pre", { class: "snippet", dir: "auto" }, readable(c.original)),
        ),
      );
      for (const [key, label, val] of [
        ["mine", "Keep this copy", c.mine],
        ["other", "Use incoming", c.other],
      ]) {
        box.append(
          el(
            "label",
            { class: "choice" },
            el("input", {
              type: "radio",
              name: "decision-" + i,
              value: key,
              onchange: () => {
                choices[c.key] = key;
                refreshChoices();
              },
            }),
            label,
            el("pre", { class: "snippet", dir: "auto" }, readable(val)),
          ),
        );
      }
      if (typeof c.mine === "string" && typeof c.other === "string") {
        const text = el("textarea", {
          rows: 4,
          dir: "auto",
          "aria-label": "Combined wording for " + c.label,
        });
        text.value = c.mine;
        const radio = el("input", { type: "radio", name: "decision-" + i, value: "custom" });
        const select = () => {
          radio.checked = true;
          choices[c.key] = { text: text.value };
          refreshChoices();
        };
        radio.addEventListener("change", select);
        text.addEventListener("input", select);
        box.append(el("label", { class: "choice" }, radio, "Write combined wording"), text);
      }
      return el("div", { class: "conflict" }, box);
    });
    if (!advance) refreshChoices();
    modal(
      advance ? "Review newer edition" : "Review both editions",
      p(r.editor + " · " + r.note, "info"),
      changes,
      ...conflicts,
      ...(!advance
        ? [
            pagePicker,
            field(
              "Credit this editor",
              author,
              (v) => {
                author = v;
              },
              { maxlength: 120 },
            ),
            field(
              "What changed?",
              note,
              (v) => {
                note = v;
              },
              { maxlength: 240 },
            ),
          ]
        : []),
      el("div", { class: "actions" }, confirmButton),
    );
  }
  function render(key = location.hash.slice(1) || "contents") {
    for (const id of ["home", "contents", "history", "share", "credits"]) by(id).disabled = !book;
    if (!book) key = "edit";
    const page = key.startsWith("page/");
    view = page ? "contents" : ["edit", "history"].includes(key) ? key : "contents";
    for (const id of ["contents", "edit", "history"]) {
      const b = by(id);
      if (id === view) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    if (page) showPage(key.slice(5));
    else if (view === "edit") showEdit();
    else if (view === "history") showHistory();
    else showContents();
  }
  function route(key) {
    if (host) {
      host.navigate(key);
      return;
    }
    if (location.hash !== "#" + key) history.pushState(null, "", "#" + key);
    render();
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  function bind() {
    by("home").onclick = () => route("contents");
    if (host)
      document.querySelector("#book-workspace .skip").onclick = (event) => {
        event.preventDefault();
        main.focus();
      };
    for (const id of ["contents", "edit", "history"]) by(id).onclick = () => route(id);
    by("share").onclick = showShare;
    by("credits").onclick = () =>
      modal(
        "License & credits",
        p("Edition contributors", "mini"),
        p([...new Set(book.revisions.map((r) => r.editor))].join(" · ")),
        el(
          "details",
          {},
          el("summary", {}, "Software license and notices"),
          by("license").content.cloneNode(true),
        ),
      );
    if (!host) window.addEventListener("hashchange", () => render());
    window.addEventListener("pagehide", storeDraft);
    window.addEventListener("beforeunload", (event) => {
      if (changed || pendingEdition) {
        storeDraft();
        event.preventDefault();
        event.returnValue = "";
      }
    });
  }
  bind();
  return {
    async openEdition(key) {
      let initial = original;
      const saved = recovery.read();
      if (saved) {
        try {
          initial = await F.validate(saved);
          pendingEdition = true;
          document.title = F.head(initial).title + " · Fieldbook";
          editionStatus("Recovered this tab’s edition. Use Share edition to download it again.");
        } catch {
          editionStatus("The tab recovery copy could not be read. Showing the original file.");
        }
      }
      book = initial;
      render(key);
    },
    hasDraft() {
      return changed;
    },
    display(next, key) {
      if (book !== next) {
        form = null;
        search = "";
        changed = false;
        creating = false;
        editorName = "";
        changeNote = "";
        activePage = null;
      }
      book = next;
      render(key);
    },
    leave() {
      if (changed && !confirm("Discard your unsaved book edits and leave this book?")) return false;
      if (form) clearDraft();
      book = undefined;
      return true;
    },
    reviewReturned(local, other, accept, done) {
      book = local;
      review(other, accept);
      panel.addEventListener("close", done, { once: true });
    },
  };
}

document.addEventListener("DOMContentLoaded", async () => {
  try {
    FieldbookFiles.capture();
    if (document.getElementById("shelf-data")) await openFieldbookShelf();
    else {
      const value = JSON.parse(document.getElementById("fieldbook-data").textContent);
      const book = await Fieldbook.validate(value);
      await createFieldbookEditor(null, book).openEdition(location.hash.slice(1) || "contents");
    }
  } catch (e) {
    const target = document.getElementById("shelf-main") || document.getElementById("main");
    target.replaceChildren(
      FieldbookUI.el("h1", {}, "Could not open this file"),
      FieldbookUI.el("p", { role: "alert", class: "error" }, e.message),
    );
  }
});
