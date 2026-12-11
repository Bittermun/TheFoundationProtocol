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
    const hits = [];
    for (const entry of indexed) {
      const { book } = entry;
      if (library && book.library !== library) continue;
      const bookText = [entry.title, entry.summary, entry.editor].join("\n");
      if (words.every((w) => bookText.includes(w)))
        hits.push({ book, score: words.every((w) => entry.title.includes(w)) ? 16 : 7 });
      for (const page of entry.pages) {
        const fields = [page.title, page.section, page.body];
        if (!words.every((w) => fields.some((f) => f.includes(w)) || entry.title.includes(w))) continue;
        // A match on the book title alone already has a book result.
        if (!words.some((w) => fields.some((f) => f.includes(w)))) continue;
        const score = words.reduce(
          (n, w) =>
            n + (page.title.includes(w) ? 6 : page.section.includes(w) ? 3 : page.body.includes(w) ? 2 : 0),
          0,
        );
        const line =
          page.text.split(/\r?\n/).find((s) => words.some((w) => fold(s).includes(w))) || page.text;
        hits.push({ book, page, score, snippet: line.length <= 170 ? line : excerpt(line, words) });
      }
    }
    return hits.sort((a, b) => b.score - a.score);
  }
  function excerpt(line, words) {
    const normalized = fold(line);
    const at = Math.min(...words.map((w) => normalized.indexOf(w)).filter((i) => i >= 0));
    const start = Number.isFinite(at) ? Math.max(0, at - 50) : 0;
    return (start ? "…" : "") + line.slice(start, start + 165) + (start + 165 < line.length ? "…" : "");
  }
  function locate(text, query) {
    const normalized = fold(text),
      phrase = fold(query).trim();
    if (!phrase) return null;
    let at = normalized.indexOf(phrase),
      length = phrase.length;
    if (at < 0) {
      const matches = phrase
        .split(/\s+/)
        .map((word) => ({ at: normalized.indexOf(word), length: word.length }))
        .filter((m) => m.at >= 0)
        .sort((a, b) => a.at - b.at || b.length - a.length);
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
    put,
    classify,
    comparePages,
    parseInput,
    index,
    search,
    locate,
  };
})(typeof module !== "undefined" && module.exports ? require("./book.js") : Fieldbook);
if (typeof module !== "undefined" && module.exports) module.exports = FieldbookShelf;
