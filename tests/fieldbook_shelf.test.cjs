const { test } = require("node:test");
const assert = require("node:assert/strict");
const F = require("../tfp_core_v4/fieldbook/book.js");
const S = require("../tfp_core_v4/fieldbook/shelf_model.js");
const Z = require("../tfp_core_v4/fieldbook/shelf_zip.js");

test("page links preserve labels and keep non-page targets literal", () => {
  const label = "Run [third] \\ field 漢字";
  const source = F.pageLink(label, "third");
  assert.deepEqual(
    F.pageLinks(source).map(({ label, id }) => [label, id]),
    [[label, "third"]],
  );
  assert.equal(F.readingText("See " + source + " today"), "See " + label + " today");
  for (const plain of [
    "[page](https://example.invalid)",
    "![diagram](#page/map)",
    "[local](#page/../x)",
    "<b>literal</b>",
  ])
    assert.equal(F.readingText(plain), plain);
});

test("comparison pairs stable IDs, distinguishes content and identifies real order changes", async () => {
  const a = await book(),
    initial = F.draft(a);
  initial.pages.push({ ...initial.pages[0], id: "extra", title: "Second page" });
  const two = await F.commit(a, initial, "Lee", "Two pages");
  const clone = await F.independentCopy(two, "Club copy", "Night group"),
    edited = F.draft(clone);
  edited.pages.reverse();
  edited.pages[1].section = "New room";
  edited.pages.unshift({ ...edited.pages[0], id: "arrival", title: "Arrival" });
  const next = await F.commit(clone, edited, "Lin", "Move and add a page");
  const compare = S.comparePages(two, next);
  assert.equal(compare.orderChanged, true);
  assert.deepEqual(
    compare.pages.map((r) => [r.id, r.kind, r.fields]),
    [
      ["supplies", "changed", ["section"]],
      ["extra", "same", []],
      ["arrival", "second", []],
    ],
  );
  assert.equal(S.comparePages(a, two).orderChanged, false);
  assert.equal(S.comparePages(next, two).pages.find((r) => r.id === "arrival").kind, "first");
});

function book(body = "Café supplies are on the shelf. دفتر الألوان.") {
  return F.commit(
    null,
    {
      title: "Club notes",
      summary: "An inventory",
      language: "eng",
      pages: [{ id: "supplies", title: "Paint stock", section: "Materials", body }],
    },
    "Luz",
    "First edition",
  );
}
function shelf(books = []) {
  return S.revise(
    { format: S.format, collection: "club", head: "", books },
    { title: "Club shelf", description: "Members’ books" },
  );
}

test("tab recovery restores exact book order, omissions and updates only against the original file", async () => {
  const [a, b, c, d] = await Promise.all(["A", "B", "C", "D"].map(book));
  const original = await shelf([a, b, c]);
  const edited = await F.commit(a, { ...F.draft(a), title: "Changed" }, "Ada", "Rename");
  const next = await S.revise(original, { title: "Our library", books: [c, edited, d] });
  const draft = JSON.parse(JSON.stringify(S.recoveryDraft(original, next)));
  assert.deepEqual(draft.shelf.books, [c.head, edited, d]);
  assert.deepEqual(await S.restoreDraft(original, draft), next);
  await assert.rejects(S.restoreDraft(next, draft), /different collection/);
  draft.shelf.books[0] = d.head;
  await assert.rejects(S.restoreDraft(original, draft), /missing/);
  draft.shelf.books[0] = b.head;
  await assert.rejects(S.restoreDraft(original, draft), /fingerprint/);
  const empty = await shelf([]);
  assert.deepEqual(await S.restoreDraft(original, S.recoveryDraft(original, empty)), empty);
});

test("copy report preserves book identities, direction of edits and order of shared books", async () => {
  const [a, b, c, d] = await Promise.all(["A", "B", "C", "D"].map(book));
  const draft = F.draft(a);
  draft.title = "Renamed";
  const next = await F.commit(a, draft, "Ana", "Rename it");
  draft.title = "Another title";
  const fork = await F.commit(a, draft, "Lin", "Rename it here");
  const tab = await shelf([next, b, c]);
  const incoming = await shelf([b, a, d]);
  const report = S.compareShelves(tab, incoming);
  assert.equal(report.same, false);
  assert.equal(report.orderChanged, true);
  assert.deepEqual(report.books.map((entry) => entry.kind), ["included", "tabOnly", "fileOnly"]);
  assert.equal(report.books[0].here, next);
  assert.equal(report.books[0].there, a);
  assert.equal(S.compareShelves(incoming, tab).books[0].kind, "advance");
  assert.equal(S.compareShelves(tab, await shelf([fork])).books[0].kind, "merge");
  const sameOrder = await shelf([d, next, c]);
  assert.equal(S.compareShelves(tab, sameOrder).orderChanged, false);
  const other = await S.revise(tab, { collection: "other", title: "A", description: "B" });
  assert.deepEqual(S.compareShelves(tab, other), {
    same: false, metadata: ["collection", "title", "description"], orderChanged: false, books: [],
  });
  assert.equal(S.compareShelves(tab, structuredClone(tab)).same, true);
});

test("check the intended viewer in a workshop or Markdown ZIP and reject ambiguous roots", async () => {
  const workshop = await Z.write([["START HERE.txt", "guide"], ["Garage-Library.html", "shelf"]]);
  assert.equal(await Z.read(workshop, 1024), "shelf");
  const markdown = await Z.open(await Z.write([["Open Markdown Project.html", "pages"]]));
  assert.equal(Z.rootEdition(markdown), undefined);
  assert.equal(await Z.rootEdition(markdown, true).read(1024), "pages");
  const double = await Z.write([["Open Shelf.html", "shelf"], ["Garage-Library.html", "other"]]);
  await assert.rejects(Z.read(double, 1024), /More than one/);
  assert.throws(() => Z.rootEdition([...markdown, ...markdown], true), /More than one/);
});

test("a numeric search term does not match the middle of a source hash or a longer number", async () => {
  const unrelated = await book("indexed_commit: c57647ad\nCodes last five minutes.\nRead auth.ts:47.\n147 minutes");
  const actual = await book("indexed_commit: c57647ad\nWait for 47 minutes.");
  const index = S.index([unrelated, actual]);
  const hits = S.search(index, "47 minutes");
  assert.deepEqual(hits.map(hit => hit.book.library), [actual.library]);
  assert.equal(hits[0].snippet, "Wait for 47 minutes.");
  assert.equal(S.search(index, "57647").length, 2);
  assert.equal(S.locate("c57647ad", "47 minutes"), null);
  assert.deepEqual(S.locate("45 minutes, then 47.", "47 minutes"), [17, 19]);
  assert.deepEqual(S.locate("147 minutes or 47 minutes", "47 minutes"), [15, 25]);
});

test("order, identities and metadata define the shelf, and input must be intact", async () => {
  assert.equal((await S.validate(await shelf())).books.length, 0);
  const a = await book(),
    b = await book();
  const original = await shelf([a, b]);
  assert.equal((await S.validate(original)).head, original.head);
  assert.notEqual((await S.revise(original, { books: [b, a] })).head, original.head);
  assert.notEqual((await S.revise(original, { description: "A new club" })).head, original.head);
  await assert.rejects(S.revise(original, { books: [a, a] }), /Duplicate/);
  await assert.rejects(shelf(Array(65).fill(a)), /64/);
  const broken = structuredClone(original);
  Object.values(broken.books[1].articles)[0].body += "!";
  await assert.rejects(S.validate(broken), /fingerprint mismatch/);
  await assert.rejects(S.validate({ ...original, books: [b, a] }), /fingerprint mismatch/);
});

test("search respects page fields, book scope and the current edition", async () => {
  const a = await book(),
    b = await book("Use binder clips.");
  const changed = F.draft(a);
  changed.pages[0].body = "Use a metallic ruler.";
  const next = await F.commit(a, changed, "Sol", "Replace the inventory.");
  const index = S.index([a, b]);
  const pages = (query, filter) => S.search(index, query, filter).filter((hit) => hit.page);
  assert.equal(pages("club café materials")[0].book.library, a.library);
  assert.equal(pages("cafe")[0].page.id, "supplies");
  assert.equal(pages("دفتر الألوان").length, 1);
  assert.equal(pages("binder", a.library).length, 0);
  assert.equal(S.search(S.index([next]), "cafe").length, 0);
  assert.equal(S.search(S.index([next]), "ruler")[0].page.id, "supplies");
  assert.deepEqual(S.locate("ﬃe\u0301 river", "river"), [4, 9]);
  assert.deepEqual(S.locate("ﬀe\u0301 river", "e"), [1, 2]);
  assert.equal(S.locate("pencils", "rollers"), null);
  assert.equal(S.classify([a], b).kind, "add");
  assert.equal(S.classify([a], next).kind, "advance");
  assert.equal(S.classify([next], a).kind, "included");
  assert.equal(S.put([a, b], next)[1], b);
});

test("a remix keeps every contributor and parent in a new book lineage", async () => {
  const a = await book();
  const changed = F.draft(a);
  changed.pages[0].body += " An addition.";
  const next = await F.commit(a, changed, "Sol", "Second edition");
  const copy = await F.independentCopy(next, "Club edition", "River");
  await F.validate(copy);
  assert.deepEqual(
    copy.revisions.map((r) => r.editor),
    ["Luz", "Sol", "River"],
  );
  assert.equal(copy.revisions[1].parents[0], copy.revisions[0].id);
  assert.equal(F.head(copy).parents[0], copy.revisions[1].id);
  assert.ok(F.head(copy).note.includes(next.library) && F.head(copy).note.includes(next.head));
  assert.equal(S.classify([next], copy).kind, "add");
  assert.equal(F.head(next).title, "Club notes");
  assert.deepEqual(copy.articles, next.articles);
});

test("ZIP round-trip accepts independent loose members and rejects a truncated or damaged root", async () => {
  const content = "shelf Δ ".repeat(50);
  const zipped = await Z.write([
    ["Open Shelf.html", content],
    ["books/example.html", "an individual book"],
  ]);
  assert.equal(await Z.read(zipped, 4096), content);
  await assert.rejects(Z.read(zipped, 10));
  await assert.rejects(Z.read(zipped.slice(0, zipped.size - 2), 4096));
  await assert.rejects(Z.read(await Z.write([["books/example.html", "one"]]), 4096), /No root/);
  const damaged = new Uint8Array(await (await Z.write([["Open Shelf.html", "x"]])).arrayBuffer());
  damaged[30 + "Open Shelf.html".length] ^= 1;
  await assert.rejects(Z.read(new Blob([damaged]), 4096), /checksum/);
});
