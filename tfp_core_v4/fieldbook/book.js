/* SPDX-License-Identifier: Apache-2.0 */
"use strict";
const Fieldbook = (() => {
  const format = "tfp-fieldbook/1";
  const limit = 8 * 1024 * 1024;
  const meta = ["title", "summary", "language"];
  const encoder = new TextEncoder();
  const articleKeys = ["title", "section", "body"];
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const unique = (values) => [...new Set(values)];
  const head = (book) => book.revisions[book.revisions.length - 1];

  function need(condition, message) {
    if (!condition) throw new Error(message);
  }
  function fields(obj, keys) {
    need(
      obj &&
        typeof obj === "object" &&
        !Array.isArray(obj) &&
        Object.keys(obj).length === keys.length &&
        keys.every((k) => own(obj, k)),
      "Unexpected or missing Fieldbook fields.",
    );
  }
  function short(value, max, name) {
    need(
      typeof value === "string" &&
        value.trim() &&
        [...value].length <= max &&
        !/[\u0000-\u001f\ud800-\udfff]/u.test(value),
      "Check " + name + " (up to " + max + " characters).",
    );
  }
  function identifier(id) {
    need(
      typeof id === "string" && id.length <= 64 && /^[a-z0-9]/.test(id) && !/[^a-z0-9-]/.test(id),
      "Invalid library or page ID.",
    );
  }
  async function hash(parts) {
    need(
      globalThis.crypto?.subtle,
      "Open the downloaded file in a browser with Web Crypto, or use localhost or HTTPS.",
    );
    const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(parts)));
    return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const articleId = (a) => hash(["article", a.title, a.section, a.body]);
  const revisionId = (library, r) =>
    hash(["revision", library, r.parents, r.editor, r.note, r.title, r.summary, r.language, r.pages]);

  async function validate(book) {
    fields(book, ["format", "library", "head", "articles", "revisions"]);
    need(book.format === format, "Unsupported Fieldbook format.");
    identifier(book.library);
    need(
      book.articles && typeof book.articles === "object" && !Array.isArray(book.articles),
      "Missing articles.",
    );
    const articles = Object.entries(book.articles);
    need(articles.length >= 1 && articles.length <= 2048, "Article history limit is 2,048.");
    need(
      Array.isArray(book.revisions) && book.revisions.length >= 1 && book.revisions.length <= 256,
      "Edition history limit is 256.",
    );
    need(encoder.encode(JSON.stringify(book)).length <= limit, "Edition exceeds 8 MiB.");
    await Promise.all(
      articles.map(async ([id, a]) => {
        fields(a, articleKeys);
        short(a.title, 120, "page title");
        short(a.section, 60, "section");
        need(
          typeof a.body === "string" &&
            a.body.trim() &&
            !/[\u0000\ud800-\udfff]/u.test(a.body) &&
            encoder.encode(a.body).length <= 256 * 1024,
          "Each page needs text within 256 KiB.",
        );
        need((await articleId(a)) === id, "Article fingerprint mismatch.");
      }),
    );
    const known = new Set(),
      parents = new Set(),
      used = new Set();
    for (const r of book.revisions) {
      fields(r, ["id", "parents", "editor", "note", ...meta, "pages"]);
      need(
        Array.isArray(r.parents) &&
          (known.size ? r.parents.length >= 1 && r.parents.length <= 2 : !r.parents.length) &&
          unique(r.parents).length === r.parents.length &&
          r.parents.every((p) => known.has(p)),
        "Invalid edition ancestry.",
      );
      r.parents.forEach((p) => parents.add(p));
      short(r.editor, 120, "editor name");
      short(r.note, 240, "change note");
      short(r.title, 120, "book title");
      short(r.summary, 120, "summary");
      need(
        typeof r.language === "string" && r.language.length === 3 && /^[a-z]{3}$/.test(r.language),
        "Use a three-letter lowercase language code.",
      );
      need(
        Array.isArray(r.pages) && r.pages.length >= 1 && r.pages.length <= 32,
        "An edition needs 1 to 32 pages.",
      );
      const ids = new Set();
      for (const pair of r.pages) {
        need(Array.isArray(pair) && pair.length === 2, "Invalid page reference.");
        const [id, digest] = pair;
        identifier(id);
        need(
          !ids.has(id) && typeof digest === "string" && own(book.articles, digest),
          "Duplicate page ID or missing article.",
        );
        ids.add(id);
        used.add(digest);
      }
      need(
        (await revisionId(book.library, r)) === r.id && !known.has(r.id),
        "Edition fingerprint mismatch or duplicate.",
      );
      known.add(r.id);
    }
    need(
      head(book).id === book.head && parents.size === known.size - 1 && used.size === articles.length,
      "Edition contains unreachable history.",
    );
    return book;
  }

  function draft(book, r = head(book)) {
    return {
      title: r.title,
      summary: r.summary,
      language: r.language,
      pages: r.pages.map(([id, digest]) => {
        const { title, section, body } = book.articles[digest];
        return { id, title, section, body };
      }),
    };
  }
  async function commit(book, form, editor, note, incoming = null, newLibrary = null) {
    const library = book?.library ?? newLibrary ?? crypto.randomUUID();
    const revisions = [...(book?.revisions ?? [])];
    const articles = { ...book?.articles, ...incoming?.articles };
    const parents = book ? [book.head] : [];
    if (incoming) {
      const known = new Set(revisions.map((r) => r.id));
      revisions.push(...incoming.revisions.filter((r) => !known.has(r.id)));
      parents.push(incoming.head);
    }
    const pages = [];
    for (const { id, title, section, body } of form.pages) {
      const a = { title, section, body };
      const digest = await articleId(a);
      articles[digest] = a;
      pages.push([id, digest]);
    }
    const r = {
      parents,
      editor: editor.trim(),
      note: note.trim(),
      title: form.title,
      summary: form.summary,
      language: form.language,
      pages,
    };
    const current = book && head(book);
    need(
      !current || incoming || !meta.every((k) => current[k] === r[k]) || !same(pages, current.pages),
      "Make a change before saving an edition.",
    );
    r.id = await revisionId(library, r);
    return validate({ format, library, head: r.id, articles, revisions: [...revisions, r] });
  }
  async function independentCopy(book, title, editor) {
    short(title, 120, "new book title");
    short(editor, 120, "copy editor");
    need(book.revisions.length < 256, "This book is at the edition history limit.");
    const library = crypto.randomUUID();
    const remap = new Map(),
      revisions = [];
    for (const source of book.revisions) {
      const revision = { ...source, parents: source.parents.map((parent) => remap.get(parent)) };
      revision.id = await revisionId(library, revision);
      remap.set(source.id, revision.id);
      revisions.push(revision);
    }
    const previous = revisions[revisions.length - 1];
    const credited = {
      ...previous,
      parents: [previous.id],
      title,
      editor,
      note: "Independent copy of " + book.library + " at " + book.head + ".",
    };
    credited.id = await revisionId(library, credited);
    revisions.push(credited);
    return validate({ ...book, library, head: credited.id, revisions });
  }
  function at(book, id) {
    const byId = new Map(book.revisions.map((r) => [r.id, r]));
    need(byId.has(id), "Unknown edition.");
    const keep = new Set([id]);
    for (const r of [...book.revisions].reverse()) {
      if (keep.has(r.id)) r.parents.forEach((p) => keep.add(p));
    }
    const revisions = book.revisions.filter((r) => keep.has(r.id));
    const digests = new Set(revisions.flatMap((r) => r.pages.map((p) => p[1])));
    return {
      ...book,
      head: id,
      revisions,
      articles: Object.fromEntries([...digests].map((k) => [k, book.articles[k]])),
    };
  }
  function compare(local, incoming) {
    need(
      local.library === incoming.library,
      "These books have different library IDs. Open the incoming file separately.",
    );
    const ours = new Set(local.revisions.map((r) => r.id));
    const theirs = new Set(incoming.revisions.map((r) => r.id));
    if (local.head === incoming.head) return { kind: "same" };
    if (ours.has(incoming.head)) return { kind: "included" };
    if (theirs.has(local.head)) return { kind: "advance", base: head(local) };
    const shared = local.revisions.filter((r) => theirs.has(r.id));
    const earlier = new Set(shared.flatMap((r) => r.parents));
    const bases = shared.filter((r) => !earlier.has(r.id));
    need(bases.length > 0, "No shared edition was found. Open the incoming file separately.");
    need(
      bases.length === 1,
      "Several equally recent common editions exist. Bring the changes together from one shared edition.",
    );
    return { kind: "merge", base: bases[0] };
  }
  function insertMissing(primary, secondary) {
    const out = [...primary];
    for (let i = secondary.length - 1; i >= 0; i--) {
      const id = secondary[i];
      if (out.includes(id)) continue;
      const next = secondary[i + 1];
      out.splice(next === undefined ? out.length : out.indexOf(next), 0, id);
    }
    return out;
  }
  function reconcile(local, incoming, base, choices = {}) {
    const before = draft(local, base),
      left = draft(local),
      right = draft(incoming);
    const conflicts = [],
      changes = [];
    function pick(key, label, original, mine, other) {
      if (same(mine, other)) return mine;
      if (same(other, original)) return mine;
      if (same(mine, original)) {
        changes.push({ label, original, other });
        return other;
      }
      conflicts.push({ key, label, original, mine, other });
      const choice = choices[key];
      if (
        choice &&
        typeof choice === "object" &&
        typeof choice.text === "string" &&
        typeof mine === "string" &&
        typeof other === "string"
      )
        return choice.text;
      return choice === "other" ? other : mine;
    }
    const result = {};
    for (const k of meta) result[k] = pick("book/" + k, "Book " + k, before[k], left[k], right[k]);
    const asMap = (d) => new Map(d.pages.map((p) => [p.id, p]));
    const b = asMap(before),
      l = asMap(left),
      r = asMap(right);
    const pages = new Map();
    for (const id of unique([...b.keys(), ...l.keys(), ...r.keys()])) {
      const old = b.get(id) ?? null,
        a = l.get(id) ?? null,
        c = r.get(id) ?? null;
      const label = (a || c || old).title;
      let merged;
      if (old && a && c) {
        merged = { id };
        for (const k of articleKeys)
          merged[k] = pick("page/" + id + "/" + k, label + " · " + k, old[k], a[k], c[k]);
      } else {
        merged = pick("page/" + id, label, old, a, c);
      }
      if (merged !== null) pages.set(id, merged);
    }
    const coreOrder = (map) =>
      [...map.keys()].filter((id) => pages.has(id) && b.has(id) && l.has(id) && r.has(id));
    const core = pick("book/order", "Reading order", coreOrder(b), coreOrder(l), coreOrder(r));
    const leftOrder = [...l.keys()].filter((id) => pages.has(id));
    const rightOrder = [...r.keys()].filter((id) => pages.has(id));
    const useRight = !same(core, coreOrder(l)) || choices["book/order"] === "other";
    const order = useRight ? insertMissing(rightOrder, leftOrder) : insertMissing(leftOrder, rightOrder);
    result.pages = order.map((id) => pages.get(id));
    return { result, conflicts, changes };
  }
  // Only local page fragments are active. Every other link or piece of markup stays plain text.
  function pageLinks(text) {
    const pattern = /\[((?:\\[\\[\]]|[^[\]\\\r\n]){1,160})\]\(#(?:book\/([a-z0-9][a-z0-9-]{0,63})\/)?page\/([a-z0-9][a-z0-9-]{0,63})\)/gu;
    const links = [];
    for (const match of text.matchAll(pattern)) {
      if (match.index && ["!", "\\"].includes(text[match.index - 1])) continue;
      links.push({
        start: match.index,
        end: match.index + match[0].length,
        label: match[1].replace(/\\([\\[\]])/g, "$1"),
        id: match[3],
        ...(match[2] ? { library: match[2] } : {}),
      });
    }
    return links;
  }
  function readingText(body) {
    const links = pageLinks(body);
    if (!links.length) return body;
    const parts = [];
    let cursor = 0;
    for (const link of links) {
      parts.push(body.slice(cursor, link.start), link.label);
      cursor = link.end;
    }
    return parts.join("") + body.slice(cursor);
  }
  function pageLink(label, id, library = "") {
    identifier(id);
    if (library) identifier(library);
    short(label, 160, "link text");
    return "[" + label.replace(/[\\[\]]/g, "\\$&") + "](#" + (library ? "book/" + library + "/" : "") + "page/" + id + ")";
  }
  function parseInput(raw) {
    if (!raw.trimStart().startsWith("<")) return JSON.parse(raw);
    const tag = '<script id="fieldbook-data" type="application/json">';
    const start = raw.indexOf(tag);
    const end = raw.indexOf("</" + "script>", start + tag.length);
    need(start >= 0 && end >= 0, "This file does not contain a Fieldbook edition.");
    return JSON.parse(raw.slice(start + tag.length, end));
  }
  return {
    validate,
    head,
    draft,
    commit,
    at,
    compare,
    reconcile,
    parseInput,
    pageLinks,
    pageLink,
    readingText,
    independentCopy,
    limit,
    fields,
    need,
    identifier,
    short,
    hash,
  };
})();
if (typeof module !== "undefined" && module.exports) module.exports = Fieldbook;
