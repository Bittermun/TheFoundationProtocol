/* SPDX-License-Identifier: Apache-2.0 */
"use strict";
const FieldbookShelf = ((F) => {
  const format = "tfp-fieldbook-shelf/1";
  const maxBooks = 64;
  const maxBytes = 32 * 1024 * 1024;
  const maxFileBytes = 6 * maxBytes + 2 * 1024 * 1024;
  const size = (value) => new TextEncoder().encode(JSON.stringify(value)).length;

  function checkShape(shelf) {
    F.fields(shelf, ["format", "collection", "title", "description", "books", "head"]);
    F.need(shelf.format === format, "Unsupported shelf format.");
    F.identifier(shelf.collection);
    F.short(shelf.title, 120, "collection title");
    F.short(shelf.description, 240, "collection description");
    F.need(Array.isArray(shelf.books) && shelf.books.length <= maxBooks, "A shelf holds up to 64 books.");
    F.need(size(shelf) <= maxBytes, "A shelf holds up to 32 MiB of source data.");
    const ids = shelf.books.map((book) => book?.library);
    F.need(new Set(ids).size === ids.length, "Duplicate book ID on the shelf.");
  }
  const fingerprint = (shelf) =>
    F.hash([
      "shelf",
      shelf.collection,
      shelf.title,
      shelf.description,
      shelf.books.map((b) => [b.library, b.head]),
    ]);

  async function validate(shelf) {
    checkShape(shelf);
    for (const book of shelf.books) await F.validate(book);
    F.need(shelf.head === (await fingerprint(shelf)), "Shelf fingerprint mismatch.");
    return shelf;
  }
  // Called only with accepted editions or fresh results of Fieldbook.commit.
  async function revise(shelf, changes) {
    const next = { ...shelf, ...changes };
    checkShape(next);
    next.head = await fingerprint(next);
    return next;
  }
  // Session recovery is local to an original file. Keep the complete current
  // order but reuse books whose validated content is still on disk.
  function recoveryDraft(original, current) {
    const heads = new Set(original.books.map((book) => book.head));
    return {
      base: original.head,
      shelf: { ...current, books: current.books.map((b) => heads.has(b.head) ? b.head : b) },
    };
  }
  async function restoreDraft(original, draft) {
    F.need(draft.base === original.head && draft.shelf?.collection === original.collection,
      "The draft belongs to a different collection.");
    const saved = draft.shelf.books;
    F.need(Array.isArray(saved) && saved.length <= maxBooks, "Incomplete shelf draft.");
    const originals = new Map(original.books.map((book) => [book.head, book]));
    const books = saved.map((entry) => {
      if (typeof entry !== "string") return entry;
      F.need(originals.has(entry), "A book is missing from the original shelf.");
      return originals.get(entry);
    });
    return validate({ ...draft.shelf, books });
  }
  function put(books, book) {
    return books.some((b) => b.library === book.library)
      ? books.map((b) => (b.library === book.library ? book : b))
      : [...books, book];
  }
  function classify(books, incoming) {
    const current = books.find((b) => b.library === incoming.library);
    if (!current) return { kind: "add" };
    try {
      return F.compare(current, incoming);
    } catch (e) {
      return { kind: "incompatible", reason: e.message };
    }
  }
  // Compare two validated collections by identity. A renamed book and a new
  // book with the old title must remain two distinct entries in the report.
  function compareShelves(tab, file) {
    const local = new Map(tab.books.map((book) => [book.library, book]));
    const saved = new Map(file.books.map((book) => [book.library, book]));
    const common = [...local.keys()].filter((id) => saved.has(id));
    const orderChanged = [...saved.keys()].filter((id) => local.has(id)).some((id, i) => id !== common[i]);
    const books = [];
    for (const id of new Set([...local.keys(), ...saved.keys()])) {
      const here = local.get(id),
        there = saved.get(id);
      const kind = !there ? "tabOnly" : !here ? "fileOnly" : classify([here], there).kind;
      if (kind !== "same") books.push({ kind, here, there });
    }
    return {
      same: tab.head === file.head,
      metadata: ["collection", "title", "description"].filter((key) => tab[key] !== file[key]),
      orderChanged,
      books,
    };
  }
  function comparePages(first, second) {
    const editions = [F.head(first), F.head(second)];
    const left = new Map(editions[0].pages),
      right = new Map(editions[1].pages);
    const commonLeft = [...left.keys()].filter((id) => right.has(id));
    const commonRight = [...right.keys()].filter((id) => left.has(id));
    const orderChanged = commonLeft.some((id, index) => commonRight[index] !== id);
    const ids = new Set([...left.keys(), ...right.keys()]);
    const pages = [...ids].map((id) => {
      const a = first.articles[left.get(id)],
        b = second.articles[right.get(id)];
      const fields = a && b ? ["title", "section", "body"].filter((key) => a[key] !== b[key]) : [];
      const kind = !a ? "second" : !b ? "first" : fields.length ? "changed" : "same";
      return { id, left: a, right: b, fields, kind };
    });
    return {
      pages,
      orderChanged,
      metadata: ["title", "summary", "language"].filter((key) => editions[0][key] !== editions[1][key]),
    };
  }
  function parseInput(raw) {
    if (!raw.trimStart().startsWith("<")) return JSON.parse(raw);
    const marker = '<script id="shelf-data" type="application/json">';
    const start = raw.indexOf(marker);
    // Fieldbook also contains its own parser's source. Inspect actual data blocks before executable scripts.
    const bookStart = raw.indexOf('<script id="fieldbook-data" type="application/json">');
    if (start < 0 || (bookStart >= 0 && bookStart < start)) return F.parseInput(raw);
    const end = raw.indexOf("</" + "script>", start + marker.length);
    F.need(end >= 0, "Incomplete shelf data block.");
    return JSON.parse(raw.slice(start + marker.length, end));
  }

  const fold = (s) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  // Preserve fragment lookup for a lone identifier. A number in a multiword
  // search should not match the middle of a hash or a longer reading.
  function position(text, term, multiple) {
    let at = text.indexOf(term);
    if (!multiple || at === -1) return at;
    const checkLeft = /^\d+(?:\s|$)/.test(term);
    const checkRight = /(?:^|\s)\d+$/.test(term);
    const alphanumeric = /[\p{L}\p{N}]/u;
    while (at >= 0 && ((checkLeft && alphanumeric.test(text[at - 1] ?? "")) ||
      (checkRight && alphanumeric.test(text[at + term.length] ?? "")))) {
      at = text.indexOf(term, at + 1);
    }
    return at;
  }
  function index(books) {
    return books.map((book) => {
      const revision = F.head(book);
      return {
        book,
        title: fold(revision.title),
        summary: fold(revision.summary),
        editor: fold(revision.editor),
        pages: revision.pages.map(([id, key]) => {
          const a = book.articles[key];
          const text = F.readingText(a.body);
          return { id, article: a, text, title: fold(a.title), section: fold(a.section), body: fold(text) };
        }),
      };
    });
  }
  function search(indexed, query, library = "") {
    const words = [...new Set(fold(query.trim()).split(/\s+/).filter(Boolean))];
    if (!words.length) return [];
    const has = (text, word) => position(text, word, words.length > 1) >= 0;
    const withNumber = words.length > 1 && words.some(w => /^\d+$/.test(w));
    const hits = [];
    for (const entry of indexed) {
      const { book } = entry;
      if (library && book.library !== library) continue;
      const bookText = [entry.title, entry.summary, entry.editor].join("\n");
      const matchesTitle = words.every(w => has(entry.title, w));
      if (words.every((w) => has(bookText, w)))
        hits.push({ book, score: matchesTitle ? 16 : 7 });
      for (const page of entry.pages) {
        const fields = [page.title, page.section, page.body];
        if (!words.every((w) => fields.some((f) => has(f, w)) || has(entry.title, w))) continue;
        // A match on the book title alone already has a book result.
        if (!words.some((w) => fields.some((f) => has(f, w)))) continue;
        const score = words.reduce(
          (n, w) =>
            n + (has(page.title, w) ? 6 : has(page.section, w) ? 3 : has(page.body, w) ? 2 : 0),
          0,
        );
        // For a reading such as "47 minutes", a line reference in one
        // paragraph and a unit in another are unrelated. Keep the book
        // title as scope unless it already supplies the whole answer.
        const lines = page.text.split(/\r?\n/);
        let line;
        if (withNumber) {
          const required = words.filter(w => !has(page.title, w) && !has(page.section, w) &&
            (matchesTitle || !has(entry.title, w)));
          line = lines.find(s => {
            const normalized = fold(s);
            return required.every(w => has(normalized, w));
          });
          if (line === undefined) continue;
        }
        line ||= lines.find(s => words.some(w => has(fold(s), w))) || page.text;
        hits.push({ book, page, score, snippet: line.length <= 170 ? line : excerpt(line, query) });
      }
    }
    return hits.sort((a, b) => b.score - a.score);
  }
  function excerpt(line, query) {
    const at = locate(line, query)?.[0] ?? 0;
    const start = Math.max(0, at - 50);
    return (start ? "…" : "") + line.slice(start, start + 165) + (start + 165 < line.length ? "…" : "");
  }
  function locate(text, query) {
    const normalized = fold(text),
      phrase = fold(query).trim();
    if (!phrase) return null;
    const multiple = /\s/.test(phrase);
    let at = position(normalized, phrase, multiple),
      length = phrase.length;
    if (at < 0) {
      const matches = phrase
        .split(/\s+/)
        .map(word => ({ at: position(normalized, word, multiple), length: word.length, number: /^\d+$/.test(word) }))
        .filter((m) => m.at >= 0)
        .sort((a, b) => Number(b.number) - Number(a.number) || a.at - b.at || b.length - a.length);
      if (!matches.length) return null;
      ({ at, length } = matches[0]);
    }
    if (/^[\x00-\x7f]*$/.test(text)) return [at, at + length];
    let offset = 0,
      count = 0,
      start = 0;
    for (const c of text) {
      const next = count + fold(c).length;
      if (count <= at && at < next) start = offset;
      offset += c.length;
      count = next;
      if (count >= at + length) return [start, offset];
    }
    return null;
  }
  return {
    format,
    maxBytes,
    maxFileBytes,
    maxBooks,
    validate,
    revise,
    recoveryDraft,
    restoreDraft,
    put,
    classify,
    compareShelves,
    comparePages,
    parseInput,
    index,
    search,
    locate,
  };
})(typeof module !== "undefined" && module.exports ? require("./book.js") : Fieldbook);
if (typeof module !== "undefined" && module.exports) module.exports = FieldbookShelf;
