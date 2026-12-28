import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import { answerOption, answerText, closeEntry, follow, openLink } from "./data.js";
import { ago, button, openCapture, openTerminal } from "./ui.js";

const STATE = { enriching: "Sedang dilengkapi koordinator", answered: "Jawaban terkirim, menunggu koordinator" };

export class Inbox {
  constructor(cx) {
    this.selected = props()?.selected ?? null;
    this.problem = null;
    this.sending = false;
    this.handle = cx.focus_handle();
    this.reply = InputState.new({ placeholder: "Tulis jawaban sendiri, lalu tekan Enter" });
    this.reply.on("submit", (_e, cx) => {
      const text = this.reply.value().trim();
      const entry = this.current();
      if (text && entry) this.act(cx, () => answerText(entry, text), () => this.reply.set_value(""));
    });
    follow(this, cx);
    this.handle.focus();
  }

  entries() {
    return this.board?.inbox ?? [];
  }

  current() {
    return this.entries().find(entry => entry.key === this.selected) ?? this.entries()[0] ?? null;
  }

  select(entry, cx) {
    this.selected = entry.key;
    this.problem = null;
    this.reply.set_value("");
    cx.notify();
  }

  act(cx, action, after) {
    if (this.sending) return;
    this.sending = true;
    this.problem = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await action();
        after?.();
      } catch (error) {
        this.problem = String(error?.message ?? error);
      }
      this.sending = false;
      this.refresh(cx);
      cx.notify();
    });
  }

  key(event, cx) {
    if (event.key === "escape") closeOverlay(props().overlay);
    else if (event.key === "up" || event.key === "down") {
      const list = this.entries();
      const next = list[list.indexOf(this.current()) + (event.key === "down" ? 1 : -1)];
      if (next) this.select(next, cx);
    } else return;
    cx.stop_propagation();
  }

  list(t, current) {
    return v_flex().id("nug-inbox-list").w(300).flex_none().h_full().p(8).gap(2).border_r_1().border_color(t.border)
      .overflow_y_scrollbar()
      .children(this.entries().map(entry => v_flex().id(`nug-inbox-${entry.key}`).px(10).py(9).gap(3).rounded(8)
        .cursor_pointer().bg(entry === current ? t.selected : t.popover).hover(s => s.bg(entry === current ? t.selected : t.hover))
        .on_click((_e, cx) => this.select(entry, cx))
        .child(div().text_size(13).font_medium().text_color(entry.state === "open" ? t.foreground : t.muted).child(entry.title))
        .child(div().text_size(12).text_color(entry.urgency === "urgent" ? t.blocked : t.dim)
          .child(STATE[entry.state] ?? `${entry.urgency === "urgent" ? "Mendesak, " : ""}${ago(entry.created_at)}`))));
  }

  detail(t, entry) {
    const item = this.board.items.find(one => one.id === entry.item_id);
    const answerable = entry.state === "open" && !this.sending;
    const section = (title, content) => v_flex().gap(5).child(div().text_size(12).text_color(t.dim).child(title)).child(content);
    return v_flex().flex_1().min_w(0).h_full()
      .child(v_flex().id("nug-inbox-detail").flex_1().min_h(0).p(22).gap(18).overflow_y_scrollbar()
        .child(v_flex().gap(6)
          .child(div().text_size(18).font_semibold().child(entry.ask ?? entry.title))
          .child(div().text_size(12.5).text_color(t.muted)
            .child(`${entry.ask ? `${entry.title}, ` : ""}${entry.sender === "user" ? "catatan Anda" : `dari ${entry.sender}`}, ${ago(entry.created_at)}`)))
        .when(Boolean(STATE[entry.state]), el => el.child(div().text_size(13).text_color(t.accent)
          .child(`${STATE[entry.state]}${entry.answer ? `: ${entry.answer}` : ""}`)))
        .when(entry.options.length > 0, el => el.child(v_flex().gap(6).children(entry.options.map((option, index) =>
          h_flex().id(`nug-option-${index}`).px(14).py(11).gap(12).rounded(8).border_1().border_color(t.input).bg(t.raised)
            .when(!answerable, row => row.opacity(0.5))
            .when(answerable, row => row.cursor_pointer().hover(s => s.border_color(t.accent))
              .on_click((_e, cx) => this.act(cx, () => answerOption(entry, index + 1))))
            .child(div().flex_none().text_size(13).text_color(t.accent).child(String(index + 1)))
            .child(div().flex_1().min_w(0).text_size(13.5).child(option))))))
        .when(Boolean(entry.context), el => el.child(section("Konteks", div().text_size(13).child(entry.context))))
        .when(entry.links.length > 0, el => el.child(section("Tautan", v_flex().gap(3).children(entry.links.map((link, index) =>
          div().id(`nug-link-${index}`).truncate().text_size(13).text_color(t.accent).cursor_pointer()
            .hover(s => s.opacity(0.8)).on_click(() => openLink(link)).child(link))))))
        .child(section("Riwayat", v_flex().gap(3).children(entry.events.map(event =>
          h_flex().gap(12).items_start().text_size(12.5)
            .child(div().w(92).flex_none().text_color(t.dim).child(ago(event.created_at)))
            .child(div().flex_1().min_w(0).text_color(t.muted).child(event.detail)))))))
      .child(v_flex().p(14).gap(10).border_t_1().border_color(t.border)
        .when(Boolean(this.problem), el => el.child(div().text_size(12.5).text_color(t.blocked).child(this.problem)))
        .when(entry.state === "open", el => el.child(Input.new(this.reply).h(36).px(10).rounded(8).border_1()
          .border_color(t.input).bg(t.background).text_size(13).text_color(t.foreground)))
        .child(h_flex().gap(8)
          .when(Boolean(item?.worker), el => el.child(button("nug-inbox-worker", "Buka tab worker", {}, () => {
            closeOverlay(props().overlay);
            openTerminal(item.worker.terminal);
          })))
          .child(button("nug-inbox-close", "Tutup tanpa menjawab", { disabled: this.sending }, (_e, cx) =>
            this.act(cx, () => closeEntry(entry))))
          .when(this.sending, el => el.child(div().py(7).text_size(12.5).text_color(t.muted).child("Mengirim...")))));
  }

  render() {
    const t = theme();
    const current = this.current();
    const waiting = this.entries().filter(entry => entry.state === "open").length;
    return v_flex().id("nug-inbox-root").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().h(640).bg(t.popover).text_color(t.foreground)
      .child(h_flex().h(54).flex_none().px(18).gap(10).items_center().border_b_1().border_color(t.border)
        .child(div().text_size(16).font_semibold().child("Inbox"))
        .child(div().flex_1().text_size(13).text_color(t.muted)
          .child(waiting ? `${waiting} menunggu jawaban` : "Tidak ada yang menunggu"))
        .child(button("nug-inbox-new", "Catat", {}, openCapture))
        .child(button("nug-inbox-esc", "Tutup", {}, () => closeOverlay(props().overlay))))
      .child(current
        ? h_flex().flex_1().min_h(0).items_stretch().child(this.list(t, current)).child(this.detail(t, current))
        : v_flex().flex_1().items_center().justify_center().gap(6)
          .child(div().text_size(15).font_medium().child(this.board ? "Inbox kosong" : "Memuat..."))
          .child(div().text_size(13).text_color(t.muted)
            .child(this.error ?? "Pertanyaan worker dan catatan Anda akan muncul di sini.")));
  }
}
