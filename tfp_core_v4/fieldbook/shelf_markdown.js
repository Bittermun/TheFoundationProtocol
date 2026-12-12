/* SPDX-License-Identifier: Apache-2.0 */
"use strict";
// A Markdown project carries its original shelf. Text edits become children of those
// exact editions, so a receiving shelf can use its normal three-way book review.
const FieldbookMarkdown = ((F, S) => {
  const marker = "fieldbook-base.shelf.json";
  const pageLimit = 256 * 1024,
    fileLimit = 2 * pageLimit + 1024;
  const textFile = /\.(md|markdown|txt)$/i;
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const stem = (name) => name.replace(textFile, "");
  const clip = (s, n) => [...s].slice(0, n).join("");
  const normalize = (s) => s.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const address = (library, id) => library + "/" + id;
  const nameAt = (path) => path.split("/").pop();
  const identifierAt = (name) => /__([a-z0-9][a-z0-9-]{0,63})$/.exec(name)?.[1];
  const safeName = (s, limit) => clip(s.replace(/[\u0000-\u001f]/g, " ").trim(), limit) || "Notes";
  const ignored = (path) =>
    path.split("/").some((p) => p.startsWith(".") || p === "__MACOSX" || p === "node_modules");

  function exportedName(n, title, id) {
    const slug = title
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    return String(n + 1).padStart(2, "0") + "-" + (slug.slice(0, 40) || "notes") + "__" + id;
  }
  function layout(shelf) {
    const paths = new Map();
    shelf.books.forEach((book, i) => {
      const form = F.draft(book);
      const directory = "books/" + exportedName(i, form.title, book.library);
      form.pages.forEach((p, j) =>
        paths.set(address(book.library, p.id), directory + "/" + exportedName(j, p.title, p.id) + ".md"),
      );
    });
    return paths;
  }
  function relative(from, to) {
    const a = from.split("/").slice(0, -1),
      b = to.split("/");
    while (a.length && a[0] === b[0]) {
      a.shift();
      b.shift();
    }
    return "../".repeat(a.length) + b.map(encodeURIComponent).join("/");
  }
  function markdownPage(page, library, path, paths) {
    let cursor = 0,
      body = "";
    for (const link of F.pageLinks(page.body)) {
      const destination = paths.get(address(link.library || library, link.id));
      if (!destination) continue;
      const original = page.body.slice(link.start, link.end);
      body +=
        page.body.slice(cursor, link.start) +
        original.slice(0, original.lastIndexOf("](#") + 2) +
        relative(path, destination) +
        ")";
      cursor = link.end;
    }
    return "# " + page.title + "\n\n" + body + page.body.slice(cursor);
  }
  function* entries(shelf, viewer) {
    const paths = layout(shelf);
    if (viewer) yield ["Open Markdown Project.html", viewer];
    yield [marker, JSON.stringify(shelf) + "\n"];
    yield [
      "Start here.txt",
      [
        shelf.title,
        "",
        "Open the HTML to read the saved edition. Edit the Markdown under books with any text editor.",
        "The first # heading is the page title. Keep the __ID in the filenames and folder names so edits keep their history.",
        "Add a new .md or .txt page inside a book folder. Add a sibling folder under books for an entirely new book.",
        "Open Import books, choose Markdown folder or ZIP, enter your credit and review the editions. Download collection and check the saved file before passing it on.",
        "Keep fieldbook-base.shelf.json with the pages. Missing files stay in their original edition. To remove or reorder pages, use Edit book.",
        "Use Download Markdown project after saving to generate a new working folder based on the latest editions.",
        "",
      ].join("\n"),
    ];
    for (const book of shelf.books)
      for (const page of F.draft(book).pages) {
        const path = paths.get(address(book.library, page.id));
        yield [path, markdownPage(page, book.library, path, paths)];
      }
  }
  function pathTo(from, target) {
    let decoded;
    try {
      decoded = decodeURIComponent(target).normalize("NFC");
    } catch {
      return null;
    }
    if (/^[a-zA-Z][\w+.-]*:|^[\\/]|[?#\\\u0000-\u001f]/.test(decoded)) return null;
    if (!textFile.test(decoded)) return null;
    const parts = from.split("/").slice(0, -1);
    for (const part of decoded.split("/")) {
      if (part === "..") {
        if (!parts.length) return null;
        parts.pop();
      } else if (part && part !== ".") parts.push(part);
    }
    return parts.join("/");
  }
  function connect(body, path, library, targets, counts) {
    let fence = "",
      span = "";
    return body
      .split("\n")
      .map((line) => {
        const block = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
        if (fence) {
          if (block && block[1][0] === fence[0] && block[1].length >= fence.length && !block[2].trim())
            fence = "";
          return line;
        }
        if (block) {
          fence = block[1];
          span = "";
          return line;
        }
        if (!line.trim()) span = "";
        if (/^(?: {4}|\t)/.test(line)) return line;
        const tokens = /(\x60+)|\[((?:\\[\\[\]]|[^[\]\\\r\n]){1,160})\]\((?:<([^<>\n]+)>|([^\s()<>]+))\)/gu;
        return line.replace(tokens, (whole, ticks, label, angle, bare, offset) => {
          if (ticks) {
            if (!span || span === ticks) span = span ? "" : ticks;
            return whole;
          }
          if (span || (offset && ["!", "\\"].includes(line[offset - 1]))) return whole;
          const candidate = pathTo(path, angle || bare);
          if (candidate === null) return whole;
          const hit = targets.get(candidate);
          if (!hit) {
            counts.unresolved++;
            return whole;
          }
          counts.connected++;
          return F.pageLink(
            label.replace(/\\([\\[\]])/g, "$1"),
            hit.id,
            hit.library === library ? "" : hit.library,
          );
        });
      })
      .join("\n");
  }
  function parsePage(raw, fallback) {
    const normalized = normalize(raw);
    const start = /^# [ \t]*([^\n]+)(?:\n|$)/.exec(normalized);
    let title = start?.[1]?.trim() || fallback;
    let body = start ? normalized.slice(start[0].length).replace(/^\n/, "") : normalized;
    if (!start && normalized.startsWith("---\n")) {
      const heading = /^---\n[\s\S]*?\n---\n\s*# ([^\n]+)/.exec(normalized);
      if (heading) title = heading[1].trim();
    }
    F.short(title, 120, "page title");
    F.need(
      body.trim() && !body.includes("\0") && new TextEncoder().encode(body).length <= pageLimit,
      "Each page needs text within 256 KiB.",
    );
    return { title, body };
  }
  function unpackPaths(list, rootName, zipped) {
    let items = list
      .filter((e) => !e.path.endsWith("/"))
      .map((e) => {
        const path = e.path.normalize("NFC").replace(/^(?:\.\/)+/, "");
        F.need(
          !/^[A-Za-z]:|[\\\u0000-\u001f\ufffd]/u.test(path) &&
            path.split("/").every((p) => p && p !== "." && p !== ".."),
          "Unsupported filename in the collection.",
        );
        return { ...e, path };
      })
      .filter((e) => !ignored(e.path));
    // A desktop ZIP often includes the selected root directory. A project marker
    // or a folder named after the ZIP distinguishes it from a genuine single book.
    const wrapper = items[0]?.path.split("/")[0];
    if (
      zipped &&
      wrapper &&
      items.every((e) => e.path.startsWith(wrapper + "/")) &&
      (wrapper.toLowerCase() === rootName.toLowerCase() ||
        items.some((e) => e.path === wrapper + "/" + marker))
    ) {
      items = items.map((e) => ({ ...e, path: e.path.slice(wrapper.length + 1) }));
      rootName = wrapper;
    }
    F.need(
      new Set(items.map((e) => e.path)).size === items.length,
      "Two entries have the same normalized path.",
    );
    return { items, rootName };
  }
  async function importNotes(list, options) {
    const { editor, note, zipped = false, progress = () => {} } = options;
    F.short(editor.trim(), 120, "editor credit");
    F.short(note.trim(), 240, "change note");
    const { items, rootName } = unpackPaths(list, options.rootName || "Collection", zipped);
    const snapshot = items.find((e) => e.path === marker);
    let base = null;
    if (snapshot) {
      F.need(snapshot.size <= S.maxBytes + 1024, "The Markdown base exceeds the shelf limit.");
      base = await S.validate(JSON.parse(await snapshot.read(S.maxBytes + 1024)));
    } else if (
      items.some(
        (e) =>
          e.path === "Open Markdown Project.html" ||
          /(?:^|\/)\d{2}-[^/]+__[a-z0-9-]+\/\d{2}-[^/]+__[a-z0-9-]+\.md$/.test(e.path),
      )
    ) {
      throw new Error(
        "Choose the complete Markdown project, including fieldbook-base.shelf.json, to retain its edition history.",
      );
    }
    const sources = items.filter((e) => textFile.test(e.path) && (!base || e.path.startsWith("books/")));
    F.need(sources.length > 0, "No Markdown or text pages were found in this folder.");
    F.need(sources.length <= S.maxBooks * 32, "A collection holds up to 2,048 source pages.");
    const bytes = sources.reduce((total, e) => total + e.size, 0);
    F.need(
      bytes <= 2 * S.maxBytes + 1024 * sources.length,
      "This folder exceeds the collection input limit.",
    );
    const counts = {
      files: sources.length,
      ignored: list.filter((e) => !e.path.endsWith("/")).length - sources.length - Number(!!base),
      connected: 0,
      unresolved: 0,
      unchanged: 0,
      kept: 0,
      added: 0,
      revised: 0,
    };
    const paths = base ? layout(base) : new Map(),
      targets = new Map();
    const books = new Map((base?.books || []).map((b) => [b.library, b]));
    const drafts = new Map(),
      groups = new Map(),
      used = new Set();
    for (const [key, path] of paths) {
      const [library, id] = key.split("/");
      targets.set(path, { library, id });
    }
    for (const item of sources.sort((a, b) => cmp(a.path, b.path))) {
      const parts = item.path.split("/").slice(base ? 1 : 0);
      F.need(!base || parts.length >= 2, "Place " + item.path + " in a book folder under books/.");
      const folder = parts.length > 1 ? parts[0] : "";
      const original = base && books.get(identifierAt(folder));
      const key = original ? "base/" + original.library : "new/" + folder;
      if (!groups.has(key)) groups.set(key, { original, folder, supplied: [], extra: [] });
      const group = groups.get(key);
      const filename = nameAt(item.path);
      const id = original && identifierAt(stem(filename));
      const existing = id && F.head(original).pages.find(([pid]) => pid === id);
      if (original && id && !existing)
        throw new Error(
          "Unknown page ID in " +
            item.path +
            ". Keep the original ID or use a plain filename for a new page.",
        );
      const section = parts.slice(1, -1).join(" / ") || "Notes";
      const row = { item, filename, section: safeName(section, 60), id: existing ? id : null };
      if (existing) {
        const key = address(original.library, id);
        F.need(!used.has(key), "Two files claim the same original page in " + folder + ".");
        used.add(key);
        group.supplied.push(row);
      } else group.extra.push(row);
    }
    const plans = [];
    for (const group of groups.values()) {
      const { original, folder } = group;
      const title = original ? F.head(original).title : safeName(folder || rootName, 120);
      const extra = [...group.extra];
      if (original)
        plans.push({
          library: original.library,
          form: F.draft(original),
          original,
          rows: group.supplied.concat(extra.splice(0, 32 - F.head(original).pages.length)),
        });
      const volumes = Math.ceil(extra.length / 32);
      for (let i = 0; extra.length; i++) {
        const key = original
          ? ["overflow", original.library, i]
          : ["folder", base?.collection || rootName, folder, i];
        const library = "md-" + (await F.hash(key)).slice(0, 32);
        if (original && books.has(library)) continue;
        const suffix = original ? " · More " + (i + 1) : volumes > 1 ? " · " + (i + 1) : "";
        const caption = clip(title, 120 - [...suffix].length) + suffix;
        const old = books.get(library);
        F.need(
          !old,
          "A companion volume already exists. Place new files in its own folder and import again.",
        );
        plans.push({
          library,
          original: null,
          rows: extra.splice(0, 32),
          form: { title: caption, summary: safeName("Notes from " + title, 120), language: "und", pages: [] },
        });
      }
    }
    F.need(
      books.size + plans.filter((p) => !p.original).length <= S.maxBooks,
      "This selection would exceed 64 books.",
    );
    for (const plan of plans) {
      const ids = new Set(plan.form.pages.map((p) => p.id));
      for (const row of plan.rows) {
        if (!row.id) {
          const relativeName = base ? row.item.path.split("/").slice(2).join("/") : row.item.path;
          row.id = "p-" + (await F.hash(["markdown-page", plan.library, relativeName])).slice(0, 24);
          F.need(
            !ids.has(row.id),
            "This new filename duplicates a page identity. Keep its exported ID or rename it.",
          );
          ids.add(row.id);
        }
        targets.set(row.item.path, { library: plan.library, id: row.id });
      }
    }
    for (const { form, library, rows, original } of plans) {
      const pages = new Map(form.pages.map((p) => [p.id, p]));
      let changed = false;
      for (const { item, filename, section, id } of rows) {
        progress(item.path);
        try {
          F.need(item.size <= fileLimit, "This page exceeds the import limit.");
          const raw = await item.read(fileLimit);
          const old = pages.get(id);
          if (
            old &&
            normalize(raw) === normalize(markdownPage(old, library, paths.get(address(library, id)), paths))
          ) {
            counts.unchanged++;
            continue;
          }
          const parsed = parsePage(raw, old?.title || stem(filename));
          const body = connect(parsed.body, item.path, library, targets, counts);
          if (old && parsed.title === old.title && body === old.body) {
            counts.unchanged++;
            continue;
          }
          pages.set(id, { id, title: parsed.title, section: old?.section || section, body });
          changed = true;
        } catch (e) {
          throw new Error(item.path + " — " + e.message);
        }
      }
      if (changed) {
        form.pages = [...pages.values()];
        const next = await F.commit(original, form, editor, note, null, library);
        drafts.set(library, next);
        if (original) counts.revised++;
        else counts.added++;
      }
    }
    counts.kept = paths.size - used.size;
    const all = [
      ...(base?.books || []).map((b) => drafts.get(b.library) || b),
      ...[...drafts.values()].filter((b) => !books.has(b.library)),
    ];
    F.need(
      new TextEncoder().encode(JSON.stringify(all)).length <= S.maxBytes,
      "The collected editions exceed 32 MiB.",
    );
    return { base, books: all, counts, rootName };
  }
  return { marker, entries, importNotes, layout };
})(
  typeof module !== "undefined" && module.exports ? require("./book.js") : Fieldbook,
  typeof module !== "undefined" && module.exports ? require("./shelf_model.js") : FieldbookShelf,
);
if (typeof module !== "undefined" && module.exports) module.exports = FieldbookMarkdown;
