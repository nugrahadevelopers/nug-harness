// "File": a tab with the project's files beside an editor. nug lists, finds and moves files;
// text is read and saved through Herdr, which never overwrites a file that changed meanwhile.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, ScrollHandle } from "gpui-base";
import {
  checking, closeOverlay, notify, openOverlay, panes, props, readTextFile, run, setShared, shared, spaces, theme, watchFolder, writeTextFile,
} from "herdr";
import { currentSpace, fileCommand, follow, openWithSystem, readFiles, root as dataFolder } from "./data.js";
import { Document, languageName } from "./document.js";
import { bindEditorKeys, changeSteps, markedEditor } from "./marks.js";
import { button, icon, iconButton, itemLabel, mono, text } from "./ui.js";

const REQUEST = "nug-file-request"; // what the right-click menu asks of the tab it was opened from
const TICK = 60; // how soon the scrolling follows the cursor, and the marks the text
const SAVE_SESSION = 800;
const SEARCH_DELAY = 250;
const DRAFTS = 800000; // Herdr reads at most 1 MiB back
const MARK = { new: ["ansi2", "baru"], changed: ["ansi4", "diubah"], ignored: ["dim", ""] };

// ---------- opening the tab ----------

const isFiles = (pane) => pane.mod === "nug";
export const filesTab = () => {
  const space = spaces().find(one => one.active);
  return space?.tabs.find(tab => panes().some(pane => pane.tab === tab.id && isFiles(pane))) ?? null;
};
export const isFilesTab = (id) => panes().some(pane => pane.tab === id && isFiles(pane));

// The project last chosen in a space, so that it is still there after Herdr starts again.
const chosen = (space) => `nug-files-${space}`;

// Opens the tab, brings it to the front, or closes it when it is there already.
export function toggleFiles(target) {
  const tab = filesTab(), space = currentSpace()?.id;
  // The tab closes itself, after keeping what was typed a moment ago.
  if (tab?.active) setShared(REQUEST, { id: Date.now(), space, action: "close", tab: tab.id });
  else if (tab) run("tab.select", { id: tab.id });
  else {
    if (target) setShared(chosen(space), target);
    run("tab.new", { name: "File", mod: "nug", props: { view: "files", space, target } });
  }
}

// ---------- the tab ----------

export class Files {
  constructor(cx) {
    this.space = props()?.space ?? null;
    this.target = shared(chosen(this.space)) ?? props()?.target ?? null;
    this.reset();
    this.choosing = false;
    this.mode = "name"; // or "text"
    this.query = "";
    this.results = null;
    this.picked = 0;
    this.naming = null; // { kind, folder, path?, input }
    this.trashing = null;
    this.problem = null;
    this.handle = cx.focus_handle();
    this.strip = ScrollHandle.new();
    bindEditorKeys(cx);
    this.search = InputState.new({ placeholder: "Cari nama file" });
    this.search.on("change", (_e, cx) => this.look(cx));
    this.search.on("submit", (_e, cx) => this.openPicked(cx));
    this.search.on("focus", () => { this.searching = true; });
    this.search.on("blur", () => { this.searching = false; });
    follow(this, cx, (cx) => {
      this.space = this.space ?? currentSpace()?.id ?? null;
      // It may have been removed from the space meanwhile.
      if (this.targets().length && !this.targets().some(one => one.target === this.target)) this.choose(this.targets()[0].target, cx);
    });
    if (this.target) this.enter(cx);
    if (checking()) return;
    this.asked = shared(REQUEST)?.id ?? 0;
    cx.timer.every(150, (cx) => this.answer(cx));
    cx.timer.every(TICK, (cx) => { if (this.current()?.tick()) cx.notify(); });
  }

  reset() {
    this.tree = null; // what nug listed
    this.expanded = new Set();
    this.documents = [];
    this.active = null;
    this.session = null; // the text of the saved session, to write over
    this.drafts = {};
    this.restored = false;
  }

  // Projects of this space, and folders of their own that workers have.
  targets() {
    const space = this.spaces.find(one => one.id === this.space);
    if (!space) return [];
    const own = space.projects.map(project => ({ target: project.name, name: project.name, path: project.path }));
    const apart = (space.board?.items ?? []).filter(item => item.worker && !own.some(one => one.path === item.worker.cwd));
    return [...own, ...apart.map(item => ({ target: `@${item.id}`, name: `${item.project}, ${item.title}`, path: item.worker.cwd }))];
  }

  // ---------- project ----------

  choose(target, cx) {
    this.choosing = false;
    if (target === this.target) return cx.notify();
    const leave = async (cx) => {
      if (this.target) await this.keep();
      for (const document of this.documents) document.release();
      this.reset();
      this.target = target;
      setShared(chosen(this.space), target);
      this.search.set_value("");
      this.query = "";
      this.results = null;
      this.naming = this.trashing = this.problem = null;
      this.enter(cx);
      cx.notify();
    };
    cx.spawn(leave);
  }

  enter(cx) {
    const target = this.target;
    cx.spawn(async (cx) => {
      await this.restore();
      if (this.target !== target) return;
      await this.list(cx);
      if (this.target !== target || !this.tree) return;
      for (const path of this.restoring?.open ?? []) await this.open(path, cx, { quiet: true });
      this.active = this.documents.find(one => one.path === this.restoring?.active)?.path ?? this.documents[0]?.path ?? null;
      this.restored = true;
      this.title();
      cx.notify();
      this.watch(cx);
    });
  }

  // Herdr heads every pane with its name; without one it shows the name of this mod.
  title() {
    const own = panes().find(pane => isFiles(pane) && pane.tab === filesTab()?.id);
    const name = this.targets().find(one => one.target === this.target)?.name ?? this.target;
    if (own && own.name !== name) run("pane.rename", { pane: own.pane, name });
  }

  async list(cx) {
    const target = this.target;
    try {
      const tree = await readFiles(this.space, "list", [...this.expanded].map(folder => `--folder=${folder}`), target);
      if (this.target !== target) return;
      this.tree = tree;
      this.problem = null;
    } catch (error) {
      if (this.target === target) this.problem = String(error?.message ?? error);
    }
    cx.notify();
  }

  watch(cx) {
    const { root } = this.tree;
    if (checking() || this.watched === root) return;
    this.watched = root;
    cx.spawn(async (cx) => {
      while (this.watched === root) {
        try {
          await watchFolder(root);
        } catch {
          await cx.sleep(5000); // not possible here; look now and then instead
        }
        await cx.sleep(200); // several files often change together
        if (this.watched !== root || this.tree?.root !== root) return;
        for (const document of this.documents) await document.check();
        // A file that is gone and was not being edited has nothing left to show.
        this.documents.filter(one => one.gone && !one.dirty).forEach(one => this.drop(one));
        await this.list(cx);
        for (const document of this.documents) await this.compare(document); // a commit changes what is new
        cx.notify();
      }
    });
  }

  async compare(document) {
    if (!document.state) return;
    try {
      document.setOriginal((await readFiles(this.space, "original", [], this.target, document.path)).text);
    } catch { /* without it there are simply no marks */ }
  }

  // ---------- session: open files and what was not saved ----------

  sessionFile() {
    return `${dataFolder()}/drafts/${this.space}-${this.target.replace("@", "item-")}.json`;
  }

  async restore() {
    this.restoring = null;
    try {
      this.session = await readTextFile(this.sessionFile());
      const saved = JSON.parse(this.session ?? "{}");
      this.restoring = saved;
      this.drafts = saved.drafts ?? {};
      this.expanded = new Set(saved.expanded ?? []);
    } catch { /* unreadable: start afresh, the next save replaces it */ }
  }

  async keep() {
    if (!this.restored) return; // it would forget what has not been opened again yet
    const drafts = {};
    let size = 0;
    for (const document of this.documents.filter(one => one.dirty && one.state)) {
      const draft = { text: document.text(), base: document.base };
      size += draft.text.length + draft.base.length;
      if (size < DRAFTS) drafts[document.path] = draft;
    }
    const next = JSON.stringify({ open: this.documents.map(one => one.path), active: this.active, expanded: [...this.expanded], drafts });
    if (next === this.session) return;
    try {
      await writeTextFile(this.sessionFile(), next, this.session);
      this.session = next;
    } catch {
      this.session = await readTextFile(this.sessionFile()).catch(() => null);
    }
  }

  keepSoon(cx) {
    const number = this.keepNumber = (this.keepNumber ?? 0) + 1;
    cx.timer.after(SAVE_SESSION, (cx) => {
      if (number === this.keepNumber) cx.spawn(() => this.keep());
    });
  }

  // ---------- documents ----------

  current() {
    return this.documents.find(one => one.path === this.active) ?? null;
  }

  // line, word: where to go; quiet: do not bring it to the front
  async open(path, cx, { line, word, quiet } = {}) {
    const { root } = this.tree;
    let document = this.documents.find(one => one.path === path);
    if (!document) {
      let wasDirty = false;
      document = new Document(root, path, (cx) => {
        if (wasDirty !== document.dirty) cx.notify();
        wasDirty = document.dirty;
        this.keepSoon(cx);
      });
      this.documents = [...this.documents, document];
      if (!quiet) this.show(path);
      cx.notify();
      await document.load(this.drafts[path]);
      delete this.drafts[path];
      cx.spawn(async (cx) => { await this.compare(document); cx.notify(); });
    }
    if (!quiet) this.show(path);
    if (line && document.state) document.goTo(line, word);
    else if (!quiet) document.state?.focus();
    this.keepSoon(cx);
    cx.notify();
  }

  show(path) {
    this.active = path;
    this.strip.scroll_to_item(this.documents.findIndex(one => one.path === path));
  }

  drop(document) {
    const at = this.documents.indexOf(document);
    this.documents = this.documents.filter(one => one !== document);
    if (this.active === document.path) this.active = (this.documents[at] ?? this.documents[at - 1])?.path ?? null;
    document.release();
  }

  close(document, cx, sure = false) {
    if (document.dirty && !sure) {
      document.closing = true;
      this.active = document.path;
    } else {
      this.drop(document);
      this.keepSoon(cx);
    }
    cx.notify();
  }

  save(document, cx, { over = false, close = false } = {}) {
    if (!document?.state || this.saving) return;
    this.saving = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await document.save(over);
        if (close && !document.dirty) this.close(document, cx);
      } catch (error) {
        notify({ title: `${document.name} belum tersimpan`, body: String(error?.message ?? error), level: "error" });
      }
      document.closing = false;
      this.saving = false;
      this.keepSoon(cx);
      cx.notify();
    });
  }

  // ---------- finding ----------

  look(cx) {
    const query = this.search.value().trim();
    if (query === this.query) return;
    this.query = query;
    this.picked = 0;
    if (!query) {
      this.results = null;
      return cx.notify();
    }
    const { mode, target } = this;
    cx.timer.after(SEARCH_DELAY, (cx) => cx.spawn(async (cx) => {
      const stale = () => this.query !== query || this.mode !== mode || this.target !== target;
      if (stale()) return;
      let results;
      try {
        results = { mode, value: await readFiles(this.space, mode === "name" ? "find" : "search", [], target, query) };
      } catch (error) {
        results = { mode, error: String(error?.message ?? error) };
      }
      if (stale()) return;
      this.results = results;
      cx.notify();
    }));
  }

  setMode(mode, cx) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.results = null;
    this.query = "";
    this.look(cx);
    this.search.focus();
    cx.notify();
  }

  // Results as one list, the way the arrow keys go through them.
  hits() {
    if (!this.results?.value) return [];
    return this.results.mode === "name" ? this.results.value.map(path => ({ path }))
      : this.results.value.files.flatMap(file => file.hits.map(hit => ({ path: file.path, line: hit.line, word: this.query })));
  }

  openPicked(cx) {
    const hit = this.hits()[this.picked];
    if (hit) cx.spawn((cx) => this.open(hit.path, cx, hit));
  }

  // ---------- changing files ----------

  answer(cx) {
    const asked = shared(REQUEST);
    if (!asked || asked.id <= this.asked) return;
    this.asked = asked.id;
    if (asked.space !== this.space) return;
    if (asked.action === "close") {
      cx.spawn(async () => {
        await this.keep();
        run("tab.close", { id: asked.tab, confirmed: true });
      });
      return;
    }
    if (asked.target !== this.target) return;
    const { action, path, dir } = asked;
    if (action === "trash") this.trashing = path;
    else this.name(action, action === "rename" ? path : dir ? path : path.split("/").slice(0, -1).join("/"), cx);
    cx.notify();
  }

  // kind: new-file, new-folder or rename; at: the folder it goes in, or the path to rename
  name(kind, at, cx) {
    const folder = kind === "rename" ? at.split("/").slice(0, -1).join("/") : at;
    const input = InputState.new({ value: kind === "rename" ? at.split("/").pop() : "", placeholder: kind === "new-folder" ? "Nama folder" : "Nama file" });
    this.naming?.input.release();
    this.naming = { kind, folder, path: kind === "rename" ? at : null, input };
    if (folder) this.expanded.add(folder);
    input.on("submit", (_e, cx) => this.named(cx));
    input.focus();
    cx.spawn((cx) => this.list(cx));
  }

  stopNaming(cx) {
    this.naming?.input.release();
    this.naming = null;
    cx.notify();
  }

  named(cx) {
    const { kind, folder, path, input } = this.naming;
    const name = input.value().trim();
    if (!name) return this.stopNaming(cx);
    const wanted = folder ? `${folder}/${name}` : name;
    if (wanted === path) return this.stopNaming(cx);
    this.change(cx, async (cx) => {
      if (kind === "rename") {
        const now = (await fileCommand(this.space, "rename", [], this.target, path, wanted)).trim();
        for (const document of this.documents) {
          if (document.path !== path && !document.path.startsWith(`${path}/`)) continue;
          if (this.active === document.path) this.active = now + document.path.slice(path.length);
          document.path = now + document.path.slice(path.length);
        }
      } else {
        const made = (await fileCommand(this.space, "create", kind === "new-folder" ? ["--dir"] : [], this.target, wanted)).trim();
        if (kind === "new-folder") this.expanded.add(made);
        else await this.open(made, cx);
      }
      this.stopNaming(cx);
    });
  }

  change(cx, action) {
    cx.spawn(async (cx) => {
      try {
        await action(cx);
      } catch (error) {
        notify({ title: "Belum berhasil", body: String(error?.message ?? error), level: "error" });
      }
      this.keepSoon(cx);
      await this.list(cx);
    });
  }

  outside(document, cx) {
    this.change(cx, () => fileCommand(this.space, "open", document.state ? [`--line=${document.line()}`] : [], this.target, document.path));
  }

  // ---------- keyboard ----------

  key(event, cx) {
    const { key, modifiers } = event;
    const command = modifiers.platform || modifiers.control;
    if (command && key === "s") this.save(this.current(), cx);
    else if (key === "escape" && this.current()?.shownChange != null) {
      this.current().shownChange = null;
      cx.notify();
    }
    else if (key === "escape" && this.naming) this.stopNaming(cx);
    else if (key === "escape" && this.query) this.search.set_value("");
    else if ((key === "up" || key === "down") && this.results && this.searching) {
      const next = this.picked + (key === "down" ? 1 : -1);
      if (next >= 0 && next < this.hits().length) this.picked = next;
      cx.notify();
    } else return;
    cx.stop_propagation();
  }

  // ---------- drawing: left side ----------

  mark(path) {
    const { marks } = this.tree;
    if (marks[path]) return marks[path];
    // Inside a folder that is new or ignored as a whole.
    for (let folder = path; folder.includes("/");) {
      folder = folder.slice(0, folder.lastIndexOf("/"));
      if (marks[folder] === "new" || marks[folder] === "ignored") return marks[folder];
    }
    return null;
  }

  rowFor(id, depth, on) {
    const t = theme();
    return h_flex().id(id).h(28).flex_none().pl(8 + depth * 16).pr(8).gap(8).items_center().rounded(4).cursor_pointer()
      .bg(on ? t.selected : t.chrome).hover(s => s.bg(on ? t.selected : t.hover));
  }

  namingRow(depth) {
    const t = theme();
    return h_flex().h(32).flex_none().pl(8 + depth * 16).pr(4).gap(8).items_center()
      .child(icon(this.naming.kind === "new-folder" ? "folder" : "file", 14, "dim"))
      .child(Input.new(this.naming.input).h(26).flex_1().min_w(0).px(8).rounded(4).border_1().border_color(t.foreground).bg(t.background)
        .text_size(13).text_color(t.foreground));
  }

  rows(folder, depth, out) {
    const t = theme();
    const changed = Object.entries(this.tree.marks).filter(([, mark]) => mark !== "ignored").map(([path]) => path);
    if (this.naming && this.naming.kind !== "rename" && this.naming.folder === folder) out.push(this.namingRow(depth));
    for (const entry of this.tree.folders[folder] ?? []) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      if (this.naming?.path === path) {
        out.push(this.namingRow(depth));
        continue;
      }
      const open = this.expanded.has(path);
      const [color, word] = MARK[this.mark(path)] ?? (entry.dir && changed.some(one => one.startsWith(`${path}/`)) ? ["ansi4", ""] : ["foreground", ""]);
      out.push(this.rowFor(`nug-file-${path}`, depth, path === this.active)
        .on_click((_e, cx) => {
          if (!entry.dir) return cx.spawn((cx) => this.open(path, cx));
          if (open) this.expanded.delete(path);
          else this.expanded.add(path);
          this.keepSoon(cx);
          cx.spawn((cx) => this.list(cx));
          cx.notify();
        })
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          this.menu(path, entry.dir);
        })
        .child(entry.dir ? icon(open ? "chevron-down" : "chevron-right", 12, "dim") : div().w(12).flex_none())
        .child(icon(entry.dir ? "folder" : "file", 14, entry.dir ? "muted" : "dim"))
        .child(text(entry.name, "small").flex_1().min_w(0).truncate().text_color(t[color]).when(path === this.active, el => el.font_bold()))
        .when(Boolean(word), el => el.child(text(word, "note", "dim").flex_none())));
      if (entry.dir && open) this.rows(path, depth + 1, out);
    }
    return out;
  }

  menu(path, dir) {
    openOverlay({ mod: "nug", kind: "popup", width: 230, height: 250,
      props: { view: "file-menu", space: this.space, target: this.target, path, dir, full: `${this.tree.root}/${path}`, editor: this.tree.editor } });
  }

  found() {
    const { mode, value, error } = this.results;
    if (error) return [text(error, "small", "blocked").px(8)];
    const hits = this.hits();
    if (!hits.length) return [text("Tidak ada yang cocok.", "small", "dim").px(8)];
    const go = (hit, index) => (_e, cx) => {
      this.picked = index;
      cx.spawn((cx) => this.open(hit.path, cx, hit));
    };
    if (mode === "name") {
      return hits.map((hit, index) => {
        const at = hit.path.lastIndexOf("/");
        return this.rowFor(`nug-found-${hit.path}`, 0, index === this.picked).h(at === -1 ? 28 : 40).on_click(go(hit, index))
          .child(icon("file", 14, "dim")).child(v_flex().flex_1().min_w(0).child(text(hit.path.slice(at + 1), "small").truncate())
            .when(at !== -1, el => el.child(text(hit.path.slice(0, at), "note", "dim").truncate())));
      });
    }
    let index = -1;
    return [text(`${value.total} hasil di ${value.files.length} file${value.truncated ? ", sebagian ditampilkan" : ""}`, "note", "dim").px(8).pb(4),
      ...value.files.flatMap(file => [
        h_flex().px(8).pt(8).pb(4).gap(8).items_center().child(icon("file", 13, "muted"))
          .child(text(file.path, "small").font_bold().flex_1().min_w(0).text_ellipsis_start()).child(text(String(file.hits.length), "note", "dim")),
        ...file.hits.map(hit => {
          index += 1;
          return this.rowFor(`nug-hit-${file.path}-${hit.line}`, 0, index === this.picked).h(24)
            .on_click(go({ path: file.path, line: hit.line, word: this.query }, index))
            .child(text(String(hit.line), "note", "dim").w(28).flex_none().text_right())
            .child(mono(hit.text).flex_1().min_w(0).truncate());
        })])];
  }

  explorer() {
    const t = theme();
    const targets = this.targets();
    const name = targets.find(one => one.target === this.target)?.name ?? this.target ?? "Belum ada proyek";
    const mode = (id, label) => h_flex().id(`nug-files-${id}`).h(28).px(12).items_center().rounded(4).cursor_pointer()
      .bg(this.mode === id ? t.selected : t.chrome).hover(s => s.bg(this.mode === id ? t.selected : t.hover))
      .on_click((_e, cx) => this.setMode(id, cx))
      .child(text(label, "small", this.mode === id ? "foreground" : "muted").when(this.mode === id, el => el.font_bold()));
    const list = this.problem && !this.tree ? [text(this.problem, "small", "blocked").px(8)]
      : !this.tree ? [text(this.target ? "Memuat..." : "Tambahkan proyek lewat nama space di kiri atas.", "small", "muted").px(8)]
      : this.results ? this.found() : this.rows("", 0, []);
    return v_flex().w(256).flex_none().h_full().bg(t.chrome).border_r_1().border_color(t.border)
      .child(h_flex().h(44).flex_none().pl(4).pr(4).items_center()
        .child(h_flex().id("nug-files-project").h(32).px(8).gap(4).flex_1().min_w(0).items_center().rounded(8).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_e, cx) => { this.choosing = !this.choosing; cx.notify(); })
          .child(text(name, "head").min_w(0).truncate()).child(icon("chevron-down", 14, "dim")))
        .when(Boolean(this.tree), el => el.child(iconButton("nug-files-new", "plus", "File baru", (_e, cx) => this.name("new-file", "", cx)))))
      .when(this.choosing, el => el.child(v_flex().flex_none().mx(8).mb(8).p(4).rounded(8).border_1().border_color(t.border).bg(t.popover)
        .children(targets.map(one => this.rowFor(`nug-files-target-${one.target}`, 0, one.target === this.target)
          .on_click((_e, cx) => this.choose(one.target, cx)).child(text(one.name, "small").flex_1().min_w(0).truncate())))))
      .child(v_flex().flex_none().px(8).pb(8).gap(8).child(h_flex().gap(4).child(mode("name", "Nama file")).child(mode("text", "Isi file")))
        .child(h_flex().h(32).px(8).gap(8).items_center().rounded(8).border_1().border_color(this.query ? t.foreground : t.input)
          .child(icon("search", 14, "dim")).child(Input.new(this.search).flex_1().min_w(0).h(28).text_size(13).text_color(t.foreground))))
      .child(v_flex().id(`nug-files-list-${this.results ? "found" : "tree"}`).flex_1().min_h(0).px(8).pb(8).overflow_y_scrollbar().children(list))
      .when(Boolean(this.trashing), el => el.child(v_flex().flex_none().p(12).gap(12).border_t_1().border_color(t.border).bg(t.raised)
        .child(text(`Pindahkan ${this.trashing?.split("/").pop()} ke Trash?`, "head"))
        .child(h_flex().gap(12)
          .child(button("nug-file-trash", "Pindahkan", { kind: "primary" }, (_e, cx) => {
            const path = this.trashing;
            this.trashing = null;
            this.change(cx, () => fileCommand(this.space, "trash", [], this.target, path));
          }))
          .child(button("nug-file-keep", "Tidak jadi", { kind: "quiet" }, (_e, cx) => { this.trashing = null; cx.notify(); })))));
  }

  // ---------- drawing: editor ----------

  tabs() {
    const t = theme();
    return h_flex().id("nug-file-tabs").h(36).flex_none().bg(t.chrome).border_b_1().border_color(t.border).overflow_x_scroll().track_scroll(this.strip)
      .children(this.documents.map((document, index) => {
        const on = document.path === this.active;
        return h_flex().id(`nug-file-tab-${index}`).h_full().px(12).gap(8).flex_none().items_center().border_r_1().border_color(t.border)
          .bg(on ? t.background : t.chrome).cursor_pointer().hover(s => s.bg(on ? t.background : t.hover)).tooltip(document.path)
          .on_click((_e, cx) => { this.active = document.path; document.state?.focus(); this.keepSoon(cx); cx.notify(); })
          .child(icon("file", 13, "muted")).child(text(document.name, "small", on ? "foreground" : "muted").when(on, el => el.font_bold()))
          .child(h_flex().id(`nug-file-close-${index}`).size(18).items_center().justify_center().rounded(4).hover(s => s.bg(t.hover))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); this.close(document, cx); })
            .child(document.dirty ? div().size(8).rounded(4).bg(t.foreground) : icon("close", 13, "dim")));
      }));
  }

  // What needs a decision before anything else happens to this file.
  question(document) {
    const t = theme();
    const box = (title, note, ...actions) => v_flex().flex_none().m(12).p(16).gap(12).rounded(12).bg(t.raised)
      .child(h_flex().gap(8).items_center().child(icon("warning", 16, "blocked")).child(text(title, "head")))
      .child(text(note, "small", "muted")).child(h_flex().gap(12).children(actions));
    const copy = button("nug-file-copy", "Salin perubahan saya", { kind: "quiet" }, (_e, cx) => {
      cx.write_to_clipboard(document.text());
      notify({ title: "Perubahan Anda disalin", level: "success" });
    });
    if (document.conflict) {
      const here = (this.board?.items ?? []).filter(item => item.worker?.cwd === this.tree?.root && itemLabel(item).kind === "work");
      return box(`${document.name} juga diubah di tempat lain`,
        `${here.length ? `Worker ${here.map(item => item.title).join(", ")} sedang bekerja di folder ini. ` : ""}Perubahan Anda belum disimpan.`,
        button("nug-file-theirs", "Pakai versi terbaru", {}, (_e, cx) => { document.take(document.disk); this.keepSoon(cx); cx.notify(); }),
        button("nug-file-mine", "Simpan punya saya", {}, (_e, cx) => this.save(document, cx, { over: true })), copy);
    }
    if (document.gone) {
      return box(`${document.name} sudah dihapus atau dipindahkan`, "Perubahan Anda belum disimpan.",
        button("nug-file-again", "Simpan lagi", {}, (_e, cx) => this.save(document, cx)),
        button("nug-file-forget", "Tutup", {}, (_e, cx) => this.close(document, cx, true)), copy);
    }
    if (document.closing && document.dirty) {
      return box(`Simpan perubahan di ${document.name}?`, "Jika tidak disimpan, perubahan Anda hilang.",
        button("nug-file-save-close", "Simpan", { kind: "primary" }, (_e, cx) => this.save(document, cx, { close: true })),
        button("nug-file-discard", "Buang perubahan", {}, (_e, cx) => this.close(document, cx, true)),
        button("nug-file-stay", "Tidak jadi", { kind: "quiet" }, (_e, cx) => { document.closing = false; cx.notify(); }));
    }
    return null;
  }

  editor() {
    const t = theme();
    const document = this.current();
    const { editor } = this.tree ?? {};
    const outside = document && editor ? button("nug-file-outside", `Buka di ${editor}`, { kind: "quiet" }, (_e, cx) => this.outside(document, cx)) : null;
    const middle = (title, note, ...actions) => v_flex().flex_1().items_center().justify_center().gap(8).p(24)
      .child(text(title, "title")).child(text(note, "small", "muted")).child(h_flex().pt(8).gap(12).children(actions.filter(Boolean)));
    let body;
    if (!document) {
      body = middle("Pilih file di kiri", "Atau ketik namanya di kolom pencarian.");
    } else if (document.problem) {
      body = middle("File ini tidak bisa diedit di sini", document.problem,
        button("nug-file-system", "Buka dengan aplikasi bawaan", {}, () => openWithSystem(document.full)), outside);
    } else if (!document.state) {
      body = middle("Memuat...", " ");
    } else {
      body = v_flex().flex_1().min_h(0)
        .child(h_flex().h(40).flex_none().pl(16).pr(12).gap(12).items_center()
          .child(text(document.path, "small", "muted").flex_1().min_w(0).text_ellipsis_start()).children([changeSteps(document), outside].filter(Boolean))
          .when(document.dirty && !document.conflict && !document.gone, el => el.child(button("nug-file-save", this.saving ? "Menyimpan..." : "Simpan",
            { kind: "primary", disabled: Boolean(this.saving) }, (_e, cx) => this.save(document, cx)))))
        .children([this.question(document)].filter(Boolean))
        .child(markedEditor(document, `nug-editor-${document.path}`))
        .child(h_flex().h(28).flex_none().px(16).gap(20).items_center().bg(t.chrome).border_t_1().border_color(t.border)
          .child(text(this.tree?.branch ? `Branch ${this.tree.branch}` : "Tanpa git", "note", "dim").flex_1())
          .child(text(document.dirty ? "Belum disimpan" : "Tersimpan", "note", "dim")).child(text(languageName(document.path), "note", "dim")));
    }
    return v_flex().flex_1().min_w(0).h_full().bg(t.background).when(this.documents.length > 0, el => el.child(this.tabs())).child(body);
  }

  render() {
    return h_flex().id("nug-files-root").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx)).size_full().items_stretch()
      .bg(theme().background).child(this.explorer()).child(this.editor());
  }
}

// ---------- right-click menu ----------

export class FileMenu {
  item(id, label, action, color = "foreground") {
    const t = theme();
    return h_flex().id(id).h(32).px(12).items_center().rounded(4).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { closeOverlay(props().overlay); action(cx); }).child(text(label, "small", color));
  }

  render() {
    const t = theme();
    const { space, target, path, dir, full } = props();
    const ask = (action) => () => setShared(REQUEST, { id: Date.now(), space, target, action, path, dir });
    return v_flex().size_full().p(4).bg(t.popover)
      .child(this.item("nug-file-new", "File baru", ask("new-file")))
      .child(this.item("nug-file-new-folder", "Folder baru", ask("new-folder")))
      .child(this.item("nug-file-rename", "Ganti nama", ask("rename")))
      .child(this.item("nug-file-path", "Salin path", (cx) => cx.write_to_clipboard(full)))
      .child(this.item("nug-file-reveal", "Tampilkan di Finder", () => openWithSystem(full, true)))
      .child(div().h(1).mx(8).my(4).bg(t.border))
      .child(this.item("nug-file-to-trash", "Pindahkan ke Trash", ask("trash"), "blocked"));
  }
}
