import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, setAgentOrder, spaces, run, theme } from "herdr";
import { follow } from "./data.js";
import { quotaSummary } from "./quota.js";
import { itemNote, turnOf, turns } from "./turns.js";
import { age, agentIcon, icon, itemLabel, liveAgent, openCapture, openTerminal, sessionLabel, status, text } from "./ui.js";

export class Sessions {
  constructor(cx) {
    follow(this, cx);
  }

  row(id, { title, note, kind, agent, time, active }, action) {
    const t = theme();
    return h_flex().id(id).w_full().px(12).py(8).gap(12).items_start().rounded(8).cursor_pointer()
      .bg(active ? t.selected : t.chrome).hover(s => s.bg(active ? t.selected : t.hover)).on_click(action)
      .child(div().pt(3).child(status(kind)))
      .child(v_flex().flex_1().min_w(0)
        .child(text(title, "body").font_bold().truncate())
        .child(text(note, "small", kind === "you" ? "accent" : kind === "work" ? "muted" : "dim").truncate()))
      .child(v_flex().flex_none().pt(3).gap(4).items_end().child(agentIcon(agent)).child(text(time ?? "", "note", "dim")));
  }

  worker(item, turn) {
    const live = liveAgent(item.worker?.terminal);
    return this.row(`nug-worker-${item.id}`, {
      title: item.title, note: itemNote(this.board, item, turn), kind: turn ? "you" : itemLabel(item).kind,
      agent: item.worker?.agent, time: age(turn?.time ?? live?.since ?? item.updated_at), active: Boolean(live?.focused),
    }, () => { if (item.worker) openTerminal(item.worker.terminal); });
  }

  coordinator(waiting) {
    const { coordinator } = this.board ?? {};
    if (!coordinator) {
      return text(this.board ? "Koordinator tidak berjalan. Jalankan: nug coordinator start" : this.error ?? "Memuat...",
        "small", "muted").px(12).py(8);
    }
    const live = liveAgent(coordinator.terminal);
    const label = sessionLabel(live?.status ?? coordinator.session?.state);
    const blocked = waiting.some(turn => turn.key === "permission-coordinator");
    return this.row("nug-coordinator", {
      title: coordinator.name, note: label.kind === "idle" ? "Siap menerima tugas" : label.text, kind: blocked ? "you" : label.kind,
      agent: coordinator.agent, time: age(live?.since), active: Boolean(live?.focused),
    }, () => openTerminal(coordinator.terminal));
  }

  render() {
    const t = theme();
    const items = this.board?.items ?? [];
    const waiting = turns(this.board);
    const live = agents();
    const known = [this.board?.coordinator?.terminal, ...items.map(item => item.worker?.terminal)].filter(Boolean);
    setAgentOrder(known);
    // Tabs nug did not start stay reachable: this layout has no tab bar.
    const others = spaces().flatMap(space => space.tabs.map(tab => ({ space, tab })))
      .filter(({ tab }) => !live.some(agent => agent.tab === tab.id && known.includes(agent.address)));
    const mine = items.filter(item => turnOf(waiting, item));
    const running = items.filter(item => !turnOf(waiting, item));
    const group = (title, note, color = "dim") => h_flex().px(12).pt(16).pb(4).items_center()
      .child(text(title, "note", color).flex_1().when(color === "accent", el => el.font_bold()))
      .when(Boolean(note), el => el.child(text(note, "note", "dim")));
    const { workers } = this.board ?? {};
    const count = workers && `${workers.running} dari ${workers.max} worker`;

    return v_flex().size_full().bg(t.chrome)
      .child(div().h(48).flex_none())
      .child(h_flex().id("nug-capture").mx(8).h(34).px(12).gap(8).flex_none().items_center().rounded(8).border_1()
        .border_color(t.input).cursor_pointer().hover(s => s.bg(t.hover)).on_click(openCapture)
        .child(icon("note", 15)).child(text("Catat sesuatu", "small", "muted")))
      .child(v_flex().id("nug-session-list").flex_1().min_h(0).px(8).pt(8).pb(12).gap(4).overflow_y_scrollbar()
        .child(this.coordinator(waiting))
        .when(mine.length > 0, el => el.child(group("Giliran Anda", running.length ? null : count, "accent")))
        .children(mine.map(item => this.worker(item, turnOf(waiting, item))))
        .when(running.length > 0, el => el.child(group("Sedang berjalan", count)))
        .children(running.map(item => this.worker(item, null)))
        .when(Boolean(this.board) && !items.length, el => el.child(group("Worker", count))
          .child(text("Belum ada worker yang berjalan.", "small", "dim").px(12).py(4)))
        .when(others.length > 0, el => el.child(group("Tab lain")))
        .children(others.map(({ space, tab }) => {
          const active = space.active && tab.active;
          return h_flex().id(`nug-tab-${tab.id}`).px(12).py(8).gap(12).items_center().rounded(8).cursor_pointer()
            .bg(active ? t.selected : t.chrome).hover(s => s.bg(active ? t.selected : t.hover))
            .on_click(() => run("tab.select", { id: tab.id })).child(icon("terminal", 14, "dim"))
            .child(text(tab.named ? tab.name : `${space.name}, tab ${tab.index}`, "body", "muted").flex_1().min_w(0).truncate());
        })))
      .child(quotaSummary(this.board?.quota ?? []));
  }
}
