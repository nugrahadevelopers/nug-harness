import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, run, setBadge, spaces, theme } from "herdr";
import { follow } from "./data.js";
import { filesTab, toggleFiles } from "./files.js";
import { turns } from "./turns.js";
import { agentIcon, icon, iconButton, liveAgent, openCommits, openInbox, openKanban, sessionLabel, text } from "./ui.js";

export class Bar {
  constructor(cx) {
    follow(this, cx);
  }

  // What the tab in front is: the coordinator, a worker, or any other tab.
  subject() {
    const terminal = focused()?.terminal;
    const { coordinator, items } = this.board ?? { items: [] };
    if (terminal && coordinator?.terminal === terminal) {
      const state = liveAgent(terminal)?.status ?? coordinator.session?.state;
      return { title: coordinator.name, note: sessionLabel(state).kind === "idle" ? "Siap menerima tugas" : sessionLabel(state).text,
        agent: coordinator.agent };
    }
    const item = items.find(one => one.worker?.terminal === terminal);
    if (terminal && item) {
      return { title: item.title, note: [item.project, item.worker.branch].filter(Boolean).join(", "), agent: item.worker.agent,
        project: item.project };
    }
    const space = spaces().find(s => s.id === focused()?.space) ?? spaces().find(s => s.active);
    return { title: space?.tabs.find(tab => tab.active)?.name ?? "Belum ada tab" };
  }

  link(id, name, label, action, on = false) {
    const t = theme();
    return h_flex().id(id).h(32).pl(8).pr(12).gap(8).flex_none().items_center().rounded(8).cursor_pointer()
      .bg(on ? t.selected : t.chrome).hover(s => s.bg(on ? t.selected : t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action)
      .child(icon(name, 16, on ? "foreground" : "muted")).child(text(label).when(on, el => el.font_bold()));
  }

  render() {
    const t = theme();
    const { title, note, agent, project } = this.subject();
    const waiting = turns(this.board).length;
    const everywhere = this.spaces.reduce((sum, space) => sum + turns(space.board).length, 0);
    setBadge(everywhere ? String(everywhere) : null);
    return h_flex().size_full().pl(20).pr(12).gap(8).items_center().border_b_1().border_color(t.border)
      .when(Boolean(agent), el => el.child(agentIcon(agent, 16, "foreground")))
      .child(text(title, "head").flex_none().max_w("50%").truncate())
      .child(text(note ?? "", "small", "dim").flex_1().min_w(0).truncate())
      .when(!this.foreign, el => el.child(waiting
        ? h_flex().id("nug-turns").h(32).pl(8).pr(12).gap(8).flex_none().items_center().rounded(8).bg(t.accent).cursor_pointer()
          .hover(s => s.opacity(0.9)).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => openInbox())
          .child(icon("inbox", 16, "accent_foreground")).child(text(`${waiting} giliran Anda`, "small", "accent_foreground").font_bold())
        : this.link("nug-turns", "inbox", "Giliran Anda", () => openInbox()))
        .child(this.link("nug-kanban", "kanban", "Kanban", openKanban))
        .child(this.link("nug-commits", "commit", "Commit", () => openCommits(project)))
        .child(this.link("nug-files", "file", "File", () => toggleFiles(project), Boolean(filesTab()?.active))))
      .child(iconButton("nug-toggle-board", "panel", "Tampilkan atau sembunyikan panel", () => run("layout.toggle", { id: "nug-board" })));
  }
}
