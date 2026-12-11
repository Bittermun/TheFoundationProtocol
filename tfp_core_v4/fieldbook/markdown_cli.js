/* SPDX-License-Identifier: Apache-2.0 */
"use strict";
// Optional Node 22+ frontend to the same converter that runs in the portable shelf.
const fs = require("node:fs/promises");
const { openAsBlob } = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const F = require("./book.js");
const S = require("./shelf_model.js");
const Z = require("./shelf_zip.js");
const M = require("./shelf_markdown.js");

async function folderEntries(root) {
  const entries = [];
  async function visit(dir, prefix) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || ["node_modules", "__MACOSX"].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const name = prefix + entry.name;
      if (entry.isDirectory()) {
        await visit(full, name + "/");
      } else if (entry.isFile()) {
        const file = await openAsBlob(full);
        entries.push({
          path: name,
          size: file.size,
          read: async (limit) => {
            F.need(file.size <= limit, name + " exceeds the input limit.");
            return new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
          },
        });
      }
    }
  }
  await visit(root, "");
  return entries;
}

async function publish(filename, bytes) {
  const target = path.resolve(filename);
  const handle = await fs.open(target, "wx");
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await fs.unlink(target);
    throw error;
  }
  await handle.close();
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string" },
      editor: { type: "string" },
      note: { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      help: { type: "boolean" },
    },
  });
  const [action, input] = positionals;
  if (values.help || positionals.length !== 2 || !["import", "export"].includes(action) || !values.out) {
    const usage =
      "node markdown_cli.js import FOLDER_OR_ZIP --editor NAME --out SHELF.json [--note TEXT] [--title TITLE] [--description TEXT]\n" +
      "node markdown_cli.js export SHELF.html_OR_json --out MARKDOWN.zip";
    if (values.help) return console.log(usage);
    throw new Error(usage);
  }
  const src = path.resolve(input),
    stat = await fs.stat(src);
  if (action === "export") {
    F.need(
      stat.isFile() && stat.size <= S.maxFileBytes,
      "Choose a shelf HTML or JSON within the shelf input limit.",
    );
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await fs.readFile(src));
    const shelf = await S.validate(S.parseInput(text));
    const blob = await Z.write(M.entries(shelf, text.trimStart().startsWith("<") ? text : ""));
    await publish(values.out, new Uint8Array(await blob.arrayBuffer()));
    console.log(
      JSON.stringify({ collection: shelf.collection, head: shelf.head, books: shelf.books.length }),
    );
    return;
  }
  F.need(values.editor?.trim(), "Supply an editor credit using --editor.");
  const zipped = stat.isFile();
  F.need(!zipped || /\.zip$/i.test(src), "Choose a directory or .zip file.");
  const rootName = zipped ? path.basename(src).replace(/\.zip$/i, "") : path.basename(src);
  const entries = zipped ? await Z.open(await openAsBlob(src)) : await folderEntries(src);
  const result = await M.importNotes(entries, {
    rootName,
    editor: values.editor,
    note: values.note || "Import the Markdown collection.",
    zipped,
  });
  const base = result.base || {
    format: S.format,
    collection: "md-shelf-" + (await F.hash(["markdown-shelf", result.rootName])).slice(0, 32),
    title: result.rootName,
    description: "A collection of editable Markdown notes.",
    books: [],
    head: "",
  };
  const shelf = await S.revise(base, {
    books: result.books,
    title: values.title ?? base.title,
    description: values.description ?? base.description,
  });
  await S.validate(shelf);
  await publish(values.out, JSON.stringify(shelf) + "\n");
  console.log(JSON.stringify({ collection: shelf.collection, head: shelf.head, ...result.counts }));
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
