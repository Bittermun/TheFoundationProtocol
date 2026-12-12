/* SPDX-License-Identifier: Apache-2.0 */
"use strict";

// A ZIP handoff can be opened by the operating system. Import reads only its
// named root edition; it never installs archive members on the host filesystem.
const FieldbookZip = (() => {
  const local = 0x04034b50,
    central = 0x02014b50,
    end = 0x06054b50;
  const utf8 = 0x0800,
    stored = 0,
    deflated = 8,
    dosDate = 33;
  const encoder = new TextEncoder();
  const table = Uint32Array.from({ length: 256 }, (_, byte) => {
    let value = byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    return value >>> 0;
  });
  function crc(chunk, state = 0xffffffff) {
    for (const byte of chunk) state = (state >>> 8) ^ table[(state ^ byte) & 255];
    return state >>> 0;
  }
  function header(...fields) {
    const view = new DataView(new ArrayBuffer(fields.reduce((n, [width]) => n + width, 0)));
    let offset = 0;
    for (const [width, value] of fields) {
      if (width === 4) view.setUint32(offset, value, true);
      else view.setUint16(offset, value, true);
      offset += width;
    }
    return new Uint8Array(view.buffer);
  }
  async function write(entries, onEntry = () => {}) {
    const contents = [],
      directory = [];
    let offset = 0,
      dirBytes = 0,
      count = 0;
    for (const [path, source] of entries) {
      onEntry(path);
      const name = encoder.encode(path),
        plain = encoder.encode(source);
      let payload = new Blob([plain]),
        method = stored,
        compressor;
      try {
        compressor = new CompressionStream("deflate-raw");
      } catch {
        /* stored ZIP works offline too */
      }
      if (compressor) {
        const compressed = await new Response(payload.stream().pipeThrough(compressor)).blob();
        if (compressed.size < payload.size) {
          payload = compressed;
          method = deflated;
        }
      }
      const shared = [
        [2, 20],
        [2, utf8],
        [2, method],
        [2, 0],
        [2, dosDate],
        [4, ~crc(plain) >>> 0],
        [4, payload.size],
        [4, plain.length],
        [2, name.length],
        [2, 0],
      ];
      const start = header([4, local], ...shared);
      const index = header([4, central], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]);
      contents.push(start, name, payload);
      directory.push(index, name);
      offset += start.length + name.length + payload.size;
      dirBytes += index.length + name.length;
      count++;
    }
    const tail = header(
      [4, end],
      [2, 0],
      [2, 0],
      [2, count],
      [2, count],
      [4, dirBytes],
      [4, offset],
      [2, 0],
    );
    return new Blob([...contents, ...directory, tail], { type: "application/zip" });
  }
  function* members(shelf) {
    yield ["Open Shelf.html", FieldbookFiles.html(shelf, true)];
    yield [
      "Start here.txt",
      [
        shelf.title,
        shelf.description,
        "",
        "Extract this ZIP and open Open Shelf.html in a browser.",
        ...shelf.books.map(
          (book) => "• " + Fieldbook.head(book).title + " — " + Fieldbook.head(book).summary,
        ),
        "",
        "Choose Remix to make your own version of a book. After editing, choose Save book to shelf and Download collection. The arrow beside the download offers another ZIP. Use Check a copy to verify your saved file before closing the tab. Each HTML in the books folder also opens independently.",
        "",
      ].join("\r\n"),
    ];
    const files = [];
    for (const book of shelf.books) {
      const filename = "books/book-" + book.library + ".html";
      files.push(filename);
      yield [filename, FieldbookFiles.html(book)];
    }
    yield [
      "shelf-manifest.json",
      JSON.stringify(
        {
          format: "tfp-fieldbook-shelf-project/1",
          collection: shelf.collection,
          title: shelf.title,
          description: shelf.description,
          books: files,
        },
        null,
        2,
      ) + "\n",
    ];
  }
  function need(value, message = "Incomplete or unsupported Fieldbook ZIP.") {
    if (!value) throw new Error(message);
  }
  const part = async (file, start, length) =>
    new DataView(await file.slice(start, start + length).arrayBuffer());
  function findEnd(view) {
    for (let i = view.byteLength - 22; i >= 0; i--) {
      if (view.getUint32(i, true) === end && i + 22 + view.getUint16(i + 20, true) === view.byteLength)
        return i;
    }
    throw new Error("Could not find the ZIP directory. Extract the HTML or choose a complete ZIP.");
  }
  async function open(file) {
    need(file.size >= 22 && file.size <= 512 * 1024 * 1024, "Choose a ZIP smaller than 512 MiB.");
    const tailLength = Math.min(file.size, 65557),
      tail = await part(file, file.size - tailLength, tailLength);
    const i = findEnd(tail),
      total = tail.getUint16(i + 10, true),
      dirLen = tail.getUint32(i + 12, true),
      offset = tail.getUint32(i + 16, true);
    need(
      !tail.getUint16(i + 4, true) && !tail.getUint16(i + 6, true) && tail.getUint16(i + 8, true) === total,
    );
    need(total <= 8192 && dirLen <= 2 * 1024 * 1024 && offset + dirLen === file.size - tailLength + i);
    const dir = await part(file, offset, dirLen);
    const entries = [];
    let pos = 0;
    for (let n = 0; n < total; n++) {
      need(pos + 46 <= dirLen && dir.getUint32(pos, true) === central);
      const nameLen = dir.getUint16(pos + 28, true),
        next = pos + 46 + nameLen + dir.getUint16(pos + 30, true) + dir.getUint16(pos + 32, true);
      need(next <= dirLen);
      const name = new TextDecoder().decode(new Uint8Array(dir.buffer, pos + 46, nameLen));
      const entry = {
          name,
          flags: dir.getUint16(pos + 8, true),
          method: dir.getUint16(pos + 10, true),
          crc: dir.getUint32(pos + 16, true),
          packed: dir.getUint32(pos + 20, true),
          size: dir.getUint32(pos + 24, true),
          start: dir.getUint32(pos + 42, true),
      };
      entries.push({ path: name, size: entry.size, read: (limit) => readEntry(file, entry, offset, limit) });
      pos = next;
    }
    need(pos === dirLen);
    return entries;
  }
  async function readEntry(file, entry, offset, maxBytes) {
    need(
      !(entry.flags & ~0x080e) &&
        [stored, deflated].includes(entry.method) &&
        entry.size <= maxBytes &&
        entry.start + 30 <= offset,
    );
    const loc = await part(file, entry.start, 30);
    need(
      loc.getUint32(0, true) === local &&
        loc.getUint16(6, true) === entry.flags &&
        loc.getUint16(8, true) === entry.method,
    );
    const nameLen = loc.getUint16(26, true),
      begin = entry.start + 30 + nameLen + loc.getUint16(28, true);
    need(
      begin + entry.packed <= offset &&
        (await file.slice(entry.start + 30, entry.start + 30 + nameLen).text()) === entry.name,
    );
    if (!(entry.flags & 8))
      need(
        loc.getUint32(14, true) === entry.crc &&
          loc.getUint32(18, true) === entry.packed &&
          loc.getUint32(22, true) === entry.size,
      );
    let stream = file.slice(begin, begin + entry.packed).stream();
    if (entry.method === deflated) {
      let decoder;
      try {
        decoder = new DecompressionStream("deflate-raw");
      } catch {
        throw new Error("Extract this ZIP and choose Open Shelf.html in this browser.");
      }
      stream = stream.pipeThrough(decoder);
    }
    const reader = stream.getReader(),
      text = new TextDecoder("utf-8", { fatal: true }),
      chunks = [];
    let bytes = 0,
      checksum = 0xffffffff;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.length;
        need(bytes <= entry.size, "The ZIP edition exceeds its declared size.");
        checksum = crc(value, checksum);
        chunks.push(text.decode(value, { stream: true }));
      }
      chunks.push(text.decode());
      need(
        bytes === entry.size && ~checksum >>> 0 === entry.crc,
        "The ZIP edition failed its size or checksum check.",
      );
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    return chunks.join("");
  }
  function rootEdition(index, includeMarkdown = false) {
    const names = ["Open Shelf.html", "Open Fieldbook.html", "Garage-Library.html"];
    if (includeMarkdown) names.push("Open Markdown Project.html");
    const matches = index.filter((e) => names.includes(e.path));
    need(matches.length <= 1, "More than one root edition is present. Extract the ZIP and choose one HTML.");
    return matches[0];
  }
  async function read(file, maxBytes, index) {
    const entry = rootEdition(index || await open(file));
    need(entry, "No root Fieldbook HTML was found. For Markdown, choose Markdown folder or ZIP in Import books.");
    return entry.read(maxBytes);
  }
  return { make: (shelf, onEntry) => write(members(shelf), onEntry), open, read, rootEdition, write };
})();
if (typeof module !== "undefined" && module.exports) module.exports = FieldbookZip;
