/* SPDX-License-Identifier: Apache-2.0 */
"use strict";
const FieldbookUI = (() => {
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key === "class") node.className = value;
      else if (key === "value") node.value = value;
      else node.setAttribute(key, value === true ? "" : String(value));
    }
    for (const child of children.flat(Infinity)) if (child != null) node.append(child);
    return node;
  }
  const btn = (label, click, attrs = {}) =>
    el("button", { type: "button", onclick: click, ...attrs }, label);
  const p = (text, cls) => el("p", { class: cls }, text);
  function field(label, value, change, { multi, ...attrs } = {}) {
    const input = el(multi ? "textarea" : "input", {
      dir: "auto",
      ...attrs,
      oninput: (e) => change(e.target.value),
    });
    input.value = value;
    return el("label", { class: "field" }, label, input);
  }
  return { el, btn, p, field };
})();

const FieldbookFiles = (() => {
  let shell;
  function capture() {
    shell = document.documentElement.cloneNode(true);
    shell.querySelector("#fieldbook-data").textContent = "null";
    shell.querySelector("#shelf-data")?.replaceChildren();
  }
  function html(data, isShelf = false) {
    const copy = shell.cloneNode(true);
    copy.querySelector("#book-workspace").hidden = isShelf;
    if (!isShelf) copy.querySelectorAll("[data-shelf-only], #shelf-data").forEach((node) => node.remove());
    const title = isShelf ? data.title : Fieldbook.head(data).title;
    copy.querySelector("title").textContent = title + (isShelf ? " · Fieldbook Shelf" : " · Fieldbook");
    copy.querySelector(isShelf ? "#shelf-data" : "#fieldbook-data").textContent = JSON.stringify(
      data,
    ).replace(/</g, "\\u003c");
    return "<!doctype html>\n" + copy.outerHTML + "\n";
  }
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = FieldbookUI.el("a", { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function filename(data, shelf) {
    const title = shelf ? data.title : Fieldbook.head(data).title;
    const slug =
      title
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 55) || "fieldbook";
    return slug + "-" + data.head.slice(0, 10);
  }
  function download(data, { source = false, shelf = false } = {}) {
    const name = filename(data, shelf);
    const save = (data, path, type) => saveBlob(new Blob([data], { type: type + ";charset=utf-8" }), path);
    if (source)
      save(
        JSON.stringify(data) + "\n",
        name + (shelf ? ".shelf.json" : ".fieldbook.json"),
        "application/json",
      );
    else save(html(data, shelf), name + ".html", "text/html");
  }
  return { capture, html, download, saveBlob, filename };
})();
