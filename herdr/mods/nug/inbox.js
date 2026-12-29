// "Giliran Anda" as a window: every question, permission, report and note, with room to read and answer.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { Answers } from "./answer.js";
import { CloseControl } from "./close.js";
import { answerText, closeEntry, follow, openLink } from "./data.js";
import { report } from "./report.js";
import { turns } from "./turns.js";
import { age, agentIcon, ago, button, dialogHead, iconButton, labelled, mono, openCapture, openTerminal, status, text } from "./ui.js";

const STATE = { enriching: "Sedang dilengkapi koordinator", answered: "Jawaban terkirim, menunggu koordinator" };

export class Inbox {
  constructor(cx) {
    this.selected = props()?.selected ?? null;
    this.answers = new Answers(this);
    this.closing = new CloseControl(this);
    this.handle = cx.focus_handle();
    this.reply = InputState.new({ placeholder: "Tulis jawaban sendiri, lalu tekan Enter" });
    this.reply.on("submit", (_e, cx) => {
      const value = this.reply.value().trim();
      const entry = this.current()?.entry;
      if (value && entry) this.answers.send(entry, cx, () => answerText(entry, value), () => this.reply.set_value(""));
    });
    follow(this, cx);
    this.handle.focus();
  }

  spaceChanged(cx) {
    this.selected = null;
    this.closing.clear();
    this.reply.set_value("");
  }

  // Entries already with the coordinator stay visible below the ones that wait.
  passedOn() {
    return (this.board?.inbox ?? []).filter(entry => entry.state !== "open").map(entry => ({
      key: entry.key, kind: "passed", entry, item: this.board.items.find(item => item.id === entry.item_id),
      title: entry.ask ?? entry.title, note: STATE[entry.state], time: entry.updated_at,
    }));
  }

  all() {
    return [...turns(this.board), ...this.passedOn()];
  }

  current() {
    const list = this.all();
    return list.find(turn => turn.key === this.selected) ?? list[0] ?? null;
  }

  select(turn, cx) {
    this.selected = turn.key;
    this.closing.clear();
    this.reply.set_value("");
    cx.notify();
  }

  key(event, cx) {
    if (event.key === "escape") closeOverlay(props().overlay);
    else if (event.key === "up" || event.key === "down") {
      const list = this.all();
      const at = list.findIndex(turn => turn.key === this.current()?.key);
      const next = list[at + (event.key === "down" ? 1 : -1)];
      if (next) this.select(next, cx);
    } else return;
    cx.stop_propagation();
  }

  openTab(terminal) {
    closeOverlay(props().overlay);
    openTerminal(terminal);
  }

  row(turn, current) {
    const t = theme();
    const on = turn.key === current?.key;
    return h_flex().id(`nug-inbox-${turn.key}`).px(12).py(8).gap(12).items_start().rounded(8).cursor_pointer()
      .bg(on ? t.selected : t.popover).hover(s => s.bg(on ? t.selected : t.hover)).on_click((_e, cx) => this.select(turn, cx))
      .child(div().pt(3).child(status(turn.kind === "passed" ? "work" : "you")))
      .child(v_flex().flex_1().min_w(0).gap(4).child(text(turn.title, "body").font_bold())
        .child(text(turn.entry?.urgency === "urgent" ? `Mendesak, ${turn.note}` : turn.note, "small", "muted")))
      .child(text(age(turn.time), "note", "dim").flex_none().pt(2));
  }

  list(current) {
    const passed = this.passedOn();
    return v_flex().id("nug-inbox-list").w(320).flex_none().h_full().p(8).gap(4).border_r_1().border_color(theme().border)
      .overflow_y_scrollbar()
      .children(turns(this.board).map(turn => this.row(turn, current)))
      .when(passed.length > 0, el => el.child(text("Di koordinator", "note", "dim").px(12).pt(16).pb(4)))
      .children(passed.map(turn => this.row(turn, current)));
  }

  origin(turn) {
    const place = turn.item ? `${turn.item.title} di ${turn.item.project}` : turn.entry?.sender === "user" ? "Catatan Anda" : turn.note;
    return h_flex().gap(8).items_center()
      .when(Boolean(turn.item?.worker), el => el.child(agentIcon(turn.item.worker.agent)))
      .child(text(turn.time ? `${place}, ${ago(turn.time)}` : place, "small", "muted"));
  }

  entryBody(entry) {
    const t = theme();
    return v_flex().gap(20)
      .when(Boolean(STATE[entry.state]), el => el.child(text(`${STATE[entry.state]}${entry.answer ? `: ${entry.answer}` : ""}`, "body")))
      .when(entry.options.length > 0, el => el.child(this.answers.options(entry, "inbox")))
      .when(Boolean(entry.context), el => el.child(labelled("Konteks dari koordinator", text(entry.context, "body"))))
      .when(entry.links.length > 0, el => el.child(labelled("Tautan", v_flex().gap(4).children(entry.links.map((link, index) =>
        text(link).id(`nug-link-${index}`).truncate().underline().cursor_pointer().hover(s => s.text_color(t.muted))
          .on_click(() => openLink(link)))))))
      .child(labelled("Riwayat", v_flex().gap(4).children(entry.events.map(event => h_flex().gap(12).items_start()
        .child(text(ago(event.created_at), "small", "dim").w(96).flex_none())
        .child(text(event.detail, "small", "muted").flex_1().min_w(0))))));
  }

  body(turn) {
    if (turn.entry) return this.entryBody(turn.entry);
    if (turn.kind === "report") return report(`nug-report-${turn.item.id}`, turn.item.last_report ?? "");
    return v_flex().gap(12)
      .when(Boolean(turn.message), el => el.child(div().px(12).py(8).rounded(4).bg(theme().background).child(mono(turn.message))))
      .child(text(turn.kind === "permission" ? "Izin hanya bisa dijawab di tab-nya, supaya Anda melihat seluruh permintaannya."
        : "Pertanyaan ini belum dijawab. Jawab langsung di tab worker.", "body", "muted"));
  }

  footer(turn) {
    const t = theme();
    const { entry, terminal, item } = turn;
    const tab = item?.worker?.terminal ?? terminal;
    const asking = item && !entry && this.closing.isAsking(item);
    const open = entry?.state === "open";
    return v_flex().flex_none().px(24).py(12).gap(8).border_t_1().border_color(t.border)
      .children([entry && this.answers.status(entry)].filter(Boolean))
      .when(open, el => el.child(Input.new(this.reply).h(40).px(12).rounded(8).border_1().border_color(t.input).bg(t.chrome)
        .text_size(14).text_color(t.foreground)))
      .when(Boolean(asking), el => el.child(this.closing.confirmation(item)))
      .when(!asking, el => el.child(h_flex().gap(16)
        .when(turn.kind === "report", row => row.child(this.closing.closeButton(item, "inbox")))
        .when(Boolean(tab), row => row.child(button("nug-inbox-tab", turn.kind === "permission" ? "Buka tab untuk menjawab" : "Buka tab worker",
          { kind: entry || turn.kind === "report" ? "quiet" : "primary" }, () => this.openTab(tab))))
        .when(Boolean(entry), row => row.child(button("nug-inbox-close", turn.kind === "todo" ? "Selesai" : "Tutup tanpa menjawab",
          { kind: turn.kind === "todo" ? "plain" : "quiet", disabled: Boolean(this.answers.sending) },
          (_e, cx) => this.answers.send(entry, cx, () => closeEntry(entry)))))));
  }

  render() {
    const t = theme();
    const current = this.current();
    const waiting = turns(this.board).length;
    const snoozed = this.board?.snoozed;
    const note = [waiting ? `${waiting} menunggu` : "Tidak ada yang menunggu", snoozed && `${snoozed} ditunda`].filter(Boolean).join(", ");
    return v_flex().id("nug-inbox-root").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().h(660).bg(t.popover)
      .child(dialogHead("Giliran Anda", this.board ? note : "", button("nug-inbox-new", "Catat", {}, openCapture),
        iconButton("nug-inbox-esc", "close", "Tutup", () => closeOverlay(props().overlay))))
      .child(current
        ? h_flex().flex_1().min_h(0).items_stretch().child(this.list(current))
          .child(v_flex().flex_1().min_w(0).h_full()
            .child(v_flex().id(`nug-inbox-detail-${current.key}`).flex_1().min_h(0).px(24).py(20).gap(20).overflow_y_scrollbar()
              .child(v_flex().gap(4).child(text(current.title, "title")).child(this.origin(current)))
              .child(this.body(current)))
            .child(this.footer(current)))
        : v_flex().flex_1().items_center().justify_center().gap(4)
          .child(text(this.board ? "Tidak ada yang menunggu Anda." : "Memuat...", "title"))
          .child(text(this.error ?? "Pertanyaan, permintaan izin, dan laporan worker akan muncul di sini.", "small", "muted")));
  }
}
