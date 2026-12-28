import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { CloseControl } from "./close.js";
import { follow } from "./data.js";
import { Details } from "./details.js";
import { ago, button, dot, itemState, openInbox, openTerminal, phaseLabel, sessionLabel } from "./ui.js";
import { WorkerDetail } from "./worker.js";

// A report can be long; the card only needs its start.
const shorten = (text) => text.length > 140 ? `${text.slice(0, 139).trimEnd()}…` : text;
const oldestFirst = (a, b) => a.updated_at.localeCompare(b.updated_at);
const COLUMNS = [
  { id: "queued", title: "Antre", empty: "Tidak ada yang mengantre." },
  { id: "working", title: "Dikerjakan", empty: "Tidak ada yang dikerjakan." },
  { id: "needs_decision", title: "Perlu dijawab", empty: "Tidak ada pertanyaan.", sort: oldestFirst },
  { id: "closed", title: "Selesai", empty: "Belum ada yang ditutup dalam 7 hari terakhir." },
];

export class Kanban {
  constructor(cx) {
    this.handle = cx.focus_handle();
    this.closing = new CloseControl(this);
    this.workerView = new WorkerDetail(this, (item) => h_flex().gap(8)
      .when(Boolean(item.worker), el => el.child(button("nug-kanban-open", "Buka tab worker", {}, () => this.openTab(item))))
      .child(button("nug-kanban-back", "Kembali", {}, (_e, cx) => this.back(cx))));
    this.details = new Details(() => { this.workerView.reset(); this.closing.clear(); });
    follow(this, cx, (cx) => { if (this.details.id) this.details.select(this.details.id, cx); });
    this.handle.focus();
  }

  items() {
    return [...(this.board?.items ?? []), ...(this.board?.closed ?? [])];
  }

  openTab(item) {
    closeOverlay(props().overlay);
    openTerminal(item.worker.terminal);
  }

  back(cx) {
    this.details.select(null, cx);
    cx.notify();
  }

  key(event, cx) {
    if (event.key !== "escape") return;
    if (this.details.id) this.back(cx);
    else closeOverlay(props().overlay);
    cx.stop_propagation();
  }

  card(t, item) {
    const closed = item.status === "done" || item.status === "dropped";
    const question = this.board.inbox.find(entry => entry.item_id === item.id && entry.state === "open");
    const session = item.worker ? sessionLabel(itemState(item)) : { text: "Sesi tidak berjalan", color: t.dim };
    const note = closed ? item.last_report : item.status === "needs_decision" ? item.decision : item.next_step;
    return v_flex().id(`nug-card-${item.id}`).flex_none().p(12).gap(6).rounded(8).bg(t.raised).cursor_pointer()
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => { this.details.select(item.id, cx); cx.notify(); })
      .child(div().text_size(13).font_medium().text_color(closed ? t.muted : t.foreground).child(item.title))
      .when(Boolean(note), el => el.child(div().text_size(12.5)
        .text_color(item.status === "needs_decision" ? t.accent : t.muted).child(shorten(note ?? ""))))
      .child(h_flex().gap(7).items_center().text_size(12).text_color(t.dim)
        .when(!closed, el => el.child(dot(session.color)))
        .child(div().flex_1().min_w(0).truncate().child(closed ? phaseLabel(item)
          : item.phase === "ship" ? `${session.text}, merilis` : session.text))
        .child(div().flex_none().child(ago(item.updated_at))))
      .child(div().truncate().text_size(12).text_color(t.dim).child(item.project))
      .when(Boolean(question), el => el.child(h_flex().pt(2).child(
        button(`nug-card-answer-${item.id}`, "Jawab", { primary: true }, (_e, cx) => {
          cx.stop_propagation(); // the card itself opens the details
          closeOverlay(props().overlay);
          openInbox(question.key);
        }))));
  }

  column(t, { id, title, empty, sort }) {
    const items = this.items().filter(item => id === "closed" ? ["done", "dropped"].includes(item.status) : item.status === id);
    if (sort) items.sort(sort);
    return v_flex().flex_1().min_w(0).h_full().gap(10)
      .child(h_flex().px(4).items_center().text_size(13)
        .child(div().flex_1().font_semibold().child(title))
        .child(div().text_color(id === "needs_decision" && items.length ? t.accent : t.dim).child(String(items.length))))
      .child(v_flex().id(`nug-column-${id}`).flex_1().min_h(0).gap(8).pb(8).overflow_y_scrollbar()
        .children(items.length ? items.map(item => this.card(t, item))
          : [div().px(4).text_size(12.5).text_color(t.dim).child(empty)]));
  }

  render() {
    const t = theme();
    const selected = this.details.id ? this.items().find(item => item.id === this.details.id) ?? this.details.value : null;
    let body;
    if (this.details.id && selected) {
      body = h_flex().flex_1().min_h(0).justify_center().items_stretch()
        .child(div().w(760).h_full().child(this.workerView.render(selected, this.details)));
    } else if (this.board) {
      body = h_flex().flex_1().min_h(0).p(16).gap(16).items_stretch().children(COLUMNS.map(column => this.column(t, column)));
    } else {
      body = div().p(20).text_size(13).text_color(t.muted).child(this.error ?? "Memuat...");
    }
    return v_flex().id("nug-kanban-root").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().bg(t.chrome).text_color(t.foreground)
      .child(h_flex().h(54).flex_none().px(20).gap(10).items_center().border_b_1().border_color(t.border)
        .child(div().text_size(16).font_semibold().child("Kanban"))
        .child(div().flex_1().text_size(13).text_color(t.muted)
          .child(this.board ? `${this.board.workers.running} dari ${this.board.workers.max} worker berjalan` : ""))
        .child(button("nug-kanban-close", "Tutup", {}, () => closeOverlay(props().overlay))))
      .child(body);
  }
}
