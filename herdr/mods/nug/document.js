// One open file: its editor, what was last read from disk, and what differs.
import { EditorState } from "gpui-base";
import { readTextFile, settings, theme, writeTextFile } from "herdr";
import { changes, without } from "./diff.js";

// The languages Herdr's editor colors; related ones borrow the closest.
const LANGUAGE = {
  js: "js", mjs: "js", cjs: "js", jsx: "js", ts: "js", tsx: "js", mts: "js", cts: "js", py: "python", sql: "sql", php: "php",
  json: "json", jsonc: "json", yaml: "yaml", yml: "yaml", toml: "yaml", css: "css", scss: "css", html: "html", vue: "html",
  svelte: "html", svg: "html", xml: "html", sh: "bash", zsh: "bash", bash: "bash", md: "md", mdx: "md", rs: "rust", go: "go",
};
const NAMES = {
  js: "JavaScript", jsx: "JavaScript", ts: "TypeScript", tsx: "TypeScript", py: "Python", sql: "SQL", php: "PHP", json: "JSON",
  yaml: "YAML", yml: "YAML", toml: "TOML", css: "CSS", scss: "SCSS", html: "HTML", sh: "Shell", md: "Markdown", go: "Go", rs: "Rust",
};
// Herdr colors the whole text again at every key, about 3 ms per KB. Up to the first limit that
// goes unnoticed; between the two the colors go once the person starts typing; past the
// second, opening alone would hold up the window.
const COLORED_WHILE_TYPING = 40000;
const COLORED = 200000;
const AROUND = 8; // lines kept in view around a place someone jumps to

export const BELOW = 60; // empty space under the last line

const fontSize = () => settings().font_size ?? 13;
export const lineHeight = () => Math.round(fontSize() * 1.55);

const ending = (path) => /\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? "";
export const languageName = (path) => NAMES[ending(path)] ?? "Teks";

// How the file indents, from its first indented line.
function indent(text) {
  const found = /^(\t|  +)\S/m.exec(text)?.[1];
  return !found ? {} : found === "\t" ? { hard_tabs: true, tab_size: 4 } : { tab_size: found.length === 4 || found.length === 8 ? 4 : 2 };
}

export class Document {
  // onChange(cx): called when the text starts or stops differing, and after every edit.
  constructor(root, path, onChange) {
    this.root = root;
    this.path = path;
    this.onChange = onChange;
    this.state = null;
    this.base = null; // the text on disk this one started from
    this.disk = null; // what is there now, once it differs from both
    this.dirty = false;
    this.gone = false; // no longer on disk
    this.closing = false; // the person was asked what to do with the changes
    this.problem = null; // why it cannot be edited here
    this.original = null; // what git has, or null
    this.changes = [];
    this.shownChange = null; // the one whose before and after are open
    this.lines = 1;
    this.top = 0; // how far the text is scrolled, in pixels
    this.height = 0; // of the part on screen
  }

  get name() {
    return this.path.split("/").pop();
  }

  get full() {
    return `${this.root}/${this.path}`;
  }

  get conflict() {
    return this.disk !== null;
  }

  // The editor only knows "\n"; files from Windows get theirs back when saved.
  text() {
    const value = this.state.value();
    return this.windows ? value.replaceAll("\n", "\r\n") : value;
  }

  shown(text) {
    return this.windows ? text.replaceAll("\r\n", "\n") : text;
  }

  // draft: { text, base } kept from an earlier session
  async load(draft) {
    let text;
    try {
      text = await readTextFile(this.full);
    } catch {
      this.problem = "Gambar, video, PDF, dan file di atas 1 MB dibuka di aplikasi lain.";
      return;
    }
    if (text === null && !draft) {
      this.problem = "File ini sudah tidak ada.";
      return;
    }
    this.base = draft ? draft.base : text;
    this.windows = this.base.includes("\r\n") && !/(^|[^\r])\n/.test(this.base);
    const value = this.shown(draft ? draft.text : text);
    this.make(value, value.length <= COLORED);
    this.dirty = this.text() !== this.base;
    this.compare(text);
    this.measure();
  }

  make(value, colored) {
    const t = theme();
    this.colored = colored;
    this.state = EditorState.new({
      language: colored ? LANGUAGE[ending(this.path)] ?? "txt" : "txt", value, ...indent(value),
      font_family: settings().font_family, font_size: fontSize(), folding: false, // folded lines would shift the marks
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6,
        boolean: t.ansi1, heading: t.ansi4, link: t.ansi4, code: t.ansi2 },
    });
    this.state.on("change", (_e, cx) => {
      this.dirty = this.text() !== this.base;
      this.stale = true;
      this.lines = this.count();
      this.onChange(cx);
    });
  }

  count() {
    let lines = 1;
    for (let value = this.state.value(), at = -1; (at = value.indexOf("\n", at + 1)) !== -1;) lines += 1;
    return lines;
  }

  setOriginal(text) {
    if (text === this.original) return;
    this.original = text;
    this.stale = true;
  }

  // Lines and changes after an edit; the marks may lag a moment behind the typing.
  measure() {
    if (!this.state) return;
    this.stale = false;
    this.lines = this.count();
    this.changes = this.original === null ? [] : changes(this.original, this.state.value());
    if (this.shownChange !== null && !this.changes[this.shownChange]) this.shownChange = null;
  }

  // Called now and then. Returns whether something must be drawn again.
  tick() {
    if (!this.state) return false;
    let drawn = false;
    if (this.dirty && this.colored && this.state.value().length > COLORED_WHILE_TYPING) {
      const value = this.state.value(), range = this.state.selected_range();
      this.state.release();
      this.make(value, false);
      this.state.set_selected_range(range);
      this.state.focus();
      drawn = true;
    }
    if (this.stale) {
      this.measure();
      drawn = true;
    }
    const range = this.state.selected_range();
    if (this.range && (range.start !== this.range.start || range.end !== this.range.end)) {
      // The end that moved is where the cursor is.
      this.reveal(this.lineAt(range.start !== this.range.start && range.end === this.range.end ? range.start : range.end));
      drawn = true;
    }
    this.range = range;
    return drawn;
  }

  lineAt(offset) {
    const value = this.state.value();
    let line = 0;
    for (let at = -1; (at = value.indexOf("\n", at + 1)) !== -1 && at < offset;) line += 1;
    return line;
  }

  // The editor is drawn as tall as its text and moved up and down behind its frame: Herdr does
  // not tell how far an editor has scrolled, and the marks must stay beside their lines.
  scrollTo(top) {
    this.top = Math.round(Math.max(0, Math.min(top, this.lines * lineHeight() + BELOW - this.height)));
  }

  // line: from 0; around: lines to keep in view on both sides when it was out of sight
  reveal(line, around = 0) {
    const height = lineHeight(), y = line * height, room = Math.min(around * height, Math.max(0, (this.height - height) / 2));
    if (y - room < this.top) this.scrollTo(y - room);
    else if (y + height + room > this.top + this.height) this.scrollTo(y + height + room - this.height);
  }

  showChange(index) {
    this.shownChange = index;
    if (index !== null) this.reveal(this.changes[index].at, AROUND);
  }

  // Puts back what git has for one change. It goes in like typing, so undo works.
  revert(index) {
    const value = this.state.value(), wanted = without(value, this.changes[index]);
    let start = 0;
    while (start < value.length && start < wanted.length && value[start] === wanted[start]) start += 1;
    let tail = 0;
    while (tail < value.length - start && tail < wanted.length - start && value[value.length - 1 - tail] === wanted[wanted.length - 1 - tail]) tail += 1;
    this.state.set_selected_range({ start, end: value.length - tail });
    this.state.replace(wanted.slice(start, wanted.length - tail));
    this.shownChange = null;
    this.measure();
  }

  // Takes over what is on disk now, unless that would lose something the person typed.
  compare(text) {
    if (!this.state) return;
    this.gone = text === null;
    if (text === null) return;
    if (text === this.base) {
      this.disk = null;
    } else if (this.dirty && text !== this.text()) {
      this.disk = text;
    } else {
      this.take(text);
    }
  }

  take(text) {
    const at = this.state.selected_range();
    this.base = text;
    this.disk = null;
    this.dirty = false;
    if (this.text() === text) return;
    this.state.set_value(this.shown(text));
    const end = this.state.value().length;
    this.state.set_selected_range({ start: Math.min(at.start, end), end: Math.min(at.end, end) });
    this.measure();
  }

  async check() {
    if (!this.state) return;
    try {
      this.compare(await readTextFile(this.full));
    } catch { /* being written right now, or no longer text; the next change checks again */ }
  }

  // over: save although the file changed meanwhile. Herdr compares once more before it writes.
  async save(over = false) {
    const text = this.text();
    const expected = this.gone ? null : over && this.conflict ? this.disk : this.base;
    try {
      await writeTextFile(this.full, text, expected);
    } catch (error) {
      await this.check();
      if (this.conflict || this.gone) return;
      throw error;
    }
    this.base = text;
    this.disk = null;
    this.gone = false;
    this.dirty = this.text() !== text; // typed while it was being written
  }

  line() {
    return this.lineAt(this.state.selected_range().start) + 1;
  }

  // by: -1 or 1. The editor thinks everything is on screen, so it cannot page by itself.
  page(by) {
    const line = Math.min(this.lines, Math.max(1, this.line() + by * Math.max(1, Math.floor(this.height / lineHeight()) - 2)));
    this.goTo(line);
  }

  // word: selected when it is in that line
  goTo(line, word) {
    const value = this.state.value();
    let start = 0;
    for (let number = 1; number < line && start !== -1; number += 1) start = value.indexOf("\n", start) + 1 || -1;
    if (start === -1) return;
    const end = value.indexOf("\n", start);
    const content = value.slice(start, end === -1 ? undefined : end);
    const found = word ? content.toLowerCase().indexOf(word.toLowerCase()) : -1;
    this.state.set_selected_range(found === -1 ? { start, end: start } : { start: start + found, end: start + found + word.length });
    this.range = this.state.selected_range();
    this.reveal(line - 1, AROUND);
    this.state.focus();
  }

  release() {
    this.state?.release();
    this.state = null;
  }
}
