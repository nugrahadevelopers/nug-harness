import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { Answers } from "./answer.js";
import { CloseControl } from "./close.js";
import { follow } from "./data.js";
import { Details } from "./details.js";
import { preview } from "./report.js";
import { itemNote, turnOf, turns } from "./turns.js";
import {
  age, agentIcon, button, dialogHead, iconButton, isClosed, itemLabel, liveAgent, openTerminal, phaseLabel, shorten, status, text,
} from "./ui.js";
import { WorkerDetail } from "./worker.js";

const COLUMNS = [
  { id: "queued", title: "Antre", empty: "Tidak ada yang mengantre." },
  { id: "working", title: "Dikerjakan", empty: "Tidak ada yang dikerjakan." },
  { id: "mine", title: "Giliran Anda", empty: "Tidak ada yang menunggu Anda." },
  { id: "closed", title: "Selesai", empty: "Belum ada yang ditutup dalam 7 hari terakhir." },
];

export class Kanban {
  constructor(cx) {
    this.handle = cx.focus_handle();
    this.answers = new Answers(this);
    this.closing = new CloseControl(this);
    this.workerView = new WorkerDetail(this, (item) => h_flex().gap(8)
      .when(Boolean(item.worker), el => el.child(button("nug-kanban-open", "Buka tab worker", {}, () => this.openTab(item))))
      .child(button("nug-kanban-back", "Kembali", {}, (_e, cx) => this.back(cx))));
    this.details = new Details(() => { this.workerView.reset(); this.closing.clear(); });
    follow(this, cx, (cx) => { if (this.details.id) this.details.select(this.details.id, cx); });
    this.handle.focus();
  }

  spaceChanged(cx) {
    this.back(cx);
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

  card(item, turn) {
    const t = theme();
    const closed = isClosed(item);
    const note = closed ? (item.status === "dropped" ? "Dibatalkan" : preview(item.last_report ?? "", 90))
      : turn?.kind === "question" ? turn.title : turn?.kind === "permission" && turn.message ? `Meminta izin: ${turn.message}`
      : itemNote(this.board, item, turn);
    const time = closed ? item.updated_at : turn?.time ?? liveAgent(item.worker?.terminal)?.since ?? item.updated_at;
    const card = v_flex().id(`nug-card-${item.id}`).flex_none().gap(4).cursor_pointer()
      .on_click((_e, cx) => { this.details.select(item.id, cx); cx.notify(); })
      .child(text(item.title, "body", closed ? "muted" : "foreground").when(!closed, el => el.font_bold()))
      .when(Boolean(note), el => el.child(text(shorten(note ?? ""), "small", turn ? "foreground" : closed ? "dim" : "muted")))
      .child(h_flex().pt(4).gap(8).items_center()
        .when(!closed, el => el.child(status(turn ? "you" : itemLabel(item).kind)))
        .child(agentIcon(item.worker?.agent ?? item.agent))
        .child(text(item.project, "note", "muted").flex_1().min_w(0).truncate())
        .child(text(age(time), "note", "dim").flex_none()));
    if (closed) return card.px(4).py(12).border_b_1().border_color(t.border).hover(s => s.bg(t.hover));
    return card.p(16).py(12).rounded(12).bg(t.raised).border_1().border_color(turn ? t.accent : t.raised).hover(s => s.bg(t.hover));
  }

  column({ id, title, empty }, waiting) {
    const items = this.items().filter(item => {
      if (isClosed(item)) return id === "closed";
      if (turnOf(waiting, item)) return id === "mine";
      return id === (item.status === "queued" ? "queued" : "working");
    });
    // The same order as everywhere else: the most pressing first.
    if (id === "mine") items.sort((a, b) => waiting.indexOf(turnOf(waiting, a)) - waiting.indexOf(turnOf(waiting, b)));
    return v_flex().flex_1().min_w(0).h_full().gap(12)
      .child(h_flex().px(4).items_center().child(text(title, "head").flex_1())
        .child(text(String(items.length), "small", id === "mine" && items.length ? "accent" : "dim")))
      .child(v_flex().id(`nug-column-${id}`).flex_1().min_h(0).gap(id === "closed" ? 0 : 12).pb(8).overflow_y_scrollbar()
        .children(items.length ? items.map(item => this.card(item, turnOf(waiting, item)))
          : [text(empty, "small", "dim").px(4)]));
  }

  render() {
    const t = theme();
    const selected = this.details.id ? this.items().find(item => item.id === this.details.id) ?? this.details.value : null;
    let body;
    if (this.details.id && selected) {
      body = h_flex().flex_1().min_h(0).justify_center().items_stretch()
        .child(div().w(760).h_full().child(this.workerView.render(selected, this.details)));
    } else if (this.board) {
      const waiting = turns(this.board);
      body = h_flex().flex_1().min_h(0).px(24).pt(20).pb(16).gap(28).items_stretch()
        .children(COLUMNS.map(column => this.column(column, waiting)));
    } else {
      body = text(this.error ?? "Memuat...", "small", "muted").p(20);
    }
    return v_flex().id("nug-kanban-root").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().bg(this.details.id ? t.chrome : t.popover)
      .child(dialogHead("Kanban", this.board ? `${this.board.workers.running} dari ${this.board.workers.max} worker` : "",
        iconButton("nug-kanban-close", "close", "Tutup", () => closeOverlay(props().overlay))))
      .child(body);
  }
}
