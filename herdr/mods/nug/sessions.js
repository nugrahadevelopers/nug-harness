import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, setAgentOrder, spaces, run, theme } from "herdr";
import { follow } from "./data.js";
import { dot, openTerminal, sessionLabel } from "./ui.js";

export class Sessions {
  constructor(cx) {
    follow(this, cx);
  }

  row(id, { title, detail, state, note, active, waiting }, action) {
    const t = theme();
    const label = sessionLabel(state);
    return h_flex().id(id).w_full().px(10).py(8).gap(10).items_start().rounded(8).cursor_pointer()
      .bg(active ? t.selected : t.chrome).hover(s => s.bg(active ? t.selected : t.hover)).on_click(action)
      .child(div().pt(5).child(dot(waiting ? t.accent : label.color)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(13).font_medium().text_color(t.foreground).child(title))
        .when(Boolean(detail), el => el.child(div().truncate().text_size(12).text_color(t.muted).child(detail)))
        .child(div().truncate().text_size(11.5).text_color(waiting ? t.accent : t.dim).child(note ?? label.text)));
  }

  render() {
    const t = theme();
    const live = agents();
    const at = (terminal) => live.find(agent => agent.address === terminal);
    const items = (this.board?.items ?? []).filter(item => item.worker);
    const coordinator = this.board?.coordinator;
    const known = [coordinator?.terminal, ...items.map(item => item.worker.terminal)].filter(Boolean);
    setAgentOrder(known);
    // Tabs nug did not start stay reachable: this layout has no tab bar.
    const others = spaces().flatMap(space => space.tabs.map(tab => ({ space, tab })))
      .filter(({ tab }) => !live.some(agent => agent.tab === tab.id && known.includes(agent.address)));
    const heading = (text) => div().px(10).pt(14).pb(4).text_size(12).text_color(t.dim).child(text);

    return v_flex().size_full().bg(t.chrome)
      .child(div().h(46).flex_none())
      .child(v_flex().id("nug-session-list").flex_1().min_h(0).px(8).pb(12).gap(2).overflow_y_scrollbar()
        .child(coordinator
          ? this.row("nug-coordinator", {
              title: coordinator.name, state: at(coordinator.terminal)?.status ?? coordinator.session.state,
              active: Boolean(at(coordinator.terminal)?.focused),
            }, () => openTerminal(coordinator.terminal))
          : div().px(10).py(8).text_size(12.5).text_color(t.muted).child(this.board
              ? "Koordinator tidak berjalan. Jalankan: nug coordinator start" : this.error ?? "Memuat..."))
        .when(items.length > 0, el => el.child(heading("Worker")))
        .children(items.map(item => this.row(`nug-worker-${item.id}`, {
          title: item.id, detail: item.title, state: at(item.worker.terminal)?.status ?? item.session?.state,
          note: item.status === "needs_decision" ? "Menunggu jawaban Anda" : null,
          waiting: item.status === "needs_decision", active: Boolean(at(item.worker.terminal)?.focused),
        }, () => openTerminal(item.worker.terminal))))
        .when(others.length > 0, el => el.child(heading("Tab lain")))
        .children(others.map(({ space, tab }) => this.row(`nug-tab-${tab.id}`, {
          title: tab.named ? tab.name : `${space.name}, tab ${tab.index}`, state: tab.status ?? "idle",
          note: tab.status ? null : "Terminal", active: space.active && tab.active,
        }, () => run("tab.select", { id: tab.id })))));
  }
}
