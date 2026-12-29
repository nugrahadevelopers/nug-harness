// "Commit": the git history of a project, to look at only.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { fetchProject, follow, openFolder, openLink, readChanges, readCommit, readCommits } from "./data.js";
import { dot, graph, laneColor, ROW } from "./graph.js";
import { report } from "./report.js";
import { itemNote, turnOf, turns } from "./turns.js";
import {
  age, ago, button, icon, iconButton, isClosed, itemLabel, labelled, mono, openTerminal, phaseLabel, status, text,
} from "./ui.js";

const SHOWN_REFS = 2;
const KIND = { added: "baru", deleted: "dihapus", renamed: "ganti nama" };
const plural = (count, what) => `${count} ${what}`;

export class Commits {
  constructor(cx) {
    this.project = props()?.project ?? null;
    this.clear();
    this.problem = null; // the history could not be read
    this.fetching = false;
    this.fetchProblem = null;
    this.query = "";
    this.handle = cx.focus_handle();
    this.scroll = VirtualListScrollHandle.new();
    this.search = InputState.new({ placeholder: "Cari pesan, penulis, atau hash" });
    this.search.on("change", (_e, cx) => { this.query = this.search.value().trim().toLowerCase(); cx.notify(); });
    this.load(cx);
    follow(this, cx, (cx) => this.load(cx));
    this.handle.focus();
  }

  spaceChanged(cx) {
    this.project = null;
    this.fetchProblem = null;
    this.clear();
    this.load(cx);
  }

  clear() {
    this.history = null;
    this.selected = null;
    this.detail = null; // { hash, value, error }
    this.copied = false;
  }

  load(cx) {
    const asked = this.project;
    cx.spawn(async (cx) => {
      let history = null, problem = null;
      try {
        history = await readCommits(asked);
      } catch (error) {
        problem = String(error?.message ?? error);
      }
      if (this.project !== asked) return; // another project was chosen meanwhile
      this.problem = problem;
      if (history) {
        this.history = history;
        this.project = history.project;
        const row = history.rows?.find(one => one.hash === this.selected) ?? history.rows?.[0];
        // Uncommitted work changes while its row stays the same, so it is read again.
        if (row && (row.hash !== this.detail?.hash || row.folder)) this.select(row, cx);
      }
      cx.notify();
    });
  }

  choose(project, cx) {
    if (project === this.project) return;
    this.project = project;
    this.fetchProblem = null;
    this.clear();
    this.load(cx);
    cx.notify();
  }

  select(row, cx) {
    this.selected = row.hash;
    this.copied = false;
    if (this.detail?.hash !== row.hash) this.detail = { hash: row.hash, value: null, error: null };
    const project = this.project;
    cx.notify();
    cx.spawn(async (cx) => {
      const found = { hash: row.hash, value: null, error: null };
      try {
        found.value = row.folder ? await readChanges(project, row.folder) : await readCommit(project, row.hash);
      } catch (error) {
        found.error = String(error?.message ?? error);
      }
      if (this.selected !== row.hash || this.project !== project) return;
      this.detail = found;
      cx.notify();
    });
  }

  fetch(cx) {
    if (this.fetching) return;
    this.fetching = true;
    this.fetchProblem = null;
    const project = this.project;
    cx.notify();
    cx.spawn(async (cx) => {
      let problem = null;
      try {
        await fetchProject(project);
      } catch (error) {
        problem = String(error?.message ?? error);
      }
      this.fetching = false;
      if (this.project === project) {
        this.fetchProblem = problem;
        this.load(cx);
      }
      cx.notify();
    });
  }

  rows() {
    const rows = this.history?.rows ?? [];
    if (!this.query) return rows;
    return rows.filter(row => !row.folder && [row.subject, row.author, row.hash, ...row.refs.map(ref => ref.name)]
      .some(value => value.toLowerCase().includes(this.query)));
  }

  key(event, cx) {
    if (event.key === "escape") closeOverlay(props().overlay);
    else if (event.key === "up" || event.key === "down") {
      const rows = this.rows();
      const at = rows.findIndex(row => row.hash === this.selected) + (event.key === "down" ? 1 : -1);
      if (rows[at]) {
        this.select(rows[at], cx);
        this.scroll.scroll_to_item(at, "center");
      }
    } else return;
    cx.stop_propagation();
  }

  // The shape that shows how a worker is doing, or nothing when none runs there.
  worker(id) {
    const item = id && this.board?.items.find(one => one.id === id);
    if (!item?.worker) return null;
    return status(turnOf(turns(this.board), item) ? "you" : itemLabel(item).kind);
  }

  ref(ref, color) {
    const t = theme();
    const tag = ref.kind === "tag";
    const worker = this.worker(ref.item);
    return h_flex().h(20).px(8).gap(6).flex_none().items_center().rounded(4).border_1().max_w(260)
      .border_color(tag ? t.input : laneColor(color))
      .children([worker].filter(Boolean))
      .child(text(ref.name, "note", "muted").truncate().when(!tag, el => el.font_bold().text_color(laneColor(color))));
  }

  refs(row, limit) {
    const hidden = row.refs.length - limit;
    return [...row.refs.slice(0, limit).map(ref => this.ref(ref, row.color ?? 0)),
      ...(hidden > 0 ? [text(`+${hidden}`, "note", "dim").flex_none()] : [])];
  }

  // Drawn by a virtual list, which allows no click handlers inside.
  row(row) {
    const t = theme();
    const { lanes } = this.history;
    const on = row.hash === this.selected;
    const line = h_flex().h(ROW).w_full().pr(16).items_center().rounded(8).cursor_pointer().bg(on ? t.selected : t.popover)
      .hover(s => s.bg(on ? t.selected : t.hover)).child(graph(row, lanes, !this.query));
    if (row.folder) {
      const worker = this.worker(row.item);
      return line.child(h_flex().flex_1().min_w(0).gap(8).items_center().children([worker].filter(Boolean))
        .child(text(`${plural(row.files, "file")} belum di-commit`, "body", "muted").truncate()))
        .child(text("sekarang", "note", "dim").w(80).flex_none().text_right()).child(div().w(72).flex_none());
    }
    return line.child(h_flex().flex_1().min_w(0).gap(8).items_center().children(this.refs(row, SHOWN_REFS))
      .child(text(row.subject || "Tanpa pesan", "body").flex_1().min_w(0).truncate()))
      .child(text(age(row.time), "note", "dim").w(80).flex_none().text_right())
      .child(h_flex().w(72).flex_none().justify_end().child(mono(row.hash.slice(0, 7)).text_color(t.dim)));
  }

  file({ path, kind, added, removed }) {
    const t = theme();
    return h_flex().gap(8).items_center()
      .child(mono(path).flex_1().min_w(0).text_ellipsis_start().text_color(t.muted))
      .when(Boolean(KIND[kind]), el => el.child(text(KIND[kind] ?? "", "note", "dim").flex_none()))
      .when(added > 0, el => el.child(text(`+${added}`, "note").text_color(t.ansi2).flex_none()))
      .when(removed > 0, el => el.child(text(`-${removed}`, "note", "blocked").flex_none()));
  }

  files(value, title) {
    const more = value.file_count - value.files.length;
    if (!value.file_count) return text("Tidak ada file yang berubah.", "small", "muted");
    return labelled(title, v_flex().gap(8).children(value.files.map(one => this.file(one)))
      .when(more > 0, el => el.child(text(`dan ${more} file lain`, "small", "dim"))));
  }

  // id: an item on the board; known: what nug remembers when it is already closed
  work(title, id, known) {
    const t = theme();
    const item = this.board?.items.find(one => one.id === id) ?? this.board?.closed.find(one => one.id === id) ?? known;
    if (!item) return null;
    const terminal = item.worker?.terminal;
    const turn = this.board && !isClosed(item) && item.worker ? turnOf(turns(this.board), item) : null;
    const note = isClosed(item) || !item.worker ? phaseLabel(item) ?? "Sesi berakhir" : itemNote(this.board, item, turn);
    const kind = item.status === "done" ? "done" : item.status === "dropped" ? "off" : turn ? "you" : itemLabel(item).kind;
    return labelled(title, h_flex().id("nug-commit-work").px(12).py(8).gap(12).items_center().rounded(8).border_1()
      .border_color(t.border)
      .when(Boolean(terminal), el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click(() => {
        closeOverlay(props().overlay);
        openTerminal(terminal);
      }))
      .child(status(kind))
      .child(v_flex().flex_1().min_w(0).child(text(item.title).font_bold()).child(text(note, "small", "muted")))
      .when(Boolean(terminal), el => el.child(icon("chevron-right", 14, "dim"))));
  }

  about(row, value) {
    if (row.folder) {
      return [this.work("Sedang dikerjakan di folder ini", value.item), this.files(value, "Perubahan sekarang")];
    }
    return [value.body ? report(`nug-commit-body-${row.hash}`, value.body) : null,
      value.item && this.work("Dibuat saat pekerjaan ini berjalan", value.item.id, value.item),
      this.files(value, `${plural(value.file_count, "file")} berubah`)];
  }

  copy(value, cx) {
    cx.write_to_clipboard(value);
    this.copied = true;
    cx.notify();
    cx.timer.after(1500, (cx) => { this.copied = false; cx.notify(); });
  }

  actions(row, value) {
    if (row.folder) return [button("nug-commit-folder", "Buka folder", {}, () => openFolder(row.folder))];
    return [
      button("nug-commit-copy", this.copied ? "Tersalin" : "Salin hash", {}, (_e, cx) => this.copy(row.hash, cx)),
      value?.url ? button("nug-commit-open", "Buka di GitHub", { kind: "quiet" }, () => openLink(value.url)) : null,
      row.pushed ? null : text("Belum di-push", "small", "dim"),
    ];
  }

  side(row) {
    const t = theme();
    const { value, error } = this.detail ?? {};
    const title = row.folder ? `${plural(row.files, "file")} belum di-commit` : row.subject || "Tanpa pesan";
    const main = row.folder === this.history.rows[0]?.folder;
    const note = row.folder ? [value && (value.branch ? `Branch ${value.branch}` : "Tanpa branch"), main ? null : "worktree terpisah"]
      .filter(Boolean).join(", ") : `${row.author}, ${ago(row.time)}`;
    return v_flex().w(400).flex_none().h_full().border_l_1().border_color(t.border)
      .child(v_flex().id(`nug-commit-${row.hash}`).flex_1().min_h(0).p(20).gap(20).overflow_y_scrollbar()
        .child(v_flex().gap(4).child(text(title, "title")).child(text(note || " ", "small", "muted"))
          .when(row.refs.length > 0, el => el.child(h_flex().flex_wrap().pt(4).gap(8).children(this.refs(row, row.refs.length)))))
        .children(value ? this.about(row, value).filter(Boolean) : [text(error ?? "Memuat...", "small", error ? "blocked" : "muted")]))
      .child(h_flex().flex_none().px(20).py(12).gap(16).items_center().border_t_1().border_color(t.border)
        .children(this.actions(row, value).filter(Boolean)));
  }

  message(title, note, ...actions) {
    return v_flex().flex_1().items_center().justify_center().gap(8).p(24).child(text(title, "title"))
      .child(text(note, "small", "muted")).child(h_flex().pt(8).gap(12).children(actions));
  }

  body() {
    if (this.problem) {
      return this.message("Riwayat git tidak terbaca", this.problem,
        button("nug-commits-retry", "Coba lagi", { kind: "primary" }, (_e, cx) => this.load(cx)),
        button("nug-commits-copy", this.copied ? "Tersalin" : "Salin pesan", { kind: "quiet" }, (_e, cx) => this.copy(this.problem, cx)));
    }
    if (!this.history) return this.message("Memuat...", " ");
    if (!this.project) return this.message("Belum ada proyek", "Daftarkan dengan: nug project-add <nama> <folder>");
    if (!this.history.is_repo) return this.message("Proyek ini bukan repo git", "Riwayat commit hanya tersedia untuk folder yang memakai git.");
    if (!this.history.rows.length) return this.message("Belum ada commit di proyek ini", "Commit pertama akan muncul di sini.");
    const rows = this.rows();
    if (!rows.length) {
      return this.message("Tidak ada commit yang cocok",
        `Pencarian "${this.query}" mencakup ${this.history.rows.filter(row => !row.folder).length} commit terbaru di semua branch.`,
        button("nug-commits-reset", "Hapus pencarian", {}, (_e, cx) => { this.search.set_value(""); this.query = ""; cx.notify(); }));
    }
    const selected = this.history.rows.find(row => row.hash === this.selected);
    return h_flex().flex_1().min_h(0).items_stretch()
      .child(div().relative().flex_1().min_w(0).h_full().pl(16).pr(12).py(12)
        .child(v_virtual_list("nug-commit-rows", rows.length, ROW, (index) => rows[index].hash,
          (range) => rows.slice(range.start, range.end).map(row => this.row(row))).size_full().track_scroll(this.scroll)
          .on_item_click((hash, cx) => { const row = rows.find(one => one.hash === hash); if (row) this.select(row, cx); }))
        .child(Scrollbar.vertical("nug-commit-rows").absolute().top(12).bottom(12).right(0).w(10)))
      .when(Boolean(selected), el => el.child(this.side(selected)));
  }

  head() {
    const t = theme();
    const { projects = [], unpushed = 0, has_remote, is_repo } = this.history ?? {};
    const note = !is_repo ? "" : !has_remote ? "Tanpa remote" : unpushed ? `${unpushed} commit belum di-push` : "Semua sudah di-push";
    return h_flex().h(56).flex_none().pl(20).pr(12).gap(16).items_center().border_b_1().border_color(t.border)
      .child(text("Commit", "title").flex_none())
      .child(h_flex().gap(4).flex_none().children(projects.map(name => {
        const on = name === this.project;
        return h_flex().id(`nug-commits-${name}`).h(32).px(12).items_center().rounded(8).cursor_pointer()
          .bg(on ? t.selected : t.popover).hover(s => s.bg(on ? t.selected : t.hover))
          .on_click((_e, cx) => this.choose(name, cx))
          .child(text(name, "small", on ? "foreground" : "muted").when(on, el => el.font_bold()));
      })))
      .child(text(this.problem ? "" : note, "small", "muted").flex_1().min_w(0).truncate())
      .child(Input.new(this.search).w(280).h(34).px(12).flex_none().rounded(8).border_1().border_color(t.input).bg(t.chrome)
        .text_size(13).text_color(t.foreground))
      .child(iconButton("nug-commits-close", "close", "Tutup", () => closeOverlay(props().overlay)));
  }

  foot() {
    const t = theme();
    const { has_remote, fetched_at } = this.history;
    const legend = (kind, label) => h_flex().gap(8).items_center()
      .child(h_flex().size(14).items_center().justify_center().child(dot(kind))).child(text(label, "note", "muted"));
    return h_flex().h(48).flex_none().pl(20).pr(20).gap(20).items_center().border_t_1().border_color(t.border)
      .child(legend("draft", "Belum di-commit"))
      .when(has_remote, el => el.child(legend("local", "Belum di-push")).child(legend("pushed", "Sudah di-push")))
      .child(div().flex_1())
      .when(Boolean(this.fetchProblem), el => el.child(h_flex().id("nug-fetch-problem").gap(8).items_center()
        .tooltip(this.fetchProblem ?? "").child(icon("warning", 14, "blocked")).child(text("Remote tidak bisa dihubungi.", "note", "blocked"))))
      .when(has_remote, el => el
        .child(text(fetched_at ? `Terakhir diambil ${ago(fetched_at)}` : "", "note", "dim"))
        .child(button("nug-commits-fetch", this.fetching ? "Mengambil..." : "Ambil terbaru", { kind: "quiet", disabled: this.fetching },
          (_e, cx) => this.fetch(cx))));
  }

  render() {
    const t = theme();
    return v_flex().id("nug-commits-root").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().bg(t.popover).child(this.head()).child(this.body())
      .when(Boolean(this.history?.is_repo) && !this.problem, el => el.child(this.foot()));
  }
}
