// Spaces: the switcher under the sessions, and the windows to make, rename, extend and remove one.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { checking, closeOverlay, nextCommand, notify, openOverlay, pickFolder, props, run, spaces, theme } from "herdr";
import {
  addProject, addSpace, checkRemoval, currentSpace, enterSpace, follow, removeProject, removeSpace, renameSpace, startCoordinator, stopCoordinator,
} from "./data.js";
import { turns } from "./turns.js";
import { button, icon, iconButton, text } from "./ui.js";

const dialog = (view, more = {}) => openOverlay({ mod: "nug", props: { view, ...more }, kind: "dialog", width: more.width ?? 580 });
export const openNewSpace = (herdr) => dialog("new-space", { herdr });
const openMenu = () => openOverlay({ mod: "nug", props: { view: "space-menu" }, kind: "popup", width: 220,
  height: currentSpace() ? 236 : 108 });

const shown = () => spaces().find(one => one.active) ?? null;
const reason = (error) => String(error?.message ?? error);

// ---------- shortcuts ----------

const REPEAT = 3000; // pressing the same number again says nothing new

// "nug panel install" sends the space shortcuts here, because Herdr's own message
// for a space that does not exist is not meant for people.
export function followShortcuts(cx) {
  if (checking()) return;
  let last = { number: 0, time: 0 };
  cx.spawn(async () => {
    for (;;) {
      const number = Number(/^space-(\d)$/.exec(await nextCommand())?.[1]);
      if (!number) continue;
      const open = spaces();
      if (open[number - 1]) {
        run("space.select", { id: open[number - 1].id });
      } else if (last.number !== number || Date.now() - last.time > REPEAT) {
        last = { number, time: Date.now() };
        notify({ title: `Space ${number} belum ada`, level: "warning",
          body: `Baru ada ${open.length} space. Tambah dengan tombol + di kiri bawah.` });
      }
    }
  });
}

// ---------- in the session list ----------

// The name of the space in front, beside the window's own buttons.
export function spaceTitle(loaded) {
  const t = theme();
  const name = currentSpace()?.name ?? shown()?.name ?? "";
  return h_flex().h(48).flex_none().pl(72).pr(8).items_center()
    .when(loaded && Boolean(name), el => el.child(h_flex().id("nug-space-title").h(32).flex_1().min_w(0).px(8).gap(4).items_center()
      .rounded(8).cursor_pointer().hover(s => s.bg(t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(openMenu).child(text(name, "head").flex_1().min_w(0).truncate()).child(icon("chevron-down", 14, "dim"))));
}

// Herdr's spaces in their order, so every number is its shortcut (Ctrl+1 to Ctrl+9).
export function spaceSwitcher(known) {
  const t = theme();
  const open = spaces();
  const asleep = known.filter(space => space.herdr && !open.some(one => one.id === space.herdr));
  const tight = open.length + asleep.length > 7;
  const chip = (id, label, tooltip, { on, waiting }, action) => h_flex().id(id).w(tight ? 24 : 28).h(28).flex_none()
    .items_center().justify_center().rounded(8).border_1().border_color(waiting ? t.accent : "#00000000")
    .bg(on ? t.selected : "#00000000").cursor_pointer().hover(s => s.bg(on ? t.selected : t.hover)).tooltip(tooltip).on_click(action)
    .child(text(label, "small", waiting ? "accent" : on ? "foreground" : "dim").when(on || waiting, el => el.font_bold()));
  return h_flex().flex_none().px(12).py(8).gap(tight ? 0 : 4).items_center().border_t_1().border_color(t.border)
    .child(h_flex().id("nug-spaces").flex_1().min_w(0).gap(tight ? 0 : 4).overflow_x_scroll()
      .children(open.map((one, index) => {
        const space = known.find(other => other.herdr === one.id);
        const waiting = !one.active && turns(space?.board).length > 0;
        const name = space?.name ?? one.name;
        return chip(`nug-space-${one.id}`, String(index + 1), waiting ? `${name}, menunggu Anda` : name, { on: one.active, waiting },
          () => run("space.select", { id: one.id }));
      }))
      // Without a terminal Herdr does not list a space, so it has no number yet.
      .children(asleep.map(space => chip(`nug-asleep-${space.id}`, space.name.slice(0, 1).toUpperCase(),
        `${space.name}, koordinator belum berjalan. Klik untuk menjalankan`, { on: false, waiting: turns(space.board).length > 0 },
        (_e, cx) => cx.spawn(async () => {
          try {
            await enterSpace(space);
          } catch (error) {
            notify({ title: `${space.name} belum bisa dibuka`, body: reason(error), level: "error" });
          }
        })))))
    .child(iconButton("nug-space-new", "plus", "Buat space", () => openNewSpace()));
}

export class CoordinatorButton {
  constructor() {
    this.starting = false;
  }

  render() {
    return button("nug-coordinator-start", this.starting ? "Menjalankan..." : "Jalankan koordinator",
      { kind: "primary", disabled: this.starting }, (_e, cx) => {
        const space = currentSpace();
        this.starting = true;
        cx.notify();
        cx.spawn(async (cx) => {
          try {
            await startCoordinator(space.id);
            await enterSpace(space);
          } catch (error) {
            notify({ title: "Koordinator belum berjalan", body: reason(error), level: "error" });
          }
          this.starting = false;
          cx.notify();
        });
      });
  }
}

// ---------- windows ----------

const close = () => closeOverlay(props().overlay);

// What the windows below share: a problem to show, and one action at a time.
class Window {
  constructor(cx) {
    this.busy = false;
    this.problem = null;
    this.handle = cx.focus_handle();
    this.space = currentSpace();
    follow(this, cx, () => { this.space = this.space ?? currentSpace(); });
  }

  act(cx, action) {
    if (this.busy) return;
    this.busy = true;
    this.problem = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await action(cx);
      } catch (error) {
        this.problem = reason(error);
      }
      this.busy = false;
      cx.notify();
    });
  }

  frame(title, ...content) {
    return v_flex().id("nug-window").track_focus(this.handle).w_full().p(20).pt(16).gap(20).bg(theme().popover)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        close();
        cx.stop_propagation();
      })
      .child(h_flex().items_center().child(text(title, "title").flex_1().min_w(0))
        .child(iconButton("nug-window-close", "close", "Tutup", close)))
      .children(content.filter(Boolean))
      .children(this.problem ? [text(this.problem, "small", "blocked")] : []);
  }
}

const field = (state) => {
  const t = theme();
  return Input.new(state).h(40).px(12).rounded(8).border_1().border_color(t.foreground).bg(t.chrome).text_size(14).text_color(t.foreground);
};

function projectRow(id, { name, path, note, on }, action) {
  const t = theme();
  return h_flex().id(id).px(12).py(8).gap(12).items_center().rounded(8).when(on, el => el.bg(t.raised))
    .when(Boolean(action), el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click(action))
    .when(Boolean(action), el => el.child(h_flex().size(18).flex_none().items_center().justify_center().rounded(4).border_1()
      .border_color(on ? t.solid : t.input).when(on, box => box.bg(t.solid).child(icon("check", 12, "solid_foreground")))))
    .child(v_flex().flex_1().min_w(0).child(text(name, "body").when(on, el => el.font_bold()))
      .child(text(note ?? path, "small", "muted")));
}

export class NewSpace extends Window {
  constructor(cx) {
    super(cx);
    this.name = InputState.new({ placeholder: "Misalnya: Kantor" });
    this.name.on("submit", (_e, cx) => this.create(cx));
    this.name.focus();
    this.extra = []; // folders chosen here, not known in any space yet
    this.chosen = new Set();
  }

  // Projects of every space, each folder once.
  projects() {
    const found = new Map();
    for (const space of this.spaces) {
      for (const project of space.projects) {
        const entry = found.get(project.path) ?? { ...project, spaces: [] };
        found.set(project.path, { ...entry, spaces: [...entry.spaces, space.name] });
      }
    }
    const added = this.extra.filter(path => !found.has(path)).map(path => ({ path, name: path.split("/").pop(), spaces: [] }));
    return [...added, ...found.values()];
  }

  toggle(path, cx) {
    if (!this.chosen.delete(path)) this.chosen.add(path);
    cx.notify();
  }

  browse(cx) {
    cx.spawn(async (cx) => {
      const path = await pickFolder({ prompt: "Pilih" });
      if (!path) return;
      if (!this.extra.includes(path)) this.extra = [path, ...this.extra];
      this.chosen.add(path);
      cx.notify();
    });
  }

  create(cx) {
    const name = this.name.value().trim();
    if (!name) {
      this.problem = "Isi nama space dulu.";
      cx.notify();
      return;
    }
    const overlay = props().overlay;
    this.act(cx, async () => {
      const herdr = props().herdr ?? null;
      const id = await addSpace(name, [...this.chosen], herdr);
      try {
        await startCoordinator(id);
        run("space.select", { id: herdr ?? `nug-${id}` });
      } catch (error) {
        notify({ title: `Space ${name} dibuat, tetapi koordinatornya belum berjalan`, body: reason(error), level: "warning" });
      }
      closeOverlay(overlay);
    });
  }

  render() {
    const list = this.projects();
    return this.frame("Buat space",
      v_flex().gap(8).child(text("Nama", "small", "muted")).child(field(this.name)),
      v_flex().gap(8)
        .child(h_flex().items_center().child(text("Proyek", "small", "muted").flex_1())
          .child(button("nug-space-folder", "Pilih folder", { kind: "quiet" }, (_e, cx) => this.browse(cx))))
        .child(list.length ? v_flex().id("nug-space-projects").gap(4).max_h(300).overflow_y_scrollbar().children(list.map((project, index) => {
          const on = this.chosen.has(project.path);
          const there = project.spaces.length ? `Sudah ada di space ${project.spaces.join(", ")}` : null;
          return projectRow(`nug-space-project-${index}`, { ...project, on,
            note: there && on ? `${there}. Kedua koordinator bisa mengubah folder yang sama.` : there }, (_e, cx) => this.toggle(project.path, cx));
        })) : text("Belum ada proyek. Pilih foldernya, atau tambahkan nanti.", "small", "dim")),
      h_flex().gap(16).items_center()
        .child(text("Koordinator baru langsung dijalankan di space ini.", "small", "dim").flex_1().min_w(0))
        .child(button("nug-space-create", this.busy ? "Membuat..." : "Buat space", { kind: "primary", disabled: this.busy },
          (_e, cx) => this.create(cx))));
  }
}

export class SpaceProjects extends Window {
  constructor(cx) {
    super(cx);
    this.removing = null; // the project that waits for confirmation
  }

  tell(said) {
    const [title, ...body] = said.split("\n");
    notify({ title, body: body.join(" "), level: "success" });
  }

  confirmation(name) {
    const t = theme();
    return v_flex().px(12).py(12).gap(12).rounded(8).bg(t.raised)
      .child(v_flex().gap(4).child(text(`Hapus ${name} dari space ini?`, "head"))
        .child(text("Koordinator di space ini tidak bisa lagi memakainya. Foldernya tidak dihapus.", "small", "muted")))
      .child(h_flex().gap(12)
        .child(button("nug-project-remove", this.busy ? "Menghapus..." : "Hapus proyek", { kind: "primary", disabled: this.busy },
          (_e, cx) => this.act(cx, async (cx) => {
            this.tell(await removeProject(this.space.id, name));
            this.removing = null;
            this.refresh(cx);
          })))
        .child(button("nug-project-keep", "Tidak jadi", { kind: "quiet", disabled: this.busy }, (_e, cx) => {
          this.removing = null;
          this.problem = null;
          cx.notify();
        })));
  }

  browse(cx) {
    cx.spawn(async (cx) => {
      const path = await pickFolder({ prompt: "Tambah" });
      if (!path) return;
      this.act(cx, async (cx) => {
        this.tell(await addProject(this.space.id, path));
        this.refresh(cx);
      });
    });
  }

  render() {
    const space = this.spaces.find(one => one.id === this.space?.id);
    if (!space) return this.frame("Proyek", text("Memuat...", "small", "muted"));
    return this.frame(`Proyek di ${space.name}`,
      space.projects.length ? v_flex().id("nug-project-list").gap(4).max_h(400).overflow_y_scrollbar().children(space.projects.map((project, index) => {
        if (project.name === this.removing) return this.confirmation(project.name);
        const others = this.spaces.filter(one => one.id !== space.id && one.projects.some(other => other.path === project.path));
        return projectRow(`nug-project-${index}`, { ...project, on: true,
          note: others.length ? `${project.path}. Juga ada di space ${others.map(one => one.name).join(", ")}` : null })
          .child(iconButton(`nug-project-remove-${index}`, "trash", `Hapus ${project.name} dari space`, (_e, cx) => {
            this.removing = project.name;
            this.problem = null;
            cx.notify();
          }));
      })) : text("Belum ada proyek di space ini.", "small", "muted"),
      h_flex().gap(16).items_center()
        .child(text("Boleh folder apa saja. Commit dan worktree butuh git.", "small", "dim").flex_1().min_w(0))
        .child(button("nug-project-add", this.busy ? "Menambahkan..." : "Tambah folder", { kind: "primary", disabled: this.busy },
          (_e, cx) => this.browse(cx))));
  }
}

export class RenameSpace extends Window {
  constructor(cx) {
    super(cx);
    this.name = InputState.new({ value: props().name ?? "" });
    this.name.on("submit", (_e, cx) => this.save(cx));
    this.name.focus();
  }

  save(cx) {
    const overlay = props().overlay;
    this.act(cx, async () => {
      await renameSpace(props().space, this.name.value().trim());
      closeOverlay(overlay);
    });
  }

  render() {
    return this.frame("Ganti nama space", field(this.name),
      h_flex().justify_end().child(button("nug-space-rename", "Simpan nama", { kind: "primary", disabled: this.busy },
        (_e, cx) => this.save(cx))));
  }
}

export class RemoveSpace extends Window {
  constructor(cx) {
    super(cx);
    this.effect = null;
    this.act(cx, async () => { this.effect = await checkRemoval(props().space); });
  }

  render() {
    const { workers = [], coordinator, changes = [], unsaved = [] } = this.effect ?? {};
    const ended = [coordinator && "Koordinator", workers.length && `${workers.length} worker`].filter(Boolean).join(" dan ");
    const overlay = props().overlay;
    const warn = (line) => h_flex().gap(8).items_start().child(div().pt(2).child(icon("warning", 14, "blocked")))
      .child(text(line, "small", "blocked").flex_1().min_w(0));
    return this.frame(`Hapus space ${props().name}?`,
      v_flex().gap(12)
        .child(text(!this.effect && !this.problem ? "Memeriksa isinya..." : `${ended ? `${ended} di space ini dihentikan. ` : ""}Riwayat dan catatannya `
          + "disisihkan ke folder removed di data nug. Folder proyek tidak disentuh.", "small", "muted"))
        .children(changes.map(warn))
        .children(unsaved.length ? [warn(`Belum bisa dihapus. Worktree ini berisi kerja yang belum tersimpan: ${unsaved.join("; ")}`)] : []),
      h_flex().gap(12)
        .child(button("nug-space-remove", this.busy && this.effect ? "Menghapus..." : "Hapus space",
          { kind: "primary", disabled: this.busy || !this.effect || unsaved.length > 0 }, (_e, cx) => this.act(cx, async () => {
            const [title, ...body] = (await removeSpace(props().space)).split("\n");
            notify({ title, body: body.join(" "), level: "success" });
            closeOverlay(overlay);
          })))
        .child(button("nug-space-keep", "Tidak jadi", { kind: "quiet" }, close)));
  }
}

export class SpaceMenu {
  constructor(cx) {
    follow(this, cx);
  }

  item(id, label, action, color = "foreground") {
    const t = theme();
    return h_flex().id(id).h(32).px(12).items_center().rounded(4).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => { close(); action(cx); }).child(text(label, "small", color));
  }

  render() {
    const t = theme();
    const space = currentSpace();
    const at = spaces().findIndex(one => one.active);
    const front = spaces()[at];
    const move = (by) => run("space.move", { id: front.id, index: at + 1 + by });
    const running = Boolean(space?.board?.coordinator);
    const tell = (action, done) => action.then(() => done && notify({ title: done, level: "success" }),
      (error) => notify({ title: "Belum berhasil", body: reason(error), level: "error" }));
    return v_flex().size_full().p(4).bg(t.popover)
      .child(this.item("nug-menu-rename", "Ganti nama", () => space ? dialog("rename-space", { space: space.id, name: space.name, width: 420 })
        : run("space.rename", { id: front.id })))
      .when(Boolean(space), el => el.child(this.item("nug-menu-projects", "Kelola proyek", () => dialog("space-projects"))))
      .when(at > 0, el => el.child(this.item("nug-menu-left", "Pindah ke kiri", () => move(-1))))
      .when(at >= 0 && at < spaces().length - 1, el => el.child(this.item("nug-menu-right", "Pindah ke kanan", () => move(1))))
      .when(Boolean(space), el => el.child(div().h(1).mx(8).my(4).bg(t.border))
        .child(running ? this.item("nug-menu-stop", "Hentikan koordinator", () => tell(stopCoordinator(space.id), "Koordinator dihentikan"))
          : this.item("nug-menu-start", "Jalankan koordinator", () => tell(startCoordinator(space.id))))
        // The first space holds nug's own settings, so it stays.
        .when(space?.id !== this.spaces[0]?.id, menu => menu.child(this.item("nug-menu-remove", "Hapus space",
          () => dialog("remove-space", { space: space.id, name: space.name, width: 460 }), "blocked"))));
  }
}
