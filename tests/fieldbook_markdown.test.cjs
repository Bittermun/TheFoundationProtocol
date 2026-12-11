const { test } = require("node:test");
const assert = require("node:assert/strict");
const F = require("../tfp_core_v4/fieldbook/book.js");
const S = require("../tfp_core_v4/fieldbook/shelf_model.js");
const M = require("../tfp_core_v4/fieldbook/shelf_markdown.js");
const Z = require("../tfp_core_v4/fieldbook/shelf_zip.js");

const options = { rootName: "Club", editor: "Lin", note: "Bring in club notes." };
const files = (pairs) =>
  pairs.map(([path, value]) => ({ path, size: Buffer.byteLength(value), read: async () => value }));
const importPairs = (pairs, settings = {}) => M.importNotes(files(pairs), { ...options, ...settings });
const collection = (books) =>
  S.revise(
    {
      format: S.format,
      collection: "club",
      title: "Club notes",
      description: "Shared books.",
      books: [],
      head: "",
    },
    { books },
  );
const key = (p) => p.endsWith(".md") && p.startsWith("books/");
const src = [
  [
    "Garden/Week 1/start.md",
    "# Start\n\nTry [the soil](<../Soil sample.md>) and [the stencil](../../Press/print.md).\n\n" +
      "Literal \x60[soil](../Soil.md)\x60 and [unfiled](missing.md).",
  ],
  ["Garden/Soil sample.md", "# Soil sample\n\nLook for earthworms."],
  ["Press/print.md", "# Print\n\nUse the lavender stencil."],
];
test("ordinary folders retain chapter text and connect relative links across books and sections", async () => {
  const r = await importPairs(
    src.concat([
      ["Garden/photo.png", "ignored"],
      [".git/config.txt", "ignored"],
    ]),
  );
  assert.deepEqual(r.counts, {
    files: 3,
    ignored: 2,
    connected: 2,
    unresolved: 1,
    unchanged: 0,
    kept: 0,
    added: 2,
    revised: 0,
  });
  const [garden, press] = r.books;
  const start = F.draft(garden).pages.find((p) => p.title === "Start");
  assert.equal(start.section, "Week 1");
  const [within, cross] = F.pageLinks(start.body);
  assert.deepEqual([within.label, cross.label, cross.library], ["the soil", "the stencil", press.library]);
  assert.ok(
    start.body.includes("[unfiled](missing.md)") && start.body.includes("\x60[soil](../Soil.md)\x60"),
  );
  assert.deepEqual((await importPairs([...src].reverse())).books, r.books);
  assert.equal(F.pageLinks("![stencil](#book/" + press.library + "/page/" + cross.id + ")").length, 0);
});

test("text export, ZIP packing, moved folder and unchanged round trip recover the exact shelf heads", async () => {
  const base = await collection((await importPairs(src)).books),
    members = [...M.entries(base, "offline viewer")];
  const paths = members.filter(([p]) => key(p));
  assert.equal(paths.length, 3);
  assert.ok(paths.find(([p]) => p.includes("-start__"))[1].includes("../02-press__"));
  const packed = await Z.write(members.map(([p, t]) => ["Moved project/" + p, t]));
  const got = await M.importNotes(await Z.open(packed), {
    ...options,
    rootName: "renamed archive",
    zipped: true,
  });
  assert.deepEqual(got.books, base.books);
  assert.equal(got.counts.unchanged, 3);
  const crlf = members.map(([p, t]) => [p, key(p) ? t.replace(/\n/g, "\r\n") : t]);
  assert.deepEqual((await importPairs(crlf)).books, base.books);
});

test("an external edit, new book and omitted page can merge with a later local revision", async () => {
  const base = await collection((await importPairs(src)).books);
  const members = [...M.entries(base)].filter(([p]) => !p.includes("-soil-sample__"));
  const i = members.findIndex(([p]) => p.includes("-start__"));
  const [old, text] = members[i];
  members[i] = [
    old.replace("-start__", "-revised__"),
    text.replace("# Start", "# New start") + "\n\nMeasure at noon.",
  ];
  members.push(["books/Field trip/Québec.md", "# Québec\n\nCedar and snow."]);
  const incoming = await importPairs(members, { editor: "Rae" });
  assert.equal(incoming.counts.kept, 1);
  assert.equal(incoming.counts.revised, 1);
  assert.equal(incoming.books.length, 3);
  const original = base.books[0],
    revised = incoming.books[0];
  assert.equal(F.head(revised).editor, "Rae");
  assert.deepEqual(F.head(revised).parents, [original.head]);
  const originalForm = F.draft(original);
  originalForm.summary = "Our local margin note.";
  const local = await F.commit(original, originalForm, "Pia", "Record the local note.");
  assert.equal(S.classify([local], revised).kind, "merge");
  assert.equal(S.classify([revised], original).kind, "included");
  assert.equal(F.pageLinks(F.draft(revised).pages.find((p) => p.title === "New start").body).length, 2);
  assert.ok(F.draft(revised).pages.some((p) => p.title === "Soil sample"));
  assert.equal(incoming.books[1].head, base.books[1].head);
});

test("full books split without dropping pages and new editions can receive more companion volumes", async () => {
  const numbered = Array.from({ length: 34 }, (_, i) => [
    "Book/" + String(i + 1).padStart(2, "0") + ".md",
    "# Page " + (i + 1) + "\n\nRecord " + i,
  ]);
  numbered[0][1] += "\n\n[Last](34.md)";
  const r = await importPairs(numbered);
  assert.deepEqual(
    r.books.map((b) => F.head(b).pages.length),
    [32, 2],
  );
  assert.equal(F.pageLinks(F.draft(r.books[0]).pages[0].body)[0].library, r.books[1].library);
  let base = await collection(r.books);
  for (const name of ["extra", "another"]) {
    const members = [...M.entries(base)],
      folder = members
        .find(([p]) => key(p))[0]
        .split("/")
        .slice(0, 2)
        .join("/");
    members.push([folder + "/" + name + ".md", "# Added " + name + "\n\nFresh notes."]);
    const next = await importPairs(members);
    assert.equal(next.books.length, base.books.length + 1);
    base = await collection(next.books);
  }
});

test("bad pages and incomplete project identities fail before any partial edition is applied", async () => {
  const base = await collection((await importPairs(src)).books);
  const initial = JSON.stringify(base),
    snapshot = [...M.entries(base)];
  await assert.rejects(importPairs(snapshot.filter(([p]) => p !== M.marker)), /complete Markdown project/);
  const page = snapshot.find(([p]) => key(p));
  await assert.rejects(
    importPairs([...snapshot, [page[0].replace(/\/\d\d-([^/]+\.md)$/, "/99-$1"), page[1]]]),
    /same original page/,
  );
  await assert.rejects(importPairs([["Notes/bad.md", "# Empty\n\n"]]), /bad.md/);
  await assert.rejects(
    importPairs([
      ["Notes/x.md", "Hi"],
      ["Notes/x.md", "Bye"],
    ]),
    /same normalized path/,
  );
  await assert.rejects(importPairs([["../outside.md", "Held"]]), /Unsupported filename/);
  await assert.rejects(
    importPairs([[M.marker, JSON.stringify({ ...base, title: "Changed" })], ...src]),
    /fingerprint mismatch/,
  );
  assert.equal(JSON.stringify(base), initial);
});
