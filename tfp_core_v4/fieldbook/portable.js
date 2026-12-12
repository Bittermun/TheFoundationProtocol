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
  // The native picker remains keyboard accessible. The result keeps the
  // complete filename visible, including on narrow screens.
  function copyPicker(label, accept, check) {
    const input = el("input", { type: "file", accept, "aria-label": label });
    const result = el("div", { class: "copy-result", role: "status", tabindex: "-1" });
    const area = el("div", { class: "copy-control" },
      el("label", { class: "copy-picker" }, input, el("span", {}, label)), result);
    const current = () => !!input.closest("dialog[open]") && input.isConnected;
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      input.disabled = true;
      result.removeAttribute("data-state");
      result.replaceChildren("Checking “" + file.name + "”…");
      const show = (state, heading, ...nodes) => {
        if (!current()) return;
        result.dataset.state = state;
        result.replaceChildren(
          el("h3", {}, heading),
          el("bdi", { class: "copy-file" }, file.name),
          ...nodes.filter((node) => node != null),
        );
        result.focus({ preventScroll: true });
        result.scrollIntoView({ block: "nearest" });
      };
      try {
        await check(file, current, show);
      } catch (e) {
        show("error", "Couldn’t check this file", p(e instanceof SyntaxError
          ? "Choose a complete Fieldbook download. The saved data could not be read."
          : e.message || String(e)));
      } finally {
        input.disabled = false;
        input.value = "";
      }
    };
    return area;
  }
  return { el, btn, p, field, copyPicker };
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
  // Keep the original file's recovery separate from a renamed duplicate
  // opened in the same tab. Updating a copy never changes the embedded data.
  function recovery(kind, head) {
    const key = "tfp-" + kind + "-draft/" + head + "/" + location.pathname;
    return {
      read() {
        try {
          return JSON.parse(sessionStorage.getItem(key));
        } catch {
          return null;
        }
      },
      keep(data) {
        try {
          if (data) sessionStorage.setItem(key, JSON.stringify(data));
          else sessionStorage.removeItem(key);
          return true;
        } catch {
          // An older, smaller version should never masquerade as the latest save.
          try {
            sessionStorage.removeItem(key);
          } catch {
            /* Storage can be entirely disabled. */
          }
          return false;
        }
      },
    };
  }
  function htmlBlob(data, shelf = false) {
    return new Blob([html(data, shelf)], { type: "text/html;charset=utf-8" });
  }
  async function sameBytes(file, expected) {
    if (file.size !== expected.size) return false;
    const chunk = 256 * 1024;
    for (let start = 0; start < file.size; start += chunk) {
      const [a, b] = await Promise.all(
        [file, expected].map((blob) => blob.slice(start, start + chunk).arrayBuffer()),
      );
      const other = new Uint8Array(b);
      if (new Uint8Array(a).some((byte, i) => byte !== other[i])) return false;
    }
    return true;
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
    else saveBlob(htmlBlob(data, shelf), name + ".html");
  }
  return { capture, html, htmlBlob, download, saveBlob, filename, recovery, sameBytes };
})();
