const { test } = require("node:test");
const assert = require("node:assert/strict");
const F = require("../tfp_core_v4/fieldbook/book.js");

function page(id) {
  return { id, title: "Page " + id, section: "Notes", body: "Original text for " + id };
}

function initial(pages = ["a", "b", "c"]) {
  return F.commit(null, {
    title: "Local atlas", summary: "A local collection", language: "eng", pages: pages.map(page),
  }, "Club", "First edition");
}

async function branch(parent, name, edit) {
  const form = F.draft(parent);
  edit(form);
  return F.commit(parent, form, name, "Changes by " + name);
}

test("independent fields, insertions and a one-sided reorder survive a merge", async () => {
  const root = await initial();
  const mine = await branch(root, "Rin", d => {
    d.pages[0].title = "North gate";
    d.pages.splice(1, 0, page("extra"));
  });
  const other = await branch(root, "Kim", d => {
    d.pages[0].body = "Meet at the library.";
    d.pages.reverse();
  });
  const base = F.compare(mine, other).base;
  const merged = F.reconcile(mine, other, base);
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(merged.result.pages.filter(p => p.id !== "extra").map(p => p.id), ["c", "b", "a"]);
  assert.equal(merged.result.pages.find(p => p.id === "a").title, "North gate");
  assert.equal(merged.result.pages.find(p => p.id === "a").body, "Meet at the library.");
  const book = await F.commit(mine, merged.result, "Editor", "Combine the two editions", other);
  assert.deepEqual(F.head(book).parents, [mine.head, other.head]);
  assert.deepEqual(F.at(book, other.head), other);
  assert.deepEqual(F.at(book, root.head), root);
  assert.equal(F.compare(root, book).kind, "advance");
  assert.equal(F.compare(book, mine).kind, "included");
  assert.equal(F.compare(book, book).kind, "same");
});

test("every pair of keep, edit and delete decisions retains its three-way semantics", async () => {
  const root = await initial();
  const old = F.draft(root).pages[0].body;
  const variants = [old, "first", "second", null];
  for (const a of variants) {
    for (const b of variants) {
      const fork = (name, value) => branch(root, name, d => {
        d.pages.push(page(name));
        if (value === null) d.pages.shift();
        else d.pages[0].body = value;
      });
      const mine = await fork("left", a), other = await fork("right", b);
      const merged = F.reconcile(mine, other, F.head(root));
      const conflict = a !== b && a !== old && b !== old;
      assert.equal(merged.conflicts.length, Number(conflict));
      const choice = conflict ? { [merged.conflicts[0].key]: "other" } : {};
      const result = F.reconcile(mine, other, F.head(root), choice).result;
      const expected = a === b || b === old ? a : b;
      assert.equal(result.pages.find(p => p.id === "a")?.body ?? null, expected);
      assert.ok(result.pages.some(p => p.id === "left"));
      assert.ok(result.pages.some(p => p.id === "right"));
    }
  }
});

test("competing reading orders can be resolved without losing either contributor", async () => {
  const root = await initial();
  const mine = await branch(root, "L", d => d.pages.unshift(d.pages.pop()));
  const other = await branch(root, "R", d => d.pages.reverse());
  const merged = F.reconcile(mine, other, F.head(root));
  assert.deepEqual(merged.conflicts.map(c => c.key), ["book/order"]);
  const selected = F.reconcile(mine, other, F.head(root), { "book/order": "other" });
  assert.deepEqual(selected.result.pages.map(p => p.id), ["c", "b", "a"]);
});

test("ambiguous merge bases and unrelated libraries are reported", async () => {
  const root = await initial(), different = await initial();
  assert.throws(() => F.compare(root, different), /different library/);
  const l = await branch(root, "L", d => { d.pages[0].body = "L"; });
  const r = await branch(root, "R", d => { d.pages[0].body = "R"; });
  const a = await F.commit(l, F.draft(l), "A", "First merge", r);
  const b = await F.commit(r, F.draft(r), "B", "Second merge", l);
  assert.throws(() => F.compare(a, b), /Several equally recent/);
});

test("page limits apply to publication; content remains intact after a refused edit", async () => {
  const root = await initial(Array.from({length: 32}, (_,i) => "p" + i));
  const draft = F.draft(root);
  draft.pages.push(page("extra"));
  await assert.rejects(F.commit(root, draft, "Kim", "Too many pages"), /1 to 32/);
  assert.equal(F.head(root).pages.length, 32);
  const changed = structuredClone(root);
  Object.values(changed.articles)[0].body += "altered";
  await assert.rejects(F.validate(changed), /fingerprint/);
});
